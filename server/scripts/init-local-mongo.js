import { setTimeout as sleep } from 'node:timers/promises'
import mongoose from 'mongoose'

// Only target the loopback port published by compose.yaml. Never use an Atlas URI here.
const host = '127.0.0.1:27017'
const client = new mongoose.mongo.MongoClient(`mongodb://${host}/?directConnection=true`, {
  serverSelectionTimeoutMS: 60000,
})

async function initialize() {
  await client.connect()
  const admin = client.db('admin')
  const current = await admin.command({ hello: 1 })
  if (!current.setName && current.isreplicaset) {
    await admin.command({
      replSetInitiate: { _id: 'rs0', members: [{ _id: 0, host }] },
    })
  }

  for (let i = 0; i < 60; i++) {
    const state = await admin.command({ hello: 1 })
    if (state.setName === 'rs0' && state.isWritablePrimary) {
      console.log('Local MongoDB replica set rs0 is ready.')
      return
    }
    await sleep(1000)
  }
  throw new Error('Local replica set rs0 did not elect a primary. Check docker compose logs mongo.')
}

try {
  await initialize()
} finally {
  await client.close()
}
