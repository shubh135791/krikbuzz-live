import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import mongoose from 'mongoose'
import request from 'supertest'
import app from '../server/src/app.js'
import { readConfig } from '../server/src/config/env.js'
import { connectDatabase, databaseReady, disconnectDatabase } from '../server/src/config/database.js'

// Use the test URI exclusively, even when run from a development environment.
const { database } = readConfig({ NODE_ENV: 'test', MONGODB_TEST_URI: process.env.MONGODB_TEST_URI })
const Probe = mongoose.model('ConnectionProbe', { _id: String, count: Number })
const commitId = randomUUID()
const abortId = randomUUID()

before(async () => {
  await connectDatabase(database)
  assert.equal(mongoose.connection.name, 'krikbuzz_test')
  assert.ok(await databaseReady(), 'Start a writable replica set before running this test.')
  await Probe.createCollection()
})

after(async () => {
  try {
    if (mongoose.connection.readyState === 1) await Probe.deleteMany({ _id: { $in: [commitId, abortId] } })
  } finally {
    await disconnectDatabase()
  }
})

test('a committed write survives closing and reopening the connection', async () => {
  await request(app).get('/api/ready').expect(200, { status: 'ready' })
  await mongoose.connection.transaction(async (session) => {
    await new Probe({ _id: commitId, count: 1 }).save({ session })
  })

  await disconnectDatabase()
  await request(app).get('/api/health').expect(200, { status: 'ok' })
  await request(app).get('/api/ready').expect(503, { status: 'unavailable' })
  await connectDatabase(database)
  assert.equal((await Probe.findById(commitId)).count, 1)
})

test('an aborted change is visible inside the transaction only', async () => {
  await Probe.create({ _id: abortId, count: 1 })
  await assert.rejects(
    mongoose.connection.transaction(async (session) => {
      await Probe.updateOne({ _id: abortId }, { $set: { count: 99 } }, { session })
      assert.equal((await Probe.findById(abortId).session(session)).count, 99)
      throw new Error('deliberate abort')
    }),
    /deliberate abort/,
  )
  assert.equal((await Probe.findById(abortId)).count, 1)
})
