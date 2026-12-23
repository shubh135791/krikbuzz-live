import { resolve } from 'node:path'
import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import { config } from './config/env.js'
import { matchRouter } from './routes/matches.js'
import { authRouter } from './routes/auth.js'
import { healthRouter } from './routes/health.js'
import { notFound, handleError } from './middleware/errors.js'

export function createApp() {
  const app = express()

  app.use(helmet())
  app.use(cors({ origin: config.clientOrigin }))
  app.use(express.json({ limit: '32kb' }))

  app.use('/api/matches', matchRouter)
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
