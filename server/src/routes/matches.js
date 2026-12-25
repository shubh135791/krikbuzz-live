import { Router } from 'express'
import { validate } from '../middleware/validate.js'
import { myPredictions, pickSchema, predict } from '../controllers/predictions.js'
import { simulate } from '../controllers/simulationController.js'
import { authenticate } from '../middleware/authenticate.js'
import { authorize } from '../middleware/authorize.js'
import { databaseReady } from '../config/database.js'
import { getLeaderboard } from '../services/leaderboard.js'
import { listInningsSummaries } from '../services/inningsSummaries.js'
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

function isCursor(value) {
  return typeof value === 'string' && /^\d+$/.test(value) && Number.isSafeInteger(Number(value))
}

matchRouter.get('/:id/balls', async (req, res) => {
  const since = req.query.since ?? '0'
  const { through, roundId } = req.query
  if (!isCursor(since)) {
    return res.status(400).json({ error: 'since must be a non-negative safe integer.' })
  }
  if (through !== undefined && !isCursor(through)) {
    return res.status(400).json({ error: 'through must be a non-negative safe integer.' })
  }
  if (roundId !== undefined && (typeof roundId !== 'string' || !roundId.trim())) {
    return res.status(400).json({ error: 'roundId must be a non-empty string.' })
  }
  const balls = await ballsSince(req.params.id, Number(since), {
    through: through === undefined ? undefined : Number(through),
    roundId,
  })
  if (balls === null) return res.status(404).json({ error: 'Match not found.' })
  res.json({ balls })
})

matchRouter.get('/:id/innings-summaries', async (req, res) => {
  const { roundId } = req.query
  if (roundId !== undefined && (typeof roundId !== 'string' || !roundId.trim())) {
    return res.status(400).json({ error: 'roundId must be a non-empty string.' })
  }
  const summaries = await listInningsSummaries(req.params.id, roundId)
  if (!summaries) return res.status(404).json({ error: 'Match or round not found.' })
  res.json({ summaries })
})

matchRouter.post('/:id/simulate', authenticate, authorize('admin'), simulate)

matchRouter.get('/:id/leaderboard', (req, res, next) =>
  req.get('Authorization') ? authenticate(req, res, next) : next(), async (req, res) => {
  const board = await getLeaderboard(req.params.id, req.auth?.user.id)
  if (!board) return res.status(404).json({ error: 'Match not found.' })
  res.json(board)
})

matchRouter.get('/:id/predictions', authenticate, authorize('fan'), myPredictions)
matchRouter.post('/:id/predictions', authenticate, authorize('fan'), validate(pickSchema), predict)
