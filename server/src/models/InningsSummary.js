import mongoose from 'mongoose'

const { Schema } = mongoose
const factSchema = new Schema({ id: String, text: String }, { _id: false })
const summarySchema = new Schema({
  matchId: { type: String, required: true },
  roundId: { type: String, required: true },
  innings: { type: Number, enum: [1, 2], required: true },
  seq: { type: Number, required: true },
  snapshot: {
    team: String,
    runs: Number,
    wickets: Number,
    overs: String,
    endReason: String,
    facts: [factSchema],
  },
  recap: {
    text: String,
    highlights: { type: [String], default: undefined },
    source: { type: String, enum: ['ai', 'scorecard'] },
  },
  dueAt: Date,
  lease: String,
  failures: Number,
}, { autoCreate: false, autoIndex: false, versionKey: false, strict: 'throw' })

summarySchema.index({ matchId: 1, roundId: 1, innings: 1 }, { unique: true })
summarySchema.index({ dueAt: 1 }, { sparse: true })

export const InningsSummary = mongoose.model('InningsSummary', summarySchema)

export function publicInningsSummary({ roundId, innings, seq, snapshot, recap }) {
  const { team, runs, wickets, overs } = snapshot
  return { roundId, innings, seq, team, runs, wickets, overs, ...(recap?.text ? { recap } : {}) }
}
