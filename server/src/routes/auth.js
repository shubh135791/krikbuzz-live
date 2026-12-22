import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { loginSchema, signupSchema } from '../../../shared/auth.js'
import { authenticate } from '../middleware/authenticate.js'
import { authorize } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import { signup, login, me, readBrowserSession, restore, logout } from '../controllers/authController.js'
import { User } from '../models/User.js'
import { Session } from '../models/Session.js'
import { databaseReady } from '../config/database.js'

export const authRouter = Router()

const loginLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Try again in 15 minutes.' },
})
const signupLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many signup requests. Try again in 15 minutes.' },
})

authRouter.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})

let authIndexes
async function requireDatabase(_req, res, next) {
  if (!await databaseReady()) {
    return res.status(503).json({ error: 'Account service unavailable. Please retry shortly.' })
  }
  // In particular, wait for the unique email index before accepting writes.
  authIndexes ??= Promise.all([User.createIndexes(), Session.createIndexes()]).catch(error => {
    authIndexes = undefined
    throw error
  })
  await authIndexes
  next()
}

authRouter.post('/auth/signup', signupLimit, validate(signupSchema), requireDatabase, signup)
authRouter.post('/auth/login', loginLimit, validate(loginSchema), requireDatabase, login)
authRouter.get('/auth/session', readBrowserSession, requireDatabase, restore)
authRouter.get('/auth/me', requireDatabase, authenticate, me)
authRouter.post('/auth/logout', requireDatabase, authenticate, logout)
authRouter.get('/admin/access', requireDatabase, authenticate, authorize('admin'), (_req, res) => {
  res.json({ access: 'granted' })
})
