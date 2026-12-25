import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import mongoose from 'mongoose'
import { createClient } from 'redis'
import { WebSocket } from 'ws'
import { config, readConfig } from '../server/src/config/env.js'
import { connectDatabase, disconnectDatabase } from '../server/src/config/database.js'
import { demoMatchOptions } from '../server/src/data/demo-match.js'
import { publishThroughRedis } from '../server/src/realtime/redisEvents.js'
import { processCommentaryJob } from '../server/src/services/commentaryWorker.js'
import { processInningsSummary } from '../server/src/services/inningsSummaryWorker.js'
import { prepareMatches, recordBall, seedMatch } from '../server/src/services/matches.js'
import { test } from 'node:test'

const url = process.env.REDIS_TEST_URL
const fixture = fileURLToPath(new URL('./fixtures/redis-api.js', import.meta.url))
const matchId = 'scale-match'

async function until(check) {
  const deadline = performance.now() + 6000
  while (!check()) {
    assert.ok(performance.now() < deadline, 'Timed out waiting for the Redis feed')
    await wait(10)
  }
}

async function connectFan(base, since = 0) {
  const events = []
  const socket = new WebSocket(base.replace('http', 'ws') + '/ws?' + new URLSearchParams({
    matchId, since, sync: 1, chat: 1, commentary: 1, leaderboard: 1, summaries: 1,
  }))
  const upgrade = once(socket, 'upgrade')
  socket.on('message', raw => events.push(JSON.parse(raw.toString())))
  try {
    const [response] = await upgrade
    await until(() => events.some(item => item.type === 'caught-up') || socket.readyState === WebSocket.CLOSED)
    assert.equal(socket.readyState, WebSocket.OPEN)
    return { socket, events, instance: response.headers['x-krikbuzz-instance'] }
  } catch (error) {
    socket.terminate()
    throw error
  }
}

