import mongoose from 'mongoose'
import app from './app.js'
import { attachMatchHub } from './realtime/matchHub.js'
import { prepareMatches } from './services/matches.js'
import { createSimulator } from './simulator/matchSimulator.js'
import { config } from './config/env.js'
import { createCommentaryProvider } from './services/commentaryProvider.js'
import { startCommentaryWorker } from './services/commentaryWorker.js'
import { createInningsSummaryProvider, startInningsSummaryWorker } from './services/inningsSummaryWorker.js'
import { connectDatabase, disconnectDatabase } from './config/database.js'

const simulator = createSimulator('demo')
let commentaryWorker
let inningsSummaryWorker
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
    return
  }
  await startMatches()
}

async function startMatches() {
  if (stopping) return
  try {
    await prepareMatches()
    if (!stopping) {
      simulator.start()
      commentaryWorker = startCommentaryWorker(config.openAiApiKey ? createCommentaryProvider({ apiKey: config.openAiApiKey }) : null)
      inningsSummaryWorker = startInningsSummaryWorker(config.openAiApiKey ? createInningsSummaryProvider({ apiKey: config.openAiApiKey }) : undefined)
    }
  } catch (error) {
    if (stopping) return
    console.error('Match initialization failed. Retrying in 5s.', error.name)
    retryTimer = setTimeout(startMatches, 5000)
  }
}

const server = app.listen(config.port, '127.0.0.1', () => {
  console.log(`Krikbuzz API running at http://127.0.0.1:${config.port}`)
  startDatabase()
})

const hub = attachMatchHub(server)

function shutdown() {
  if (stopping) return
  stopping = true
  clearTimeout(retryTimer)
  const stopped = Promise.all([simulator.stop(), hub.close(), commentaryWorker?.stop(), inningsSummaryWorker?.stop()])
  server.close(async () => {
    await stopped
    await disconnectDatabase()
  })
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
