import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import mongoose from 'mongoose'
import request from 'supertest'
import app from '../server/src/app.js'
import { connectDatabase, disconnectDatabase } from '../server/src/config/database.js'
import { readConfig } from '../server/src/config/env.js'
import { demoMatchOptions } from '../server/src/data/demo-match.js'
import { Ball } from '../server/src/models/Ball.js'
import { Match, Round } from '../server/src/models/Match.js'
import { prepareMatches, recordBall, replayRound, seedMatch, StaleSequenceError } from '../server/src/services/matches.js'
import { replayMatch } from '../server/src/services/scoring.js'

const { database } = readConfig({ NODE_ENV: 'test', MONGODB_TEST_URI: process.env.MONGODB_TEST_URI })
const matchIds = []
function newId() {
  const id = randomUUID()
  matchIds.push(id)
  return id
}

const ball = (fields = {}) => ({ bowlerId: 'tides-11', ...fields })
const deliveries = [
  ball({ batRuns: 1 }),
  ball({ wide: 1 }),
  ball({ batRuns: 4, boundary: 4 }),
  ball({ dismissal: { kind: 'bowled', batterId: 'falcons-2' } }),
  ball({ noBall: 1, legBye: 1 }),
]

async function play(id, inputs, start = 0) {
  for (const [index, delivery] of inputs.entries()) {
    await recordBall(id, start + index, delivery)
  }
}

async function snapshot(id) {
  const { body } = await request(app).get('/api/matches').expect('Cache-Control', 'no-store').expect(200)
  return body.matches.find(match => match.id === id)
}

function history(id, query = '') {
  return request(app).get('/api/matches/' + id + '/balls' + query)
}

before(async () => {
  await connectDatabase(database)
  assert.equal(mongoose.connection.name, 'krikbuzz_test')
  await prepareMatches()
})

after(async () => {
  try {
    if (mongoose.connection.name === 'krikbuzz_test' && mongoose.connection.readyState === 1) {
      await Ball.deleteMany({ matchId: { $in: matchIds } })
      await Round.deleteMany({ matchId: { $in: matchIds } })
      await Match.deleteMany({ _id: { $in: matchIds } })
    }
  } finally {
    await disconnectDatabase()
  }
})

test('public demo has a single stable identity and a score at the returned cursor', async () => {
  const demo = await snapshot('demo')
  assert.ok(demo.roundId)
  assert.deepEqual(await seedMatch(), demo)
  assert.equal(await Match.countDocuments({ _id: 'demo' }), 1)
  assert.deepEqual(await replayRound('demo', demo.roundId), demo)
  await history('demo', '?since=' + demo.seq).expect(200, { balls: [] })
})

test('simultaneous seeds create one round and re-seeding preserves existing runs', async () => {
  const id = newId()
  const seeds = await Promise.all([seedMatch(id), seedMatch(id)])
  assert.deepEqual(seeds[0], seeds[1])
  assert.equal(await Round.countDocuments({ matchId: id }), 1)
  const { match } = await recordBall(id, 0, ball({ batRuns: 2 }))
  assert.deepEqual(await seedMatch(id), match)
})

test('history returns an exclusive, ordered sequence including wides, no-balls and wickets', async () => {
  const id = newId()
  await seedMatch(id)
  await play(id, deliveries)
  const { body: { balls } } = await history(id).expect(200)
  assert.deepEqual(balls.map(entry => entry.seq), [1, 2, 3, 4, 5])
  assert.deepEqual(balls.map(entry => entry.legal), [true, false, true, true, false])
  assert.deepEqual(balls.map(entry => entry.runs), [1, 1, 4, 0, 2])
  assert.ok(balls.every(entry => entry.matchId === id && entry.innings === 1 && entry.over === 1 &&
    Number.isFinite(Date.parse(entry.recordedAt)) && !('_id' in entry)))
  assert.equal(balls[1].extras.wide, 1)
  assert.equal(balls[2].strikerId, 'falcons-2')
  assert.equal(balls[2].boundary, 4)
  assert.deepEqual(balls[3].dismissal, deliveries[3].dismissal)
  assert.equal(balls[4].strikerId, 'falcons-3')
  assert.deepEqual(balls[4].extras, { wide: 0, noBall: 1, bye: 0, legBye: 1 })
  await history(id, '?since=2').expect(200, { balls: balls.slice(2) })
  await history(id, '?since=5').expect(200, { balls: [] })
  await history(id, '?since=50').expect(200, { balls: [] })
  const saved = await snapshot(id)
  assert.equal(saved.seq, 5)
  assert.deepEqual(saved.score, replayMatch(demoMatchOptions, deliveries))
})

