import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { validate } from '../middleware/validate.js'
import { askMatch } from '../services/matchAnswers.js'

const input = z.strictObject({
  question: z.string().trim().min(1, 'Enter a question.').max(240, 'Use at most 240 characters.'),
})

export function createAskRouter(classify) {
  const router = Router()
  const limit = rateLimit({
    windowMs: 60_000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many questions. Wait a moment and try again.' },
  })

  router.post('/:id/ask', limit, validate(input), async (req, res) => {
    const result = await askMatch(req.params.id, req.body.question, classify)
    if (!result) return res.status(404).json({ error: 'Match not found.' })
    res.json(result)
  })
  return router
}
