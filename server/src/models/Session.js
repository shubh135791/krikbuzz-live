import mongoose from 'mongoose'

// Each login has a separate, revocable session. Store only the JWT ID, never the token.
const sessionSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
}, { autoCreate: false, autoIndex: false, versionKey: false })

export const Session = mongoose.model('Session', sessionSchema)