test('repeated, negative, fractional and unsafe cursors fail and unknown matches return 404', async () => {
  for (const invalid of ['', '-1', '1.1', '1e2', 'abc', '0&since=3', '9007199254740992']) {
    await history('demo', '?since=' + invalid).expect(400)
  }
  await history(randomUUID()).expect(404)
})

test('two writers using the same cursor cannot both advance it', async () => {
  const id = newId()
  await seedMatch(id)
  const results = await Promise.allSettled([
    recordBall(id, 0, ball({ batRuns: 1 })),
    recordBall(id, 0, ball({ batRuns: 2 })),
  ])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  assert.ok(results.find(result => result.status === 'rejected').reason instanceof StaleSequenceError)
  const { match } = await recordBall(id, 1, ball())
  const { body: { balls } } = await history(id).expect(200)
  assert.deepEqual(balls.map(entry => entry.seq), [1, 2])
  assert.equal(match.score.innings[0].runs, balls[0].runs)
  assert.deepEqual(await replayRound(id, match.roundId), match)
})

test('a duplicate key on ball insert rolls back the preceding score and cursor update', async () => {
  const id = newId()
  await seedMatch(id)
  const first = await recordBall(id, 0, ball({ batRuns: 2 }))
  // Occupy the next key to force MongoDB to fail after the match update.
  const conflict = await Ball.create({ ...first.ball, seq: 2 })
  await assert.rejects(recordBall(id, 1, ball({ batRuns: 6, boundary: 6 })), { code: 11000 })
  assert.deepEqual(await snapshot(id), first.match)
  const { body } = await history(id).expect(200)
  assert.deepEqual(body.balls.map(entry => entry.seq), [1])
  await conflict.deleteOne()
  const next = await recordBall(id, 1, ball())
  assert.equal(next.match.seq, 2)
  assert.deepEqual(await replayRound(id, first.match.roundId), next.match)
})

test('each innings and round retains the correct delivery context and continues the global sequence', async () => {
  const id = newId()
  const options = { ...demoMatchOptions, maxOvers: 1 }
  const initial = await seedMatch(id, options)
  const firstGame = [
    ...Array.from({ length: 6 }, () => ball()),
    { bowlerId: 'falcons-11', wide: 1 },
  ]
  await play(id, firstGame)
  const finished = await snapshot(id)
  assert.deepEqual(finished.score, replayMatch(options, firstGame))
  assert.equal(finished.score.result.winnerTeamId, 'tides')
  await assert.rejects(recordBall(id, 7, { bowlerId: 'falcons-11' }), /bowling team/)
  assert.equal(await Round.countDocuments({ matchId: id }), 1)
  const { match } = await recordBall(id, 7, ball({ bye: 1 }))
  assert.notEqual(match.roundId, initial.roundId)
  assert.equal(match.seq, 8)
  assert.equal(match.score.innings[0].runs, 1)
  const { body: { balls } } = await history(id, '?since=5').expect(200)
  assert.deepEqual(balls.map(b => [b.seq, b.innings, b.roundId]), [
    [6, 1, initial.roundId], [7, 2, initial.roundId], [8, 1, match.roundId],
  ])
  assert.equal(balls[0].bowlerId, 'tides-11')
  assert.equal(balls[1].strikerId, 'tides-1')
  assert.deepEqual(await replayRound(id, initial.roundId), finished)
  assert.deepEqual(await replayRound(id, match.roundId), match)
})

test('replay detects a gap instead of silently reporting an incorrect score', async () => {
  const id = newId()
  const { roundId } = await seedMatch(id)
  await play(id, deliveries)
  await Ball.deleteOne({ matchId: id, seq: 3 })
  await assert.rejects(replayRound(id, roundId), /Incomplete round history/)
})

test('stored history reconstructs the saved score after a database reconnect', async () => {
  const id = newId()
  await seedMatch(id)
  await play(id, [...deliveries, ball(), ball(), ball(), { bowlerId: 'tides-10', batRuns: 1 }])
  const saved = await snapshot(id)
  await disconnectDatabase()
  await request(app).get('/api/matches').expect(503)
  await history(id).expect(503)
  await connectDatabase(database)
  assert.deepEqual(await snapshot(id), saved)
  assert.deepEqual(await replayRound(id, saved.roundId), saved)
  const { body: { balls } } = await history(id, '?since=8').expect(200)
  assert.equal(balls[0].over, 2)
  assert.equal(balls[0].seq, 9)
})
