import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { after, before, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import mongoose from 'mongoose'
import { WebSocket as PingClient } from 'ws'
import app from '../server/src/app.js'
import { connectDatabase, disconnectDatabase } from '../server/src/config/database.js'
import { readConfig } from '../server/src/config/env.js'
import { demoMatchOptions } from '../server/src/data/demo-match.js'
import { Ball } from '../server/src/models/Ball.js'
import { Match, Round } from '../server/src/models/Match.js'
import { attachMatchHub } from '../server/src/realtime/matchHub.js'
import { ballsThrough, prepareMatches, seedMatch } from '../server/src/services/matches.js'
import { simulateNextBall } from '../server/src/simulator/matchSimulator.js'

const ids = Array.from({ length: 3 }, () => randomUUID())
const { database } = readConfig({ NODE_ENV: 'test', MONGODB_TEST_URI: process.env.MONGODB_TEST_URI })

before(async () => {
  await connectDatabase(database)
  assert.equal(mongoose.connection.name, 'krikbuzz_test')
  await prepareMatches()
  for (const id of ids) await seedMatch(id, { ...demoMatchOptions, maxOvers: 1 })
})
after(async () => {
  try {
    if (mongoose.connection.name === 'krikbuzz_test') {
      await Ball.deleteMany({ matchId: { $in: ids } })
      await Round.deleteMany({ matchId: { $in: ids } })
      await Match.deleteMany({ _id: { $in: ids } })
    }
  } finally {
    await disconnectDatabase()
  }
})

async function startServer(options) {
  const server = createServer(app)
  const hub = attachMatchHub(server, options)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: 'ws://127.0.0.1:' + server.address().port + '/ws',
    async stop() {
      await hub.close()
      await new Promise(resolve => server.close(resolve))
    },
  }
}

async function connect(url, id, since, sync = false) {
  const query = new URLSearchParams({ matchId: id, since, sync: sync ? '1' : '0' })
  const socket = new WebSocket(url + '?' + query)
  const balls = []
  socket.onmessage = ({ data }) => balls.push(JSON.parse(data))
  await once(socket, 'open', { signal: AbortSignal.timeout(5000) })
  return { socket, balls }
}

async function until(check, timeout = 5000) {
  const deadline = performance.now() + timeout
  while (!check()) {
    assert.ok(performance.now() < deadline, 'Timed out waiting for the expected delivery')
    await wait(2)
  }
}

test('50 plain WebSocket clients receive every live ball within one second and rooms stay isolated', async t => {
  const [id, other] = ids
  const server = await startServer()
  t.after(() => server.stop())
  const fans = await Promise.all(Array.from({ length: 50 }, () => connect(server.url, id, 0)))
  const otherFan = await connect(server.url, other, 0)
  await simulateNextBall(other)
  await until(() => otherFan.balls.length === 1)
  let slowest = 0
  for (let seq = 1; seq <= 4; seq++) {
    const start = performance.now()
    await simulateNextBall(id)
    await until(() => fans.every(fan => fan.balls.length >= seq))
    slowest = Math.max(slowest, performance.now() - start)
  }
  assert.ok(slowest < 1000, 'A fan exceeded the one-second requirement')
  t.diagnostic('Slowest local write-start to all 50 receivers: ' + Math.ceil(slowest) + ' ms')
  for (const { balls } of fans) {
    assert.deepEqual(balls.map(b => b.seq), [1, 2, 3, 4])
    assert.ok(balls.every(b => b.type === 'ball' && b.matchId === id))
  }
  assert.deepEqual(otherFan.balls.map(b => b.matchId), [other])
})

test('resume after restart, with a round change and ball 106 committed during replay', async t => {
  const id = ids[2]
  const advance = seq => simulateNextBall(id, { random: () => seq % 7 === 0 ? 0.4 : 0 })
  const first = await startServer()
  try {
    for (let seq = 1; seq < 100; seq++) await advance(seq)
    const fan = await connect(first.url, id, 99)
    await advance(100)
    await until(() => fan.balls.length === 1)
    assert.equal(fan.balls[0].seq, 100)
    const closed = once(fan.socket, 'close')
    fan.socket.close()
    await closed
  } finally {
    await first.stop()
  }
  for (let seq = 101; seq <= 105; seq++) await advance(seq)

  let paused = false
  const gate = Promise.withResolvers()
  const second = await startServer({ readPage: async (...args) => {
    if (args[1] === 100 && args[2] === 105) {
      paused = true
      await gate.promise
    }
    return ballsThrough(...args)
  } })
  t.after(() => {
    gate.resolve()
    return second.stop()
  })
  const witness = await connect(second.url, id, 104)
  await until(() => witness.balls.length === 1)
  const fan = await connect(second.url, id, 100)
  await until(() => paused)
  await advance(106)
  await until(() => witness.balls.length === 2)
  assert.equal(fan.balls.length, 0)
  gate.resolve()
  await advance(107)
  await until(() => fan.balls.length >= 7)
  assert.deepEqual(fan.balls.map(b => b.seq), [101, 102, 103, 104, 105, 106, 107])
  assert.notEqual(fan.balls[4].roundId, fan.balls[5].roundId)
})

test('invalid cursors and unknown matches are rejected', async t => {
  const server = await startServer()
  t.after(() => server.stop())
  const bad = new WebSocket(server.url + '?matchId=demo&since=-1')
  await new Promise(resolve => bad.addEventListener('error', resolve, { once: true }))
  for (const [id, since] of [['unknown-' + randomUUID(), 0], [ids[1], 10000]]) {
    const { socket } = await connect(server.url, id, since)
    const [event] = await once(socket, 'close', { signal: AbortSignal.timeout(5000) })
    assert.equal(event.code, 1008)
  }
})

test('heartbeat removes an unresponsive client while another fan keeps receiving balls', async t => {
  const server = await startServer({ heartbeatMs: 500 })
  t.after(() => server.stop())
  const id = ids[1]
  const seq = (await Match.findById(id)).seq
  const active = await connect(server.url, id, seq, true)
  await until(() => active.balls.some(message => message.type === 'caught-up'))
  const silent = new PingClient(server.url + '?matchId=' + id + '&since=' + seq, { autoPong: false })
  await once(silent, 'close', { signal: AbortSignal.timeout(5000) })
  await simulateNextBall(id)
  await until(() => active.balls.some(message => message.type === 'ball'))
  assert.equal(active.balls.find(message => message.type === 'ball').seq, seq + 1)
})
