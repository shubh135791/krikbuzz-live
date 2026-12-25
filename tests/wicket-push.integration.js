import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import mongoose from 'mongoose'
import request from 'supertest'
import { generateVAPIDKeys } from 'web-push'

const keys = generateVAPIDKeys()
process.env.VAPID_SUBJECT = 'mailto:push-test@example.com'
process.env.VAPID_PUBLIC_KEY = keys.publicKey
process.env.VAPID_PRIVATE_KEY = keys.privateKey

const { default: app } = await import('../server/src/app.js')
const { config, readConfig } = await import('../server/src/config/env.js')
const { connectDatabase, disconnectDatabase } = await import('../server/src/config/database.js')
const { prepareMatches, recordBall, seedMatch, StaleSequenceError } = await import('../server/src/services/matches.js')
const { PushSubscription, WicketPush } = await import('../server/src/models/WicketPush.js')
const { processWicketPush } = await import('../server/src/services/wicketPushWorker.js')
const matchId = randomUUID()
const path = '/api/matches/' + matchId + '/wicket-push'
const signal = new AbortController().signal

function browserSubscription() {
  return {
    endpoint: 'https://fcm.googleapis.com/fcm/send/' + randomUUID(),
    keys: { p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString('base64url') },
  }
}

before(async () => {
  const { database } = readConfig({ NODE_ENV: 'test', MONGODB_TEST_URI: process.env.MONGODB_TEST_URI })
  await connectDatabase({ ...database, dbName: 'krikbuzz_push_test_' + randomBytes(6).toString('hex') })
  await prepareMatches()
})

after(async () => {
  try {
    await mongoose.connection.db?.dropDatabase()
  } finally {
    await disconnectDatabase()
  }
})

test('one committed wicket produces one push per active subscription, even when the job is replayed', async () => {
  const match = await seedMatch(matchId)
  const [home, away] = match.score.teams
  const bowlerId = away.players[0].id
  const fan = browserSubscription()
  const expired = browserSubscription()
  const late = browserSubscription()

  assert.deepEqual((await request(app).get(path).expect(200)).body, { publicKey: keys.publicKey })
  await request(app).put(path).send({ ...fan, endpoint: 'https://127.0.0.1/push' }).expect(400)
  await request(app).post(path + '/status').send(fan).expect(200, { enabled: false })
  await request(app).put(path).send(fan).expect(200, { enabled: true })
  await request(app).put(path).send(fan).expect(200, { enabled: true })
  await request(app).put(path).send(expired).expect(200)
  await request(app).put(path).send({ ...fan, keys: expired.keys }).expect(409)
  await request(app).post(path + '/status').send(fan).expect(200, { enabled: true })
  await request(app).delete(path).send({ ...fan, keys: expired.keys }).expect(204)
  await request(app).post(path + '/status').send(fan).expect(200, { enabled: true })

  const deliveries = []
  const send = async (subscription, payload) => {
    if (subscription.endpoint === expired.endpoint) throw Object.assign(new Error(), { statusCode: 410 })
    deliveries.push({ subscription, payload })
  }
  const processJob = () => processWicketPush({ send, signal })

  await recordBall(matchId, 0, { bowlerId, batRuns: 1 })
  assert.equal(await processJob(), false)
  const wicket = { bowlerId, dismissal: { kind: 'bowled', batterId: home.players[1].id } }
  const outcomes = await Promise.allSettled([recordBall(matchId, 1, wicket), recordBall(matchId, 1, wicket)])
  assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1)
  assert.ok(outcomes.find(result => result.status === 'rejected').reason instanceof StaleSequenceError)
  await request(app).get('/api/matches/' + matchId + '/balls?since=1').expect(200)
  await request(app).put(path).send(late).expect(200)
  assert.deepEqual((await Promise.all([processJob(), processJob()])).sort(), [false, true])
  assert.deepEqual(deliveries.map(({ subscription }) => subscription.endpoint), [fan.endpoint])
  assert.equal(deliveries[0].payload.seq, 2)
  assert.equal(deliveries[0].payload.matchId, matchId)
  assert.match(deliveries[0].payload.body, /1\/1 \(0\.2 ov\)/)
  assert.equal(await PushSubscription.exists({ endpoint: expired.endpoint }), null)

  await WicketPush.updateOne({ matchId, seq: 2 }, { $set: { dueAt: new Date() } })
  assert.equal(await processJob(), true)
  assert.equal(deliveries.length, 1)
  await request(app).delete(path).send(fan).expect(204)
  await request(app).post(path + '/status').send(fan).expect(200, { enabled: false })
  await recordBall(matchId, 2, { bowlerId, dismissal: { kind: 'bowled', batterId: home.players[2].id } })
  assert.equal(await processJob(), true)
  assert.deepEqual(deliveries.map(({ subscription }) => subscription.endpoint), [fan.endpoint, late.endpoint])
})

test('unconfigured deployments report wicket push as unavailable', async () => {
  const vapid = config.vapid
  config.vapid = undefined
  try {
    const { createApp } = await import('../server/src/app.js')
    await request(createApp()).get(path).expect(200, { publicKey: null })
    await request(createApp()).put(path).send(browserSubscription()).expect(503)
  } finally {
    config.vapid = vapid
  }
})
