import mongoose from 'mongoose'

const { Schema } = mongoose
const options = { autoCreate: false, autoIndex: false, versionKey: false, strict: 'throw' }
const subscriptionSchema = new Schema({
  matchId: { type: String, required: true },
  endpoint: { type: String, required: true },
  keys: { p256dh: String, auth: String },
  subscribedAt: { type: Date, required: true },
}, options)
subscriptionSchema.index({ matchId: 1, endpoint: 1 }, { unique: true })
subscriptionSchema.index({ matchId: 1, subscribedAt: 1 })
subscriptionSchema.index({ endpoint: 1 })

const wicketSchema = new Schema({
  matchId: { type: String, required: true },
  seq: { type: Number, required: true },
  createdAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  dueAt: Date,
  lease: String,
  body: { type: String, required: true },
}, options)
wicketSchema.index({ matchId: 1, seq: 1 }, { unique: true })
wicketSchema.index({ dueAt: 1 }, { sparse: true })
wicketSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

const deliverySchema = new Schema({
  _id: String,
  expiresAt: { type: Date, required: true },
}, options)
deliverySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

export const PushSubscription = mongoose.model('PushSubscription', subscriptionSchema)
export const WicketPush = mongoose.model('WicketPush', wicketSchema)
export const PushDelivery = mongoose.model('PushDelivery', deliverySchema)

export function prepareWicketPush() {
  return Promise.all([PushSubscription.createIndexes(), WicketPush.createIndexes(), PushDelivery.createIndexes()])
}
