import mongoose from 'mongoose'
import app from './app.js'
import { attachMatchHub } from './realtime/matchHub.js'
import { subscribeThroughRedis } from './realtime/redisEvents.js'
import { prepareMatches } from './services/matches.js'
import { config } from './config/env.js'
import { connectDatabase, disconnectDatabase } from './config/database.js'
import { databaseErrorDetails } from './config/databaseError.js'
import { startMatchJobs } from './services/matchJobs.js'

let retryTimer
let jobs
let stopping = false
let databaseConnectedOnce = false

mongoose.connection.on('connected', () => {
  databaseConnectedOnce = true
  console.log('MongoDB connected.')
})
mongoose.connection.on('disconnected', () => console.log('MongoDB disconnected.'))
mongoose.connection.on('error', (error) => {
  if (databaseConnectedOnce) console.error('MongoDB connection error.', JSON.stringify(databaseErrorDetails(error)))
})

async function startDatabase() {
  try {
    await connectDatabase(config.database)
  } catch (error) {
    if (stopping) return
    // The driver handles reconnects after the first successful connection.
    console.error('MongoDB unavailable. Retrying in 5s.', JSON.stringify(databaseErrorDetails(error)))
    retryTimer = setTimeout(startDatabase, 5000)
    return
  }
  await startMatches()
}

async function startMatches() {
  if (stopping) return
  try {
    await prepareMatches()
    if (!stopping && !config.redis) jobs = startMatchJobs(config)
  } catch (error) {
    if (stopping) return
    console.error('Match initialization failed. Retrying in 5s.', JSON.stringify(databaseErrorDetails(error)))
    retryTimer = setTimeout(startMatches, 5000)
  }
}

const server = app.listen(config.port, config.host, () => {
  const mode = config.redis ? 'Redis subscriber' : 'standalone'
  console.log(`Krikbuzz API ${config.instanceId} listening on ${config.host} port ${config.port} (${mode})`)
  startDatabase()
})

const hub = attachMatchHub(server, {
  instanceId: config.instanceId,
  subscribe: config.redis ? subscribeThroughRedis(config.redis) : undefined,
})

function shutdown() {
  if (stopping) return
  stopping = true
  clearTimeout(retryTimer)
  const stopped = Promise.all([hub.close(), jobs?.stop()])
  server.close(async () => {
    await stopped
    await disconnectDatabase()
  })
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
