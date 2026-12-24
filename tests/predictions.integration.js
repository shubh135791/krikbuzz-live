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
import { Prediction } from '../server/src/models/Prediction.js'
import { User } from '../server/src/models/User.js'
import { Session } from '../server/src/models/Session.js'
import { registerFan } from '../server/src/services/auth.js'
import { recoverPendingPredictions, settlePredictions } from '../server/src/services/leaderboard.js'
import { prepareMatches, recordBall, seedMatch } from '../server/src/services/matches.js'
import { simulateNextBall } from '../server/src/simulator/matchSimulator.js'

const ids = Array.from({ length: 5 }, () => randomUUID())
const fans = []
const endpoint = id => '/api/matches/' + id + '/predictions'
const first = { innings: 1, over: 1, bucket: '0-5' }
function pick(id, fan, input) {
  return request(app).post(endpoint(id)).set('Authorization', 'Bearer ' + fan.token).send(input)
}
function mine(id, fan) {
  return request(app).get(endpoint(id)).set('Authorization', 'Bearer ' + fan.token)
}

before(async () => {
  const { database } = readConfig({ NODE_ENV: 'test', MONGODB_TEST_URI: process.env.MONGODB_TEST_URI })
  await connectDatabase(database)
  assert.equal(mongoose.connection.name, 'krikbuzz_test')
  await prepareMatches()
  for (const id of ids) await seedMatch(id, { ...demoMatchOptions, maxOvers: 2 })
  for (let i = 0; i < 2; i++) {
    fans.push(await registerFan({ name: 'Fan', email: randomUUID() + '@example.com', password: randomUUID() }))
  }
})

after(async () => {
  try {
    if (mongoose.connection.name !== 'krikbuzz_test') return
    const users = { $in: fans.map(fan => fan.user.id) }
    await Session.deleteMany({ userId: users })
    await User.deleteMany({ _id: users })
    for (const model of [Prediction, Ball, Round]) await model.deleteMany({ matchId: { $in: ids } })
    await Match.deleteMany({ _id: { $in: ids } })
  } finally {
    await disconnectDatabase()
  }
})

test('only one pick survives concurrent submissions, each fan sees their own saved pick', async () => {
  const id = ids[0]
  const [a, b] = fans
  await request(app).post(endpoint(id)).send(first).expect(401)
  await pick(id, a, { ...first, userId: b.user.id }).expect(400)
  await pick(id, a, { ...first, bucket: '2-8' }).expect(400)
  await pick(id, a, { ...first, roundId: 'old-round' }).expect(409)
  await pick(id, a, { ...first, over: 2 }).expect(409)
  await pick(id, a, { ...first, innings: 2 }).expect(409)
  await pick('unknown-' + id, a, first).expect(404)
  const results = await Promise.all([pick(id, a, first), pick(id, a, { ...first, bucket: '11+' })])
  assert.deepEqual(results.map(r => r.status).sort(), [201, 409])
  assert.equal(await Prediction.countDocuments({ matchId: id }), 1)
  await pick(id, b, { ...first, bucket: '6-10' }).expect(201)
  const saved = results.find(r => r.status === 201).body.prediction
  assert.deepEqual((await mine(id, a).expect(200)).body.predictions, [saved])
  assert.equal((await mine(id, b)).body.predictions[0].bucket, '6-10')
  assert.equal(saved.acceptedAtSeq, 0)
  assert.equal((await Match.findById(id)).seq, 0)
})

test('first wide races with a submission and locks that over before a legal ball', async () => {
  const id = ids[1]
  const [a, b] = fans
  const [response, saved] = await Promise.all([
    pick(id, a, first),
    recordBall(id, 0, { bowlerId: 'tides-11', wide: 1 }),
  ])
  assert.equal(saved.match.score.innings[0].legalBalls, 0)
  assert.ok([201, 409].includes(response.status))
  if (response.status === 201) assert.equal(response.body.prediction.acceptedAtSeq, saved.ball.seq - 1)
  assert.equal(await Prediction.countDocuments({ matchId: id }), Number(response.status === 201))
  await pick(id, b, first).expect(409)
  await pick(id, b, { ...first, over: 2 }).expect(201)
})

test('eligible overs advance through innings and the next round without reusing old picks', async () => {
  const id = ids[2]
  const [fan, other] = fans
  const { roundId } = await Match.findById(id)
  const dot = () => simulateNextBall(id, { random: () => 0 })
  await dot()
  const overTwo = { ...first, over: 2, roundId }
  await pick(id, fan, overTwo).expect(201)
  for (let i = 1; i < 6; i++) await dot()
  await pick(id, other, overTwo).expect(201)
  await dot()
  await pick(id, other, first).expect(409)
  await pick(id, fan, { ...first, innings: 2 }).expect(201)
  for (let i = 7; i < 12; i++) await dot()
  await pick(id, other, { ...first, innings: 2 }).expect(201)
  const winning = await simulateNextBall(id, { random: () => 0.4 })
  assert.ok(winning.match.score.result)
  await pick(id, fan, { ...first, innings: 2, over: 2 }).expect(409)
  const fresh = await dot()
  assert.notEqual(fresh.match.roundId, roundId)
  await pick(id, fan, overTwo).expect(409)
  await pick(id, fan, { ...overTwo, roundId: fresh.match.roundId }).expect(201)
  assert.equal((await mine(id, fan)).body.predictions.length, 1)
  assert.equal(await Prediction.countDocuments({ matchId: id, userId: fan.user.id, innings: 1, over: 2 }), 2)
})

