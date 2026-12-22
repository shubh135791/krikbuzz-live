import { randomUUID } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { config } from '../config/env.js'

const issuer = 'krikbuzz-live'
const audience = 'krikbuzz-api'
const lifetime = 60 * 60

export function issueToken(userId) {
  const id = randomUUID()
  const exp = Math.floor(Date.now() / 1000) + lifetime
  const token = jwt.sign({ exp }, config.jwtSecret, {
    algorithm: 'HS256', issuer, audience, subject: userId, jwtid: id,
  })
  return { token, session: { _id: id, userId, expiresAt: new Date(exp * 1000) } }
}

export function verifyToken(token) {
  try {
    const claims = jwt.verify(token, config.jwtSecret, {
      algorithms: ['HS256'], issuer, audience,
    })
    if (typeof claims.jti !== 'string' || !Number.isInteger(claims.exp) ||
        typeof claims.sub !== 'string' || !/^[0-9a-f]{24}$/.test(claims.sub)) return null
    return claims
  } catch {
    return null
  }
}
