import { setTimeout as wait } from 'node:timers/promises'
import { config } from './config/env.js'
import { connectDatabase, disconnectDatabase } from './config/database.js'
import { publishThroughRedis } from './realtime/redisEvents.js'
import { prepareMatches } from './services/matches.js'
import { startMatchJobs } from './services/matchJobs.js'

if (!config.redis) throw new Error('Set REDIS_URL to start the match relay.')

const controller = new AbortController()
const { signal } = controller
process.once('SIGTERM', () => controller.abort())
process.once('SIGINT', () => controller.abort())

let jobs
try {
  while (!signal.aborted) {
    try {
      await connectDatabase(config.database)
      await prepareMatches()
      break
    } catch (error) {
      if (!signal.aborted) {
        console.warn('Match relay initialization failed. Retrying in 5s.', error.name)
        await wait(5000, undefined, { signal }).catch(() => {})
      }
    }
  }
  if (!signal.aborted) {
    console.info('Krikbuzz relay ' + config.instanceId + ' started as simulator and Redis publisher.')
    jobs = startMatchJobs(config.openAiApiKey, config.vapid)
    await publishThroughRedis({ ...config.redis, signal })
  }
} finally {
  await jobs?.stop()
  await disconnectDatabase()
}
