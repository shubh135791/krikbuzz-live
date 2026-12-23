import { Router } from 'express'
import { databaseReady } from '../config/database.js'

export const healthRouter = Router()

healthRouter.get('/health', (_req, res) => {
  // A cached success could hide a server outage.
  res.set('Cache-Control', 'no-store')
    .set('X-Server-Time-Ms', String(Date.now()))
    .json({ status: 'ok' })
})

healthRouter.get('/ready', async (_req, res) => {
  const ready = await databaseReady()
  res.set('Cache-Control', 'no-store')
    .status(ready ? 200 : 503)
    .json({ status: ready ? 'ready' : 'unavailable' })
})
