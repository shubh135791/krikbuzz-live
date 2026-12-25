import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { Match } from '../models/Match.js'
import { PushSubscription } from '../models/WicketPush.js'
import { validate } from '../middleware/validate.js'

const providers = new Set(['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'])
const endpoint = z.string().max(2048).refine(value => {
  const url = URL.parse(value)
  if (!url || url.href !== value || url.protocol !== 'https:' || url.port ||
      url.username || url.password || url.hash || url.pathname === '/') return false
  return providers.has(url.hostname) || url.hostname.endsWith('.push.apple.com') ||
    /^[a-z0-9-]+\.notify\.windows\.com$/.test(url.hostname)
}, 'Unsupported browser push endpoint.')

const base64url = bytes => z.string().regex(/^[\w-]+$/).refine(value => {
  const decoded = Buffer.from(value, 'base64url')
  return decoded.length === bytes && decoded.toString('base64url') === value
})

const subscription = z.object({
  endpoint,
  keys: z.object({
    p256dh: base64url(65).refine(value => Buffer.from(value, 'base64url')[0] === 4),
    auth: base64url(16),
  }),
})

function subscriptionFilter(req) {
  const { endpoint, keys } = req.body
  return { matchId: req.params.id, endpoint, 'keys.auth': keys.auth, 'keys.p256dh': keys.p256dh }
}

export function createWicketPushRouter(vapid) {
  const router = Router()
  const limitChanges = rateLimit({ limit: 30, windowMs: 60_000, standardHeaders: 'draft-8',
    legacyHeaders: false, message: { error: 'Too many notification changes. Try again shortly.' } })
  const path = '/:id/wicket-push'

  router.get(path, (_req, res) => res.json({ publicKey: vapid?.publicKey ?? null }))

  router.post(path + '/status', validate(subscription), async (req, res) => {
    const enabled = await PushSubscription.exists(subscriptionFilter(req))
    res.json({ enabled: Boolean(enabled) })
  })

  router.put(path, limitChanges, validate(subscription), async (req, res) => {
    if (!vapid) return res.status(503).json({ error: 'Wicket alerts are unavailable.' })
    const matchId = req.params.id
    if (!await Match.exists({ _id: matchId })) return res.status(404).json({ error: 'Match not found.' })
    // Server time prevents a new subscriber from getting a queued historical wicket.
    const filter = subscriptionFilter(req)
    const update = [{ $set: { subscribedAt: { $ifNull: ['$subscribedAt', '$$NOW'] } } }]
    try {
      await PushSubscription.collection.updateOne(filter, update, { upsert: true })
    } catch (error) {
      if (error.code !== 11000) throw error
      if (!await PushSubscription.exists(filter)) {
        return res.status(409).json({ error: 'This browser subscription is already registered with different keys.' })
      }
    }
    res.json({ enabled: true })
  })

  router.delete(path, validate(subscription), async (req, res) => {
    await PushSubscription.deleteOne(subscriptionFilter(req))
    res.status(204).end()
  })
  return router
}
