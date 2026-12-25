import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { WebSocket } from 'ws'

const latencyLimitMs = 1000
const simulatorGapLimitMs = 3000
const replayMisses = 3
const clock = () => performance.timeOrigin + performance.now()
const round = value => Math.round(value * 100) / 100

function readOptions() {
  const { values } = parseArgs({ options: {
    url: { type: 'string', default: 'http://127.0.0.1:5000' },
    match: { type: 'string', default: 'demo' },
    clients: { type: 'string', default: '50' },
    balls: { type: 'string', default: '10' },
    mode: { type: 'string', default: 'both' },
    revision: { type: 'string' },
    report: { type: 'string' },
  } })
  const url = URL.parse(values.url)
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Use an HTTP(S) origin with no credentials, path or query for --url.')
  }
  const clients = Number(values.clients)
  const balls = Number(values.balls)
  if (!Number.isInteger(clients) || clients < 2 || clients > 50 ||
      !Number.isInteger(balls) || balls < 2 || balls > 120) {
    throw new Error('Use 2–50 clients and 2–120 balls.')
  }
  if (!['live', 'reconnect', 'both'].includes(values.mode)) {
    throw new Error('Use live, reconnect or both for --mode.')
  }
  if (!/^[\w-]{1,80}$/.test(values.match)) throw new Error('Invalid match ID.')
  if (values.revision && !/^[a-f0-9]{7,64}$/i.test(values.revision)) {
    throw new Error('Use a Git commit hash for --revision.')
  }
  return { ...values, url, clients, balls }
}

function revisionInfo(config) {
  if (config.revision) return { commit: config.revision, source: 'supplied' }
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(config.url.hostname)) return { source: 'unknown' }
  try {
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    return { commit: git('rev-parse', 'HEAD'), dirty: Boolean(git('status', '--porcelain')), source: 'local checkout' }
  } catch {
    return { source: 'unknown' }
  }
}

function target(config) {
  const matchPath = '/api/matches/' + config.match
  async function get(path) {
    const response = await fetch(new URL(path, config.url), {
      signal: AbortSignal.timeout(5000), redirect: 'error', cache: 'no-store',
    })
    if (!response.ok) throw new Error('HTTP ' + response.status + ' from ' + path.split('?')[0])
    return response
  }
  return {
    socket(since) {
      const url = new URL('/ws', config.url)
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
      url.search = new URLSearchParams({ matchId: config.match, since, sync: '1' })
      return new WebSocket(url, { handshakeTimeout: 5000, maxPayload: 64 * 1024 })
    },
    async sequence() {
      const { matches } = await (await get('/api/matches')).json()
      const seq = matches?.find(match => match.id === config.match)?.seq
      if (!Number.isSafeInteger(seq) || seq < 0) throw new Error('Match sequence unavailable.')
      return seq
    },
    async history(after, through) {
      const { balls } = await (await get(matchPath + '/balls?since=' + after + '&through=' + through)).json()
      if (!Array.isArray(balls) || balls.length !== through - after ||
          balls.some((ball, index) => ball.matchId !== config.match || ball.seq !== after + index + 1 ||
            !Number.isFinite(Date.parse(ball.recordedAt)))) {
        throw new Error('Committed history is incomplete or invalid.')
      }
      return balls
    },
    async clockSample() {
      const start = clock()
      const response = await get('/api/health')
      const end = clock()
      await response.arrayBuffer()
      const header = response.headers.get('X-Server-Time-Ms')
      const serverTime = Number(header)
      if (!header || !Number.isSafeInteger(serverTime) || serverTime <= 0) {
        throw new Error('The health endpoint is missing a valid X-Server-Time-Ms header.')
      }
      return { rttMs: end - start, offsetMs: serverTime - (start + end) / 2 }
    },
  }
}

async function calibrate(app) {
  const samples = []
  for (let i = 0; i < 7; i++) samples.push(await app.clockSample())
  return samples.sort((a, b) => a.rttMs - b.rttMs)[0]
}

