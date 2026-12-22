import mongoose from 'mongoose'
import app from './app.js'
import { config } from './config/env.js'
import { connectDatabase, disconnectDatabase } from './config/database.js'

let retryTimer
let stopping = false

mongoose.connection.on('connected', () => console.log('MongoDB connected.'))
mongoose.connection.on('disconnected', () => console.log('MongoDB disconnected.'))
mongoose.connection.on('error', () => console.error('MongoDB connection error.'))

async function startDatabase() {
  try {
    await connectDatabase(config.database)
  } catch {
    if (stopping) return
    // The driver handles reconnects after the first successful connection.
    console.error('MongoDB unavailable. Check the replica set and configuration. Retrying in 5s.')
    retryTimer = setTimeout(startDatabase, 5000)
  }
}

const server = app.listen(config.port, '127.0.0.1', () => {
  console.log(`Krikbuzz API running at http://127.0.0.1:${config.port}`)
  startDatabase()
})

function shutdown() {
  if (stopping) return
  stopping = true
  clearTimeout(retryTimer)
  server.close(async () => {
    await disconnectDatabase()
  })
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
