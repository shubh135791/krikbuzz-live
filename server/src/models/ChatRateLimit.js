import mongoose from 'mongoose'

const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  attempts: { type: [Date], required: true },
  retryAfterSeconds: { type: Number, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
}, { autoCreate: false, autoIndex: false, versionKey: false, strict: 'throw' })

export const ChatRateLimit = mongoose.model('ChatRateLimit', schema)
