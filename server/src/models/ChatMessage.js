import mongoose from 'mongoose'

export const maxChatLength = 280

const schema = new mongoose.Schema({
  matchId: { type: String, required: true, ref: 'Match' },
  senderId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'User' },
  senderName: { type: String, required: true },
  text: { type: String, required: true, trim: true, maxlength: maxChatLength },
  createdAt: { type: Date, required: true, default: Date.now },
}, { autoCreate: false, autoIndex: false, versionKey: false, strict: 'throw' })

schema.index({ matchId: 1, _id: -1 })

export const ChatMessage = mongoose.model('ChatMessage', schema)

export function publicChatMessage({ _id, matchId, senderId, senderName, text, createdAt }) {
  return { id: String(_id), matchId, senderId: String(senderId), senderName, text, createdAt }
}