function connectFan(app, fan, since) {
  const socket = app.socket(since)
  const session = { socket, fan, since, last: since, marker: null, receipts: [], errors: [], closing: false }
  socket.on('upgrade', response => {
    session.instance = response.headers['x-krikbuzz-instance'] ?? 'unknown'
  })
  socket.on('message', raw => {
    const receivedAt = clock()
    try {
      const { type, ...ball } = JSON.parse(raw.toString())
      if (type === 'ball') {
        if (ball.seq !== session.last + 1) {
          session.errors.push('Expected sequence ' + (session.last + 1))
        } else {
          session.last = ball.seq
        }
        session.receipts.push({ ball, receivedAt, replay: session.marker === null })
      } else if (type === 'caught-up') {
        if (session.marker !== null || ball.seq !== session.last) {
          session.errors.push('Unexpected replay marker')
        }
        session.marker = ball.seq
      }
    } catch {
      session.errors.push('Invalid WebSocket message')
    }
  })
  socket.on('error', () => {
    if (!session.closing) session.errors.push('WebSocket error')
  })
  socket.on('close', code => {
    if (!session.closing) session.errors.push('Unexpected socket close (' + code + ')')
  })
  return session
}

function disconnect(session) {
  session.closing = true
  session.socket.terminate()
}

async function ready(sessions) {
  const deadline = performance.now() + 10000
  while (sessions.some(session => session.marker === null)) {
    if (sessions.some(session => session.errors.length) || performance.now() >= deadline) {
      const synced = sessions.filter(session => session.marker !== null).length
      throw new Error('Only ' + synced + ' of ' + sessions.length + ' clients completed initial replay.')
    }
    await wait(30)
  }
}

async function waitForCommit(app, seq, deliveryCount) {
  const deadline = performance.now() + deliveryCount * simulatorGapLimitMs + 10000
  while (await app.sequence() < seq) {
    if (performance.now() >= deadline) throw new Error('Simulator did not commit through sequence ' + seq + ' in time.')
    await wait(350)
  }
}

function compare(session, history) {
  const expected = new Map(history.map(ball => [ball.seq, ball]))
  const receipts = session.receipts.filter(({ ball }) => expected.has(ball.seq))
  const seen = new Set()
  const problems = { missing: [], duplicates: [], outOfOrder: [], mismatches: [] }
  let highest = history[0].seq - 1
  for (const { ball } of receipts) {
    if (seen.has(ball.seq)) problems.duplicates.push(ball.seq)
    if (ball.seq < highest) problems.outOfOrder.push(ball.seq)
    if (!isDeepStrictEqual(ball, expected.get(ball.seq))) problems.mismatches.push(ball.seq)
    seen.add(ball.seq)
    highest = Math.max(highest, ball.seq)
  }
  for (const seq of expected.keys()) if (!seen.has(seq)) problems.missing.push(seq)
  return {
    fan: session.fan, instance: session.instance, fromSeq: history[0].seq, throughSeq: history.at(-1).seq,
    ...problems, errors: [...session.errors],
    receipts: receipts.map(({ ball, receivedAt, replay }) => ({
      seq: ball.seq, receivedAtMs: round(receivedAt), replay,
    })),
  }
}

function noErrors(fans) {
  return fans.every(fan => !fan.missing.length && !fan.duplicates.length &&
    !fan.outOfOrder.length && !fan.mismatches.length && !fan.errors.length)
}

async function liveCheck(app, config, sessions) {
  const before = await calibrate(app)
  const start = await app.sequence()
  const end = start + config.balls
  await waitForCommit(app, end, config.balls)
  await wait(latencyLimitMs + 250)
  const after = await calibrate(app)
  const history = await app.history(start, end)
  const fans = sessions.map(session => compare(session, history))
  const timestamps = new Map(history.map(ball => [ball.seq, Date.parse(ball.recordedAt)]))
  const offsetMs = (before.offsetMs + after.offsetMs) / 2
  // Include both sampling windows, plus the server clock's millisecond resolution.
  const uncertaintyMs = Math.max(...[before, after].map(sample =>
    Math.abs(sample.offsetMs - offsetMs) + sample.rttMs / 2)) + 1
  const latencies = fans.flatMap(fan => fan.receipts.map(receipt =>
    receipt.receivedAtMs + offsetMs - timestamps.get(receipt.seq))).sort((a, b) => a - b)
  const worst = latencies.at(-1) ?? Infinity
  const gaps = history.slice(1).map((ball, i) => timestamps.get(ball.seq) - timestamps.get(history[i].seq))
  const maxGap = Math.max(...gaps)
  return {
    passed: noErrors(fans) && worst + uncertaintyMs <= latencyLimitMs &&
      latencies[0] >= -uncertaintyMs && Math.min(...gaps) > 0 && maxGap <= simulatorGapLimitMs,
    clock: { before, after, offsetMs: round(offsetMs), uncertaintyMs: round(uncertaintyMs) },
    latencyMs: {
      max: Number.isFinite(worst) ? round(worst) : null,
      upperBound: Number.isFinite(worst) ? round(worst + uncertaintyMs) : null,
      mean: latencies.length ? round(latencies.reduce((sum, value) => sum + value, 0) / latencies.length) : null,
      p95: latencies.length ? round(latencies[Math.ceil(latencies.length * .95) - 1]) : null,
    },
    maxSimulatorGapMs: maxGap,
    committed: history.map(({ seq, recordedAt }) => ({ seq, recordedAt })),
    fans,
  }
}

