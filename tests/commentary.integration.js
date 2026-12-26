import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { after, before, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import mongoose from 'mongoose'
import app from '../server/src/app.js'
import { connectDatabase, disconnectDatabase } from '../server/src/config/database.js'
import { readConfig } from '../server/src/config/env.js'
import { Ball } from '../server/src/models/Ball.js'
import { Match } from '../server/src/models/Match.js'
import { attachMatchHub } from '../server/src/realtime/matchHub.js'
import { createCommentaryProvider } from '../server/src/services/commentaryProvider.js'
import { processCommentaryJob } from '../server/src/services/commentaryWorker.js'
import { processGroqCommentaryBatch } from '../server/src/services/groqCommentary.js'
import { ballsSince, prepareMatches, recordBall, seedMatch } from '../server/src/services/matches.js'

const id = randomUUID()
const databaseName = 'krikbuzz_commentary_' + id.slice(0, 8)
let server
let hub
let url
const signal = new AbortController().signal

before(async () => {
  const { database } = readConfig({ NODE_ENV: 'test', MONGODB_TEST_URI: process.env.MONGODB_TEST_URI })
  // The worker scans all queued jobs. Isolate this fixture from benchmark runs.
  await connectDatabase({ ...database, dbName: databaseName })
  await prepareMatches()
  await seedMatch(id)
  server = createServer(app)
  hub = attachMatchHub(server)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  url = 'http://127.0.0.1:' + server.address().port
})

after(async () => {
  try {
    await hub?.close()
    if (server) await new Promise(resolve => server.close(resolve))
    if (mongoose.connection.name === databaseName) await mongoose.connection.dropDatabase()
  } finally {
    await disconnectDatabase()
  }
})

async function until(check) {
  const deadline = performance.now() + 5000
  while (!check()) {
    assert.ok(performance.now() < deadline, 'Timed out waiting for feed')
    await wait(10)
  }
}

async function fan(matchId = id) {
  const events = []
  const socket = new WebSocket(url.replace('http', 'ws') + '/ws?matchId=' + matchId + '&since=0&sync=1&commentary=1')
  socket.onmessage = ({ data }) => events.push(JSON.parse(data))
  await until(() => events.some(event => event.type === 'caught-up'))
  return events
}

test('live balls get ahead of delayed commentary and the lines survive retries and reloads', async () => {
  const events = await fan()
  const { score } = (await Match.findById(id)).toObject()
  const striker = score.innings[0].strikerId
  const bowler = score.teams[1].players[0]
  const phases = [Promise.withResolvers(), Promise.withResolvers()]
  let entered = 0
  const request = async (_url, { body }) => {
    const options = JSON.parse(JSON.parse(body).messages[1].content)
    const index = entered++
    await phases[index].promise
    return Response.json({ choices: [{ message: { content: options[0] } }] })
  }
  const generate = createCommentaryProvider({ apiKey: 'test-key', request })
  const jobs = []
  try {
    await recordBall(id, 0, { bowlerId: bowler.id, batRuns: 0 })
    jobs.push(processCommentaryJob({ generate, signal }))
    await until(() => entered === 1)
    await recordBall(id, 1, { bowlerId: bowler.id, batRuns: 4, boundary: 4 })
    jobs.push(processCommentaryJob({ generate, signal }))
    await until(() => entered === 2)
    const start = performance.now()
    await recordBall(id, 2, { bowlerId: bowler.id, wide: 1 })
    await recordBall(id, 3, { bowlerId: bowler.id, dismissal: { kind: 'bowled', batterId: striker } })
    await until(() => events.filter(event => event.type === 'ball').length === 4)
    assert.ok(performance.now() - start < 1000)
    await wait(1600) // Hold both responses beyond the demo's 1.5-second ball interval.
    assert.equal(events.some(event => event.type === 'commentary'), false)
    assert.ok(events.filter(event => event.type === 'ball').every(ball => !Object.hasOwn(ball, 'commentaryDueAt')))

    phases[1].resolve()
    await jobs[1]
    await until(() => events.some(event => event.type === 'commentary'))
    phases[0].resolve()
    await jobs[0]
    await until(() => events.filter(event => event.type === 'commentary').length === 2)
    assert.deepEqual(events.filter(event => event.type === 'commentary').map(event => event.seq), [2, 1])

    await processCommentaryJob({ generate: async () => 'An invented 150 kph ball.', signal, retryBaseMs: 100 })
    const wide = await Ball.collection.findOne({ matchId: id, seq: 3 })
    assert.equal(wide.commentary, undefined)
    assert.equal(wide.commentaryFailures, 1)
    assert.ok(wide.commentaryDueAt)
    // An expired lease and due retry are discovered from MongoDB by a fresh worker.
    await Ball.collection.updateOne({ matchId: id, seq: 3 }, {
      $set: { commentaryLease: 'crashed-worker', commentaryDueAt: new Date(0) },
    })
    for (let i = 0; i < 2; i++) {
      const done = await processCommentaryJob({ generate: async options => options[0], signal })
      assert.equal(done, true)
    }
    await until(() => events.filter(event => event.type === 'commentary').length === 4)
    const rows = await ballsSince(id, 0)
    assert.equal(rows.length, 4)
    const commentary = rows.map(ball => ball.commentary)
    assert.match(commentary[0], /no run/)
    assert.match(commentary[1], /a four/)
    assert.match(commentary[2], /1 wide/)
    assert.match(commentary[3], /is bowled/)
    assert.ok(rows.every(ball => !Object.hasOwn(ball, 'commentaryDueAt')))
    const reload = await (await fetch(url + '/api/matches/' + id + '/balls')).json()
    assert.deepEqual(reload.balls.map(ball => ball.commentary), commentary)
    assert.equal(await Ball.collection.countDocuments({ matchId: id, commentaryDueAt: { $exists: true } }), 0)
  } finally {
    phases.forEach(phase => phase.resolve())
    await Promise.allSettled(jobs)
  }
})

test('Groq saves a verified batch after live delivery and concurrent workers share the request budget', async () => {
  const events = await fan('demo')
  const { score } = (await Match.findById('demo')).toObject()
  const bowlerId = score.teams[1].players[0].id
  for (let cursor = 0; cursor < 4; cursor++) {
    await recordBall('demo', cursor, { bowlerId, batRuns: cursor })
  }
  const gate = Promise.withResolvers()
  let requests = 0
  const request = async (_url, { body }) => {
    requests++
    const input = JSON.parse(body)
    assert.equal(input.model, 'qwen/qwen3.8-27b')
    assert.equal(input.reasoning_effort, 'none')
    assert.equal(JSON.parse(input.messages[1].content).length, 4)
    await gate.promise
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{"choices":[0,1,2,0]}' } }] })
  }
  const worker = () => processGroqCommentaryBatch({ apiKey: 'test-key', signal, request })
  const results = Promise.all([worker(), worker()])
  try {
    await until(() => requests === 1)
    await recordBall('demo', 4, { bowlerId, batRuns: 4, boundary: 4 })
    await until(() => events.filter(event => event.type === 'ball').length === 5)
    assert.equal(events.some(event => event.type === 'commentary'), false)
  } finally {
    gate.resolve()
    await results
  }
  await until(() => events.filter(event => event.type === 'commentary').length === 4)
  const replay = await ballsSince('demo', 0)
  assert.equal(requests, 1)
  assert.deepEqual(replay.filter(ball => ball.commentary).map(ball => ball.seq), [1, 2, 3, 4])
  assert.match(replay[2].commentary, /2 runs off the bat/)
  assert.equal(replay[4].commentary, undefined)
  await worker()
  assert.equal(requests, 1)
})
