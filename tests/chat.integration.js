import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import mongoose from 'mongoose'
import request from 'supertest'
import { createApp } from '../server/src/app.js'
import { connectDatabase, disconnectDatabase } from '../server/src/config/database.js'
import { readConfig } from '../server/src/config/env.js'
import { ChatMessage } from '../server/src/models/ChatMessage.js'
import { ChatRateLimit } from '../server/src/models/ChatRateLimit.js'
import { Match, Round } from '../server/src/models/Match.js'
import { Session } from '../server/src/models/Session.js'
import { User } from '../server/src/models/User.js'
import { registerFan } from '../server/src/services/auth.js'
import { createChatModerator } from '../server/src/services/chatModeration.js'
import { prepareMatches, seedMatch } from '../server/src/services/matches.js'

const roomIds = [randomUUID(), randomUUID()]
const [room, otherRoom] = roomIds
const fans = []
const cleanText = 'That cover drive was ridiculous!'
const blockedText = 'You are an idiot and no one wants you here.'
const providerCalls = []
const moderateChat = createChatModerator({
  apiKey: 'test-key',
  request: async (_url, { body }) => {
    const { input } = JSON.parse(body)
    providerCalls.push(input)
    if (input === 'What an over!') return new Response(null, { status: 503 })
    return Response.json({ results: [{ flagged: input === blockedText }] })
  },
})
const app = createApp({ moderateChat })

function post(fan, text, matchId = room) {
  return request(app).post(`/api/matches/${matchId}/chat`)
    .set('Authorization', `Bearer ${fan.token}`).send({ text })
}

before(async () => {
  const { database } = readConfig({ NODE_ENV: 'test', MONGODB_TEST_URI: process.env.MONGODB_TEST_URI })
  await connectDatabase(database)
  assert.equal(mongoose.connection.name, 'krikbuzz_test')
  await prepareMatches()
  for (const id of roomIds) await seedMatch(id)
  for (let i = 0; i < 3; i++) {
    fans.push(await registerFan({ name: `Fan ${i}`, email: `${randomUUID()}@example.com`, password: randomUUID() }))
  }
})

after(async () => {
  try {
    if (mongoose.connection.name !== 'krikbuzz_test') return
    const users = { $in: fans.map(fan => fan.user.id) }
    await ChatRateLimit.deleteMany({ _id: users })
    await ChatMessage.deleteMany({ matchId: { $in: roomIds } })
    await Session.deleteMany({ userId: users })
    await User.deleteMany({ _id: users })
    await Round.deleteMany({ matchId: { $in: roomIds } })
    await Match.deleteMany({ _id: { $in: roomIds } })
  } finally {
    await disconnectDatabase()
  }
})

test('only an authenticated fan with valid input reaches moderation, and only an approval is stored', async () => {
  const [fan] = fans
  await post({ token: 'invalid-token' }, cleanText).expect(401)
  await post(fan, '   ').expect(400)
  await post(fan, 'a'.repeat(281)).expect(400)
  await post(fan, cleanText, randomUUID()).expect(404)
  await request(app).post(`/api/matches/${room}/chat`).set('Authorization', `Bearer ${fan.token}`)
    .send({ text: cleanText, senderId: fans[1].user.id }).expect(400)
  assert.equal(await ChatRateLimit.countDocuments({ _id: fan.user.id }), 0)
  assert.equal(providerCalls.length, 0)

  const { body: { message } } = await post(fan, ` ${cleanText} `).expect(201)
  assert.equal(message.text, cleanText)
  assert.equal(message.senderId, fan.user.id)
  assert.equal(message.senderName, fan.user.name)
  assert.equal(message.matchId, room)
  const blocked = await post(fan, blockedText).expect(422)
  assert.equal(blocked.body.code, 'CHAT_MESSAGE_BLOCKED')
  const failed = await post(fan, 'What an over!').expect(503).expect('Retry-After', '5')
  assert.equal(failed.body.code, 'CHAT_MODERATION_UNAVAILABLE')
  const saved = await ChatMessage.find({ matchId: room }).lean()
  assert.deepEqual(saved.map(({ _id, text, createdAt }) => [String(_id), text, createdAt.toISOString()]), [
    [message.id, cleanText, message.createdAt],
  ])
  assert.deepEqual(providerCalls, [cleanText, blockedText, 'What an over!'])
})

test('six concurrent sends share a fan quota across matches, and the window frees a single expired slot', async () => {
  const [, fan, secondFan] = fans
  const callsBefore = providerCalls.length
  const results = await Promise.all(Array.from({ length: 6 }, (_, i) =>
    post(fan, `Nice over ${i}!`, roomIds[i % roomIds.length])))
  assert.deepEqual(results.map(result => result.status).sort(), [201, 201, 201, 201, 201, 429])
  const limited = results.find(result => result.status === 429)
  const retryAfter = Number(limited.headers['retry-after'])
  assert.ok(retryAfter >= 1 && retryAfter <= 10)
  assert.equal(limited.body.code, 'CHAT_RATE_LIMITED')
  assert.equal(providerCalls.length - callsBefore, 5)
  await post(secondFan, 'Great spell.').expect(201)

  // Age just one timestamp independently of the TTL process or a boundary sleep.
  await ChatRateLimit.updateOne({ _id: fan.user.id }, { $set: { 'attempts.0': new Date(0) } })
  await post(fan, 'Well bowled!').expect(201)
  await post(fan, 'Another good one.').expect(429)
  assert.equal(await ChatMessage.countDocuments({ senderId: fan.user.id }), 6)
})

test('history pages are chronological, exclusive, bounded and match-specific', async () => {
  const marker = randomUUID()
  const id = randomUUID()
  roomIds.push(id)
  await seedMatch(id)
  await ChatMessage.insertMany(Array.from({ length: 34 }, (_, i) => ({
    matchId: id, senderId: fans[0].user.id, senderName: 'Fan', text: marker + i,
  })))
  const path = '/api/matches/' + id + '/chat'
  const { body: latest } = await request(app).get(path).expect(200)
  assert.equal(latest.messages.length, 30)
  assert.equal(latest.nextBefore, latest.messages[0].id)
  const { body: older } = await request(app).get(path).query({ before: latest.nextBefore }).expect(200)
  assert.equal(older.nextBefore, null)
  const rows = [...older.messages, ...latest.messages]
  assert.deepEqual(rows.map(row => row.text), Array.from({ length: 34 }, (_, i) => marker + i))
  await request(app).get(path).query({ before: 'bad' }).expect(400)
  await request(app).get('/api/matches/' + randomUUID() + '/chat').expect(404)
})
