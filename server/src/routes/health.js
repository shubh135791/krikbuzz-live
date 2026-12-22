import { Router } from 'express'

export const healthRouter = Router()

healthRouter.get('/health', (_req, res) => {
  // A cached success could hide a server outage.
  res.set('Cache-Control', 'no-store').json({ status: 'ok' })
})
