import { resolveSession } from '../services/auth.js'

export async function authenticate(req, res, next) {
  const token = req.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  const identity = token && await resolveSession(token)
  if (!identity) {
    return res.status(401).json({ error: 'Please log in again.' })
  }
  req.auth = { ...identity, token }
  next()
}
