import { resolve } from 'node:path'
import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import { config } from './config/env.js'
import { healthRouter } from './routes/health.js'
import { notFound, handleError } from './middleware/errors.js'

const app = express()

app.use(helmet())
app.use(cors({ origin: config.clientOrigin }))
app.use(express.json({ limit: '32kb' }))

app.use('/api', healthRouter, notFound)

// Only serve generated assets. The project root and .env stay private.
app.use(express.static(resolve(import.meta.dirname, '../../client/dist')))
app.use(notFound)
app.use(handleError)

export default app
