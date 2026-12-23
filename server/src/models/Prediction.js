import mongoose from 'mongoose'
import { buckets } from '../../../shared/predictions.js'

const { Schema } = mongoose
const schema = new Schema({
  matchId: { type: String, required: true },
  roundId: { type: String, required: true, ref: 'Round' },
  userId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
  innings: { type: Number, required: true, enum: [1, 2] },
  over: { type: Number, required: true, min: 1, max: 20 },
  bucket: { type: String, required: true, enum: buckets },
  acceptedAtSeq: { type: Number, required: true, min: 0 },
  actualRuns: Number,
  actualBucket: { type: String, enum: buckets },
  settledAtSeq: Number,
  points: { type: Number, default: 0 },
  status: { type: String, enum: ['pending', 'settled', 'void'], default: 'pending' },
}, { autoIndex: false, autoCreate: false, versionKey: false, strict: 'throw' })

schema.index({ roundId: 1, userId: 1, innings: 1, over: 1 }, { unique: true })
schema.index({ roundId: 1, status: 1, innings: 1, over: 1 })
export const Prediction = mongoose.model('Prediction', schema)
