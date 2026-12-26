import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import bcrypt from 'bcrypt'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import request from 'supertest'
import app from '../server/src/app.js'
import { connectDatabase, disconnectDatabase } from '../server/src/config/database.js'
import { config, readConfig } from '../server/src/config/env.js'
import { User } from '../server/src/models/User.js'
import { Session } from '../server/src/models/Session.js'

const database = readConfig({ NODE_ENV: 'test', MONGODB_TEST_URI: process.env.MONGODB_TEST_URI }).database
const run = randomUUID()
const fan = { name: '  Riya Rao  ', email: `fan-${run}@example.com`, password: randomUUID() }
const adminEmail = `admin-${run}@example.com`
const raceEmail = `race-${run}@example.com`
const browserEmail = `browser-${run}@example.com`
const bearer = token => 'Bearer ' + token
const post = (path, body) => request(app).post('/api/auth/' + path).send(body)
const credentials = { email: fan.email, password: fan.password }
const seed = email => promisify(execFile)(process.execPath, ['server/scripts/create-admin.js'], {
  env: { ...process.env, NODE_ENV: 'test', MONGODB_TEST_URI: database.uri,
    ADMIN_NAME: 'Test admin', ADMIN_EMAIL: email, ADMIN_PASSWORD: fan.password },
})
let signup

before(async () => {
  await connectDatabase(database)
  assert.equal(mongoose.connection.name, 'krikbuzz_test')
  signup = await post('signup', fan).expect(201)
})

after(async () => {
  try {
    if (mongoose.connection.name === 'krikbuzz_test' && mongoose.connection.readyState === 1) {
      const ids = await User.find({ email: { $in: [fan.email, adminEmail, raceEmail, browserEmail] } }).distinct('_id')
      await Session.deleteMany({ userId: { $in: ids } })
      await User.deleteMany({ _id: { $in: ids } })
    }
  } finally {
    await disconnectDatabase()
  }
})

test('signup returns a safe fan profile, hashed password and a one-hour session', async () => {
  const { token, user } = signup.body
  assert.deepEqual(user, { id: user.id, name: 'Riya Rao', email: fan.email, role: 'fan' })
  assert.equal(signup.headers['cache-control'], 'no-store')
  assert.match(signup.headers['set-cookie'][0], /HttpOnly.*SameSite=Strict/)
  const record = await User.findById(user.id).select('+passwordHash')
  assert.ok(await bcrypt.compare(fan.password, record.passwordHash))
  assert.equal((await User.findById(user.id)).passwordHash, undefined)
  const { sub, iat, exp } = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] })
  assert.equal(sub, user.id)
  assert.equal(exp - iat, 3600)
})

test('invalid input, blank passwords, oversized UTF-8 passwords and role injection are rejected', async () => {
  for (const invalid of [
    { name: '  ' }, { email: 'no-at' }, { password: 'tiny' }, { password: '        ' },
    { password: '🏏'.repeat(19) }, { role: 'admin' }, { email: { $ne: null } },
  ]) await post('signup', { ...fan, ...invalid }).expect(400)
  assert.equal((await User.findById(signup.body.user.id)).role, 'fan')
})

test('web signup creates an account and returns a token, while login starts the browser session', async () => {
  const agent = request.agent(app)
  const webClient = 'X-Krikbuzz-Client'
  const { body, headers } = await agent.post('/api/auth/signup').set(webClient, 'web')
    .send({ ...fan, email: browserEmail }).expect(201)
  assert.equal(body.user.email, browserEmail)
  assert.equal(headers['set-cookie'], undefined)
  await agent.get('/api/auth/me').set('Authorization', bearer(body.token)).expect(200, { user: body.user })
  await agent.get('/api/auth/session').set(webClient, 'web').expect(200, { user: null })

  const login = await agent.post('/api/auth/login').send({ ...credentials, email: browserEmail }).expect(200)
  assert.match(login.headers['set-cookie'][0], /^kb_session=/)
  await agent.get('/api/auth/session').set(webClient, 'web').expect(200, login.body)
})

test('the unique index rejects concurrent and case-insensitive duplicates', async () => {
  const results = await Promise.all([raceEmail, raceEmail.toUpperCase()].map(email =>
    post('signup', { ...fan, email })))
  assert.deepEqual(results.map(r => r.status).sort(), [201, 409])
  assert.equal(await User.countDocuments({ email: raceEmail }), 1)
})

