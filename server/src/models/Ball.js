import mongoose from 'mongoose'

const { Schema } = mongoose
const ballSchema = new Schema({
  matchId: { type: String, required: true, ref: 'Match' },
  roundId: { type: String, required: true, ref: 'Round' },
  seq: { type: Number, min: 1, required: true },
  innings: { type: Number, enum: [1, 2], required: true },
  over: { type: Number, min: 1, required: true },
  strikerId: { type: String, required: true },
  nonStrikerId: { type: String, required: true },
  bowlerId: { type: String, required: true, trim: true },
  batRuns: { type: Number, required: true },
  boundary: { type: Number, enum: [4, 6] },
  extras: { wide: Number, noBall: Number, bye: Number, legBye: Number },
  dismissal: new Schema({ kind: String, batterId: { type: String, trim: true }, end: String }, { _id: false, versionKey: false }),
  legal: { type: Boolean, required: true },
  runs: { type: Number, required: true },
  recordedAt: { type: Date, required: true, default: Date.now },
}, { autoCreate: false, autoIndex: false, versionKey: false, strict: 'throw' })

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true })
ballSchema.index({ roundId: 1, seq: 1 })

export const Ball = mongoose.model('Ball', ballSchema)
