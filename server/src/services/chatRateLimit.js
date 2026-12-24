import { ChatRateLimit } from '../models/ChatRateLimit.js'

const maxAttempts = 5
const windowMs = 10_000
const hasSlot = { $lt: [{ $size: '$attempts' }, maxAttempts] }
const nextFreeAt = { $add: [{ $min: '$attempts' }, windowMs] }

const updateWindow = [
  {
    $set: {
      attempts: {
        $filter: {
          input: { $ifNull: ['$attempts', []] },
          as: 'attempt',
          cond: { $gt: ['$$attempt', { $subtract: ['$$NOW', windowMs] }] },
        },
      },
    },
  },
  {
    $set: {
      attempts: {
        $cond: [
          hasSlot,
          { $concatArrays: ['$attempts', ['$$NOW']] },
          '$attempts',
        ],
      },
      retryAfterSeconds: {
        $cond: [
          hasSlot,
          0,
          { $ceil: { $divide: [{ $subtract: [nextFreeAt, '$$NOW'] }, 1000] } },
        ],
      },
    },
  },
  { $set: { expiresAt: { $add: [{ $max: '$attempts' }, windowMs] } } },
]

export async function reserveChatAttempt(userId) {
  // One atomic update compares, then reserves, across tabs and server processes.
  const filter = { _id: userId }
  const options = { upsert: true, returnDocument: 'after', projection: { retryAfterSeconds: 1 } }
  const result = await ChatRateLimit.collection.findOneAndUpdate(filter, updateWindow, options)
    .catch(error => {
      // Two first requests can race to insert the same user's window.
      if (error.code !== 11000) throw error
      return ChatRateLimit.collection.findOneAndUpdate(filter, updateWindow, options)
    })
  return result.retryAfterSeconds
}
