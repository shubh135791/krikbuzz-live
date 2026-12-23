import { Router } from 'express'
import { simulate } from '../controllers/simulationController.js'
import { authenticate } from '../middleware/authenticate.js'
import { authorize } from '../middleware/authorize.js'
import { databaseReady } from '../config/database.js'
import { ballsSince, listMatches, prepareMatches } from '../services/matches.js'

export const matchRouter = Router()

matchRouter.use(async (_req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (!await databaseReady()) {
    return res.status(503).json({ error: 'Match service unavailable. Please retry shortly.' })
  }
  await prepareMatches()
  next()
})

matchRouter.get('/', async (_req, res) => {
  res.json({ matches: await listMatches() })
})

matchRouter.get('/:id/balls', async (req, res) => {
  const since = req.query.since ?? '0'
  if (typeof since !== 'string' || !/^\d+$/.test(since) || !Number.isSafeInteger(Number(since))) {
    return res.status(400).json({ error: 'since must be a non-negative safe integer.' })
  }
  const balls = await ballsSince(req.params.id, Number(since))
  if (balls === null) return res.status(404).json({ error: 'Match not found.' })
  res.json({ balls })
})

matchRouter.post('/:id/simulate', authenticate, authorize('admin'), simulate)
