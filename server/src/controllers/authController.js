import { parse } from 'cookie'
import { config } from '../config/env.js'
import { Session } from '../models/Session.js'
import { loginUser, registerFan, resolveSession } from '../services/auth.js'

const cookieName = 'kb_session'
const cookieOptions = {
  httpOnly: true,
  sameSite: 'strict',
  secure: config.secureCookies,
  path: '/api/auth',
}

function sendSession(res, data, status) {
  res.cookie(cookieName, data.token, cookieOptions)
  res.status(status).json(data)
}

export async function signup(req, res) {
  try {
    const result = await registerFan(req.body)
    if (req.get('X-Krikbuzz-Client') === 'web') {
      // The web signup form sends the fan to sign in with the new account.
      res.status(201).json(result)
    } else {
      sendSession(res, result, 201)
    }
  } catch (error) {
    if (error.code !== 11000 || !error.keyPattern?.email) throw error
    res.status(409).json({ error: 'An account with this email already exists.', field: 'email' })
  }
}

export async function login(req, res) {
  const result = await loginUser(req.body)
  if (!result) return res.status(401).json({ error: 'Incorrect email or password.' })
  sendSession(res, result, 200)
}

// This is the only endpoint accepting the browser cookie as a credential.
// Protected API operations require an explicit Authorization header.
export function readBrowserSession(req, res, next) {
  if (req.get('X-Krikbuzz-Client') !== 'web') {
    return res.status(400).json({ error: 'Expected a browser session request.' })
  }
  const token = parse(req.headers.cookie ?? '')[cookieName]
  if (!token) return res.json({ user: null })

  req.browserToken = token
  next()
}

export async function restore(req, res) {
  const token = req.browserToken
  const identity = await resolveSession(token)
  if (!identity) {
    res.clearCookie(cookieName, cookieOptions)
    return res.json({ user: null, expired: true })
  }
  res.json({ user: identity.user, token })
}

export function me(req, res) {
  res.json({ user: req.auth.user })
}

export async function logout(req, res) {
  await Session.deleteOne({ _id: req.auth.sessionId })
  if (parse(req.headers.cookie ?? '')[cookieName] === req.auth.token) {
    res.clearCookie(cookieName, cookieOptions)
  }
  res.status(204).end()
}