test('two API processes fan out committed events and recover a restarted relay', {
  skip: !url && 'Set REDIS_TEST_URL to run the two-process Redis check', timeout: 120000,
}, async () => {
  const shared = randomUUID()
  const database = { ...readConfig({ NODE_ENV: 'test', MONGODB_TEST_URI: process.env.MONGODB_TEST_URI }).database,
    dbName: 'krikbuzz_scale_' + shared.slice(0, 8) }
  const channel = 'krikbuzz:test:' + shared
  const subscribers = []
  const sockets = []
  const jobsSignal = new AbortController().signal
  const frames = []
  let relay
  let monitor
  let publisher
  const [home, away] = demoMatchOptions.teams

  async function api(instanceId) {
    const child = fork(fixture, [], {
      env: {
        ...process.env, NODE_ENV: 'test', JWT_SECRET: config.jwtSecret, SCALE_TEST_DB: database.dbName,
        REDIS_URL: url, REDIS_CHANNEL: channel, INSTANCE_ID: instanceId,
      },
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    })
    subscribers.push(child)
    const [{ port }] = await Promise.race([
      once(child, 'message'),
      once(child, 'exit').then(() => assert.fail('API exited before listening')),
    ])
    return 'http://127.0.0.1:' + port
  }
  function startRelay() {
    const controller = new AbortController()
    const stopped = publishThroughRedis({ url, channel, signal: controller.signal })
    return async () => {
      controller.abort()
      await stopped
    }
  }
  function send(base, path, payload, token) {
    return fetch(base + '/api' + path, {
      method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: JSON.stringify(payload),
    })
  }
  const path = '/matches/' + matchId

  try {
    await connectDatabase(database)
    await prepareMatches()
    await seedMatch(matchId, { ...demoMatchOptions, maxOvers: 1 })
    monitor = createClient({ url, socket: { reconnectStrategy: false } })
    publisher = monitor.duplicate()
    for (const client of [monitor, publisher]) client.on('error', () => {})
    await Promise.all([monitor.connect(), publisher.connect()])
    await monitor.subscribe(channel, raw => frames.push(JSON.parse(raw)))
    relay = startRelay()
    const [a, b] = await Promise.all([api('api-a'), api('api-b')])
    const [fanA, fanB] = await Promise.all([connectFan(a), connectFan(b)])
    sockets.push(fanA.socket, fanB.socket)
    assert.deepEqual([fanA.instance, fanB.instance], ['api-a', 'api-b'])

    const signup = await send(a, '/auth/signup', {
      email: shared + '@example.test', password: 'test-password', name: 'Scale Fan',
    })
    assert.equal(signup.status, 201)
    const { token } = await signup.json()
    const prediction = await send(b, path + '/predictions', { innings: 1, over: 1, bucket: '0-5' }, token)
    assert.equal(prediction.status, 201)

    const posts = await Promise.all(Array.from({ length: 6 }, (_, i) =>
      send(i % 2 ? a : b, path + '/chat', { text: 'Scale test message ' + i }, token)))
    assert.deepEqual(posts.map(response => response.status).sort(), [201, 201, 201, 201, 201, 429])
    await until(() => frames.filter(frame => frame.event?.payload.type === 'chat').length === 5)
    await publisher.publish(channel, JSON.stringify(frames.find(frame => frame.event?.payload.type === 'chat')))

    for (let seq = 0; seq < 6; seq++) {
      const runs = seq === 0 ? { batRuns: 4, boundary: 4 } : { batRuns: 0 }
      await recordBall(matchId, seq, { bowlerId: away.players[0].id, ...runs })
    }
    await processCommentaryJob({ generate: async options => options[0], signal: jobsSignal })
    await processInningsSummary({ matchId, signal: jobsSignal })
    await until(() => [fanA, fanB].every(fan => fan.events.some(event => event.type === 'innings-summary')))
    assert.deepEqual(fanA.events, fanB.events)
    assert.equal(fanB.events.filter(event => event.type === 'chat').length, 5)
    assert.equal(fanB.events.filter(event => event.type === 'commentary').length, 1)
    assert.equal(fanB.events.filter(event => event.type === 'leaderboard').length, 1)
    assert.deepEqual(fanB.events.filter(event => event.type === 'ball').map(event => event.seq), [1, 2, 3, 4, 5, 6])
    const { viewer } = await (await fetch(b + '/api' + path + '/leaderboard', {
      headers: { Authorization: 'Bearer ' + token },
    })).json()
    assert.equal(viewer.points, 10)

    // With the relay stopped, durable writes continue and remain replayable.
    await relay()
    await recordBall(matchId, 6, { bowlerId: home.players[0].id, batRuns: 6, boundary: 6 })
    await recordBall(matchId, 7, { bowlerId: away.players[0].id, batRuns: 0 })
    assert.equal(fanB.events.some(event => event.type === 'ball' && event.seq === 7), false)
    relay = startRelay()
    await until(() => [fanA, fanB].every(fan => fan.socket.readyState === WebSocket.CLOSED))
    const recovered = await connectFan(b, 6)
    sockets.push(recovered.socket)
    assert.deepEqual(recovered.events.map(event => [event.type, event.seq]),
      [['ball', 7], ['ball', 8], ['caught-up', 8]])
    const { messages } = await (await fetch(b + '/api' + path + '/chat')).json()
    assert.deepEqual(messages.map(message => message.id).sort(),
      fanB.events.filter(event => event.type === 'chat').map(event => event.message.id).sort())
  } finally {
    for (const socket of sockets) socket.terminate()
    await relay?.()
    for (const client of [monitor, publisher]) if (client?.isOpen) client.destroy()
    await Promise.all(subscribers.map(async child => {
      if (child.exitCode !== null || child.signalCode !== null) return
      const exited = once(child, 'exit')
      child.kill('SIGTERM')
      await exited
    }))
    if (mongoose.connection.name === database.dbName) await mongoose.connection.dropDatabase()
    await disconnectDatabase()
  }
})
