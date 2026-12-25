import { resolve } from 'node:path'
import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import { config } from './config/env.js'
import { matchRouter } from './routes/matches.js'
import { authRouter } from './routes/auth.js'
import { createChatRouter } from './routes/chat.js'
import { createAskRouter } from './routes/ask.js'
import { createWicketPushRouter } from './routes/wicketPush.js'
import { healthRouter } from './routes/health.js'
import { notFound, handleError } from './middleware/errors.js'
import { createChatModerator } from './services/chatModeration.js'
import { createAskClassifier } from './services/askIntent.js'

export function createApp({
  moderateChat = createChatModerator({ apiKey: config.openAiApiKey, groqApiKey: config.groqApiKey }),
  classifyAsk = createAskClassifier({ apiKey: config.openAiApiKey, groqApiKey: config.groqApiKey }),
} = {}) {
  const app = express()

  app.use((_req, res, next) => {
    res.set('X-Krikbuzz-Instance', config.instanceId)
    next()
  })
  app.use(helmet())
  app.use(cors({ origin: config.clientOrigin }))
  app.use(express.json({ limit: '32kb' }))

  app.use('/api/matches', matchRouter, createChatRouter(moderateChat), createAskRouter(classifyAsk),
    createWicketPushRouter(config.vapid))
  app.use('/api', healthRouter, authRouter, notFound)

  // Only serve generated assets. The project root and .env stay private.
  app.use(express.static(resolve(import.meta.dirname, '../../client/dist')))
  app.get(['/login', '/signup', '/account', '/status', '/match/:matchId'], (_req, res) => {
    res.sendFile(resolve(import.meta.dirname, '../../client/dist/index.html'))
  })
  app.use(notFound)
  app.use(handleError)
  return app
}

export default createApp()
