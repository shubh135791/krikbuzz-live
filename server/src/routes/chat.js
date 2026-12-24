import { Router } from 'express'
import { z } from 'zod'
import { authenticate } from '../middleware/authenticate.js'
import { authorize } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import { ChatMessage, maxChatLength, publicChatMessage } from '../models/ChatMessage.js'
import { Match } from '../models/Match.js'
import { reserveChatAttempt } from '../services/chatRateLimit.js'

const chatSchema = z.strictObject({
  text: z.string().trim().min(1, 'Enter a message.').max(maxChatLength, `Use at most ${maxChatLength} characters.`),
})

export function createChatRouter(moderateChat) {
  const router = Router()

  router.get('/:id/chat', async (req, res) => {
    const { before } = req.query
    if (before !== undefined && (typeof before !== 'string' || !/^[a-f0-9]{24}$/i.test(before))) {
      return res.status(400).json({ error: 'Invalid chat history cursor.' })
    }
    const matchId = req.params.id
    if (!await Match.exists({ _id: matchId })) return res.status(404).json({ error: 'Match not found.' })
    const filter = before ? { matchId, _id: { $lt: before } } : { matchId }
    const page = await ChatMessage.find(filter).sort({ _id: -1 }).limit(31).lean()
    const messages = page.slice(0, 30).reverse().map(publicChatMessage)
    res.json({ messages, nextBefore: page.length > 30 ? messages[0].id : null })
  })

  router.post('/:id/chat', authenticate, authorize('fan'), validate(chatSchema), async (req, res) => {
    const matchId = req.params.id
    if (!await Match.exists({ _id: matchId })) {
      return res.status(404).json({ error: 'Match not found.' })
    }

    const { id: senderId, name: senderName } = req.auth.user
    const retryAfter = await reserveChatAttempt(senderId)
    if (retryAfter > 0) {
      return res.status(429).set('Retry-After', String(retryAfter))
        .json({ error: 'Too many messages. Please wait before sending again.', code: 'CHAT_RATE_LIMITED' })
    }

    const { text } = req.body
    const decision = await moderateChat(text)
    if (decision === 'blocked') {
      return res.status(422)
        .json({ error: 'This message was blocked. Edit it and try again.', code: 'CHAT_MESSAGE_BLOCKED' })
    }
    if (decision !== 'approved') {
      return res.status(503).set('Retry-After', '5')
        .json({ error: 'Chat moderation is temporarily unavailable. Please try again.', code: 'CHAT_MODERATION_UNAVAILABLE' })
    }

    const message = await ChatMessage.create({ matchId, senderId, senderName, text })
    res.status(201).json({
      message: publicChatMessage(message),
    })
  })

  return router
}
