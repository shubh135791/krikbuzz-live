import mongoose from 'mongoose'

const { Schema } = mongoose
const embedded = { _id: false, id: false, versionKey: false, strict: 'throw' }
const collection = { autoCreate: false, autoIndex: false, versionKey: false, strict: 'throw' }

// Each round keeps its original lineups so a later roster change cannot alter replay.
const playerSchema = new Schema({ id: String, name: String }, embedded)
const teamSchema = new Schema({ id: String, name: String, players: [playerSchema] }, embedded)
const roundSchema = new Schema({
  _id: String,
  matchId: { type: String, required: true },
  firstSeq: { type: Number, required: true, min: 1 },
  teams: [teamSchema],
  maxOvers: { type: Number, required: true },
}, collection)
roundSchema.index({ matchId: 1, firstSeq: 1 }, { unique: true })

const batterSchema = new Schema({
  playerId: String, runs: Number, balls: Number, fours: Number, sixes: Number,
  strikeRate: Number,
  dismissal: new Schema({ kind: String, bowlerId: String }, embedded),
}, embedded)

const bowlerSchema = new Schema({
  playerId: String, runs: Number, wickets: Number, legalBalls: Number,
  overs: String, economy: Number,
}, embedded)

const inningsSchema = new Schema({
  battingTeamId: String, bowlingTeamId: String,
  runs: Number, wickets: Number, legalBalls: Number, overs: String,
  extras: { total: Number, wide: Number, noBall: Number, bye: Number, legBye: Number },
  strikerId: String, nonStrikerId: String,
  batting: [batterSchema], bowling: [bowlerSchema],
  currentBowlerId: String, previousOverBowlerId: String, freeHit: Boolean,
  runRate: Number, target: Number, ballsRemaining: Number, runsNeeded: Number,
  requiredRate: Number, endReason: String,
}, embedded)

const scoreSchema = new Schema({
  teams: [teamSchema],
  maxOvers: Number,
  innings: [inningsSchema],
  result: new Schema({
    type: { type: String, enum: ['win', 'tie'] },
    winnerTeamId: String, margin: Number, unit: String,
  }, embedded),
}, embedded)

// A single document read gives the exact score through seq, even during a write.
const matchSchema = new Schema({
  _id: String,
  seq: { type: Number, required: true, min: 0 },
  lastDeliveryAt: Date,
  predictionRevision: Number,
  roundId: { type: String, required: true, ref: 'Round' },
  score: { type: scoreSchema, required: true },
}, collection)

export const Match = mongoose.model('Match', matchSchema)
export const Round = mongoose.model('Round', roundSchema)