function ranks(id, fan) {
  const query = request(app).get('/api/matches/' + id + '/leaderboard')
  return fan ? query.set('Authorization', 'Bearer ' + fan.token) : query
}

async function bowl(id, draws) {
  let last
  for (const draw of draws) last = await simulateNextBall(id, { random: () => draw })
  return last
}

test('overs total extras, settle bucket boundaries once, and rank ties consistently', async () => {
  const id = ids[3]
  const [a, b] = fans
  const { roundId } = await Match.findById(id)
  assert.deepEqual((await ranks(id, a).expect(200)).body, { roundId, leaders: [], viewer: null })
  for (const fan of fans) await pick(id, fan, first).expect(201)
  await bowl(id, [0.98, 0.8, 0, 0, 0, 0])
  assert.equal((await ranks(id).expect(200)).body.leaders.length, 0)
  const fifthRun = await bowl(id, [0])
  assert.deepEqual(fifthRun.ball.overResult, { runs: 5, bucket: '0-5' })
  const tied = (await ranks(id, a).expect(200)).body
  assert.deepEqual(tied.leaders.map(row => row.userId), fans.map(fan => fan.user.id).sort())
  assert.deepEqual(tied.leaders.map(({ rank, points }) => ({ rank, points })), [
    { rank: 1, points: 10 }, { rank: 1, points: 10 },
  ])
  assert.equal(tied.viewer.userId, a.user.id)
  assert.equal(JSON.stringify(tied).includes('@example.com'), false)
  const repeated = await settlePredictions({ roundId, innings: 1, over: 1, seq: fifthRun.ball.seq, runs: 11 })
  assert.equal(repeated.modifiedCount, 0)
  assert.deepEqual((await ranks(id, a).expect(200)).body, tied)

  await pick(id, a, { ...first, over: 2 }).expect(201)
  await pick(id, b, { ...first, over: 2, bucket: '11+' }).expect(201)
  assert.deepEqual((await bowl(id, [0.9, 0, 0, 0, 0, 0])).ball.overResult, { runs: 6, bucket: '6-10' })
  const adjacent = (await ranks(id).expect(200)).body
  assert.deepEqual(adjacent.leaders.map(row => row.points), [13, 13])

  await pick(id, a, { ...first, innings: 2, bucket: '6-10' }).expect(201)
  await pick(id, b, { ...first, innings: 2, bucket: '11+' }).expect(201)
  assert.deepEqual((await bowl(id, [0.9, 0.8, 0, 0, 0, 0])).ball.overResult, { runs: 10, bucket: '6-10' })
  const board = (await ranks(id, b).expect(200)).body
  assert.deepEqual(board.leaders.map(row => [row.rank, row.points]), [[1, 23], [2, 16]])
  assert.equal(board.viewer.rank, 2)
  assert.equal((await mine(id, a).expect(200)).body.predictions.at(-1).actualRuns, 10)
})

test('a short chase settles played balls, voids the unplayed over, and resets ranks next round', async () => {
  const id = ids[4]
  const [a, b] = fans
  const { roundId } = await Match.findById(id)
  for (const fan of fans) await pick(id, fan, { ...first, bucket: fan === a ? '11+' : '0-5' }).expect(201)
  const elevenRuns = await bowl(id, [0.98, 0.9, 0.8, 0, 0, 0, 0])
  assert.deepEqual(elevenRuns.ball.overResult, { runs: 11, bucket: '11+' })
  assert.deepEqual((await ranks(id).expect(200)).body.leaders.map(row => row.points), [10, 0])
  await bowl(id, [0, 0, 0, 0, 0, 0])
  await pick(id, a, { ...first, innings: 2, bucket: '11+' }).expect(201)
  await bowl(id, [0.9])
  await pick(id, a, { ...first, innings: 2, over: 2 }).expect(201)
  const winning = await bowl(id, [0.9])
  assert.equal(winning.ball.legal, true)
  assert.equal(winning.match.score.innings[1].legalBalls, 2)
  assert.deepEqual(winning.ball.overResult, { runs: 12, bucket: '11+' })
  const { predictions } = (await mine(id, a).expect(200)).body
  assert.deepEqual(predictions.map(row => row.status), ['settled', 'settled', 'void'])
  assert.deepEqual(predictions.map(row => row.points), [10, 10, 0])

  const fresh = await bowl(id, [0])
  assert.notEqual(fresh.match.roundId, roundId)
  assert.deepEqual((await ranks(id, a).expect(200)).body, { roundId: fresh.match.roundId, leaders: [], viewer: null })

  // Recreate an unsettled row from a completed round written before this feature.
  const archived = { roundId, userId: a.user.id, innings: 2, over: 1 }
  await Prediction.updateOne(archived, { $set: { points: 0, status: 'pending' }, $unset: { settledAtSeq: '' } })
  await recoverPendingPredictions()
  const restored = await Prediction.findOne(archived).lean()
  assert.equal(restored.status, 'settled')
  assert.equal(restored.points, 10)
  assert.equal(restored.settledAtSeq, winning.ball.seq)
})
