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
  overResult: new Schema({ runs: Number, bucket: String }, { _id: false }),
  recordedAt: { type: Date, required: true, default: Date.now },
  commentary: String,
  commentaryDueAt: { type: Date, select: false },
  commentaryLease: { type: String, select: false },
  commentaryFailures: { type: Number, select: false },
  commentaryFailedAt: { type: Date, select: false },
}, { autoCreate: false, autoIndex: false, versionKey: false, strict: 'throw' })

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true })
ballSchema.index({ roundId: 1, seq: 1 })

ballSchema.index({ roundId: 1, innings: 1, over: 1, seq: 1 })
ballSchema.index({ commentaryDueAt: 1 }, { sparse: true })

export const Ball = mongoose.model('Ball', ballSchema)

export function publicBall({ _id, commentaryDueAt, commentaryLease, commentaryFailures, commentaryFailedAt, ...ball }) {
  return ball
}
