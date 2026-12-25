import { createServer } from 'node:http'
import { createApp } from '../../server/src/app.js'
import { config } from '../../server/src/config/env.js'
import { connectDatabase, disconnectDatabase } from '../../server/src/config/database.js'
import { attachMatchHub } from '../../server/src/realtime/matchHub.js'
import { subscribeThroughRedis } from '../../server/src/realtime/redisEvents.js'
import { prepareMatches } from '../../server/src/services/matches.js'

await connectDatabase({ ...config.database, dbName: process.env.SCALE_TEST_DB })
await prepareMatches()
const server = createServer(createApp({ moderateChat: async () => 'approved' }))
const hub = attachMatchHub(server, { instanceId: config.instanceId, subscribe: subscribeThroughRedis(config.redis) })
server.listen(0, '127.0.0.1', () => process.send({ port: server.address().port }))
process.once('SIGTERM', async () => {
  await hub.close()
  await new Promise(resolve => server.close(resolve))
  await disconnectDatabase()
  process.disconnect()
})