async function reconnectCheck(app, sessions, reconnects) {
  const dropped = sessions.slice(0, Math.min(5, sessions.length - 1))
  const start = await app.sequence()
  await waitForCommit(app, start + 2, 2)
  for (const session of dropped) disconnect(session)
  const cutoff = Math.max(...dropped.map(session => session.last)) + replayMisses
  await waitForCommit(app, cutoff, replayMisses)
  for (const session of dropped) reconnects.push(connectFan(app, session.fan, session.last))
  await ready(reconnects)
  const end = Math.max(...reconnects.map(session => session.marker), cutoff) + 2
  await waitForCommit(app, end, 2)
  await wait(latencyLimitMs + 250)
  const lowest = Math.min(...reconnects.map(session => session.since), start)
  const history = await app.history(lowest, end)
  const liveHistory = history.filter(ball => ball.seq > start)
  const fans = sessions.slice(dropped.length).map(session => ({
    ...compare(session, liveHistory), reconnected: false,
  }))
  for (const [index, session] of reconnects.entries()) {
    const fan = compare(session, history.filter(ball => ball.seq > session.since))
    fan.errors.unshift(...dropped[index].errors)
    if (session.marker < cutoff) fan.errors.push('Replay marker preceded the guaranteed missed range')
    fans.push({ ...fan, reconnected: true, caughtUpSeq: session.marker })
  }
  return {
    passed: noErrors(fans),
    guaranteedMissedThroughSeq: cutoff,
    committed: history.map(({ seq, recordedAt }) => ({ seq, recordedAt })),
    fans,
  }
}

async function run(app, config, mode) {
  const sessions = []
  const reconnects = []
  try {
    const since = await app.sequence()
    for (let fan = 1; fan <= config.clients; fan++) sessions.push(connectFan(app, fan, since))
    await ready(sessions)
    if (mode === 'live') return await liveCheck(app, config, sessions)
    return await reconnectCheck(app, sessions, reconnects)
  } catch (error) {
    return { passed: false, error: error.message }
  } finally {
    for (const session of [...sessions, ...reconnects]) disconnect(session)
  }
}

async function main() {
  const config = readOptions()
  const report = {
    startedAt: new Date().toISOString(),
    revision: revisionInfo(config),
    config: {
      origin: config.url.origin, match: config.match, clients: config.clients, balls: config.balls,
      mode: config.mode, latencyLimitMs, simulatorGapLimitMs, replayMisses, node: process.version,
    },
    checks: {},
  }
  const app = target(config)
  const modes = config.mode === 'both' ? ['live', 'reconnect'] : [config.mode]
  for (const mode of modes) {
    console.log('Running ' + mode + ' check with ' + config.clients + ' clients')
    const result = await run(app, config, mode)
    const { fans = [], error, latencyMs, maxSimulatorGapMs, passed } = result
    const counts = Object.fromEntries(['missing', 'duplicates', 'outOfOrder', 'mismatches', 'errors']
      .map(key => [key, fans.reduce((sum, fan) => sum + fan[key].length, 0)]))
    const instances = Object.fromEntries(Object.entries(Object.groupBy(fans, fan => fan.instance))
      .map(([instance, connected]) => [instance, connected.length]))
    report.checks[mode] = { ...result, counts, instances }
    console.log(JSON.stringify({ mode, passed, error, instances, latencyMs, maxSimulatorGapMs, ...counts }))
  }
  report.finishedAt = new Date().toISOString()
  report.passed = Object.values(report.checks).every(check => check.passed)
  if (config.report) await writeFile(config.report, JSON.stringify(report, null, 2) + '\n')
  if (!report.passed) process.exitCode = 1
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
