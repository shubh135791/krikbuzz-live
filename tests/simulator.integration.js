import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import mongoose from 'mongoose'
import request from 'supertest'
import app from '../server/src/app.js'
import { connectDatabase, disconnectDatabase } from '../server/src/config/database.js'
import { readConfig } from '../server/src/config/env.js'
import { demoMatchOptions } from '../server/src/data/demo-match.js'
import { Match, Round } from '../server/src/models/Match.js'
import { Ball } from '../server/src/models/Ball.js'
import { User } from '../server/src/models/User.js'
import { Session } from '../server/src/models/Session.js'
import { createAccount } from '../server/src/services/auth.js'
import { ballsSince, prepareMatches, replayRound, seedMatch } from '../server/src/services/matches.js'
import { createSimulator, simulateNextBall } from '../server/src/simulator/matchSimulator.js'

const { database } = readConfig({ NODE_ENV: 'test', MONGODB_TEST_URI: process.env.MONGODB_TEST_URI })
const ids = [randomUUID(), randomUUID(), randomUUID()]
const users = []

async function login(role) {
  const email = role + '-' + randomUUID() + '@example.com'
  const password = randomUUID()
  const account = await createAccount({ email, password, name: role }, role)
  users.push(account._id)
  await account.save()
  const { body } = await request(app).post('/api/auth/login').send({ email, password }).expect(200)
  return 'Bearer ' + body.token
}

before(async () => {
  await connectDatabase(database)
  assert.equal(mongoose.connection.name, 'krikbuzz_test')
  await prepareMatches()
  await User.createIndexes()
  for (const id of ids) await seedMatch(id, { ...demoMatchOptions, maxOvers: 1 })
})

after(async () => {
  try {
    if (mongoose.connection.name === 'krikbuzz_test' && mongoose.connection.readyState === 1) {
      await Session.deleteMany({ userId: { $in: users } })
      await User.deleteMany({ _id: { $in: users } })
      await Ball.deleteMany({ matchId: { $in: ids } })
      await Round.deleteMany({ matchId: { $in: ids } })
      await Match.deleteMany({ _id: { $in: ids } })
    }
  } finally {
    await disconnectDatabase()
  }
})

test('only an admin can advance a match, and each success saves one server-generated ball', async () => {
  const id = ids[0]
  const endpoint = '/api/matches/' + id + '/simulate'
  const fan = await login('fan')
  const admin = await login('admin')
  await request(app).post(endpoint).expect(401)
  await request(app).post(endpoint).set('Authorization', fan).expect(403)
  await request(app).post('/api/matches/missing/simulate').set('Authorization', admin).expect(404)
  assert.equal((await Match.findById(id)).seq, 0)
  for (let seq = 1; seq <= 3; seq++) {
    const { body } = await request(app).post(endpoint).set('Authorization', admin).expect(200)
    assert.equal(body.ball.seq, seq)
    assert.equal(body.match.seq, seq)
    assert.equal(body.ball.matchId, id)
    assert.deepEqual(await replayRound(id, body.match.roundId), body.match)
  }
  assert.equal(await simulateNextBall(id, { automatic: true }), null)
  assert.deepEqual((await ballsSince(id, 0)).map(ball => ball.seq), [1, 2, 3])
  await User.updateOne({ role: 'admin', _id: { $in: users } }, { role: 'fan' })
  await request(app).post(endpoint).set('Authorization', admin).expect(403)
})

test('a short game finishes, rolls into a new round and preserves both replays', async () => {
  const id = ids[1]
  const dot = () => simulateNextBall(id, { random: () => 0 })
  const first = await dot()
  for (let i = 1; i < 6; i++) await dot()
  const chase = await simulateNextBall(id, { random: () => 0.99 })
  assert.equal(chase.ball.innings, 2)
  assert.equal(chase.ball.seq, 7)
  assert.equal(chase.match.score.innings[1].target, 1)
  assert.equal(chase.match.score.result.winnerTeamId, 'tides')
  const next = await dot()
  assert.notEqual(next.ball.roundId, first.ball.roundId)
  assert.equal(next.ball.seq, 8)
  assert.equal(next.ball.innings, 1)
  assert.equal(next.match.score.result, null)
  assert.equal(next.match.score.innings[0].overs, '0.1')
  assert.deepEqual(await replayRound(id, chase.ball.roundId), chase.match)
  assert.deepEqual(await replayRound(id, next.ball.roundId), next.match)
})

test('repeated starts and two independent timers share the same delivery schedule', async () => {
  const id = ids[2]
  const a = createSimulator(id)
  const b = createSimulator(id)
  try {
    a.start()
    a.start()
    b.start()
    const deadline = Date.now() + 10000
    while ((await Match.findById(id)).seq < 2 && Date.now() < deadline) await wait(100)
  } finally {
    await Promise.all([a.stop(), b.stop()])
  }
  const balls = await ballsSince(id, 0)
  assert.deepEqual(balls.map(ball => ball.seq), [1, 2])
  assert.ok(balls[1].recordedAt - balls[0].recordedAt > 1000, 'Overlapping writers created an early ball')
  const { roundId, score } = await Match.findById(id).lean()
  assert.deepEqual((await replayRound(id, roundId)).score, score)
})