test('login normalizes email and a Bearer token identifies the current user', async () => {
  const { body } = await post('login', { ...credentials, email: ' ' + fan.email.toUpperCase() + ' ' }).expect(200)
  assert.deepEqual(body.user, signup.body.user)
  await request(app).get('/api/auth/me').set('Authorization', bearer(body.token))
    .expect(200, { user: signup.body.user })
})

test('unknown accounts and incorrect passwords receive the same message', async () => {
  const a = await post('login', { ...credentials, password: randomUUID() }).expect(401)
  const b = await post('login', { ...credentials, email: `missing-${run}@example.com` }).expect(401)
  assert.deepEqual(a.body, b.body)
})

test('rejects missing, invalid and expired authentication', async () => {
  const { sub, jti, iss, aud } = jwt.decode(signup.body.token)
  const expired = jwt.sign({ sub, jti, iss, aud }, config.jwtSecret, { expiresIn: -1 })
  await request(app).get('/api/auth/me').expect(401)
  for (const token of ['invalid', expired]) {
    await request(app).get('/api/auth/me').set('Authorization', bearer(token)).expect(401)
  }
})

test('a browser cookie restores an existing session but cannot replace a Bearer header', async () => {
  const cookie = signup.headers['set-cookie'][0].split(';')[0]
  await request(app).get('/api/auth/session').set('Cookie', cookie).expect(400)
  await request(app).get('/api/auth/session').set('X-Krikbuzz-Client', 'web')
    .set('Cookie', cookie).expect(200, signup.body)
  await request(app).get('/api/auth/me').set('Cookie', cookie).expect(401)
})

test('logout revokes this session on the server and preserves an independent device', async () => {
  const agent = request.agent(app)
  const { body } = await agent.post('/api/auth/login').send(credentials).expect(200)
  await agent.post('/api/auth/logout').set('Authorization', bearer(body.token)).expect(204)
  await agent.get('/api/auth/session').set('X-Krikbuzz-Client', 'web').expect(200, { user: null })
  await request(app).get('/api/auth/me').set('Authorization', bearer(body.token)).expect(401)
  await request(app).get('/api/auth/me').set('Authorization', bearer(signup.body.token)).expect(200)
})

test('admin seed cannot promote an existing fan, and permissions reflect the current DB role', async () => {
  const path = '/api/admin/access'
  await request(app).get(path).expect(401)
  await assert.rejects(seed(fan.email), /already exists/)
  await request(app).get(path).set('Authorization', bearer(signup.body.token)).expect(403)
  await seed(adminEmail)
  const { body } = await post('login', { email: adminEmail, password: fan.password }).expect(200)
  assert.equal(body.user.role, 'admin')
  await request(app).get(path).set('Authorization', bearer(body.token)).expect(200, { access: 'granted' })
  await User.updateOne({ email: adminEmail }, { role: 'fan' })
  await request(app).get(path).set('Authorization', bearer(body.token)).expect(403)
})

test('a stale account claim cannot override the role stored in MongoDB', async () => {
  const claims = jwt.decode(signup.body.token)
  const staleToken = jwt.sign({ ...claims, role: 'admin' }, config.jwtSecret)
  await request(app).get('/api/admin/access').set('Authorization', bearer(staleToken)).expect(403)
})

test('expired database sessions are rejected even before TTL cleanup', async () => {
  const { body } = await post('login', credentials).expect(200)
  const { jti } = jwt.decode(body.token)
  await Session.updateOne({ _id: jti }, { expiresAt: new Date(Date.now() - 1000) })
  await request(app).get('/api/auth/me').set('Authorization', bearer(body.token)).expect(401)
  const response = await request(app).get('/api/auth/session').set('X-Krikbuzz-Client', 'web')
    .set('Cookie', 'kb_session=' + body.token).expect(200, { user: null, expired: true })
  assert.match(response.headers['set-cookie'][0], /Expires=Thu, 01 Jan 1970/)
})

test('the login limiter blocks repeated failed submissions', async () => {
  let response
  for (let i = 0; i < 11; i++) {
    response = await post('login', {})
    if (response.status === 429) break
    assert.equal(response.status, 400)
  }
  assert.equal(response.status, 429)
  assert.ok(response.headers['retry-after'])
})
