import { randomUUID } from 'node:crypto'
import mongoose from 'mongoose'
import { demoMatchOptions } from '../data/demo-match.js'
import { Match, Round } from '../models/Match.js'
import { Prediction } from '../models/Prediction.js'
import { Ball, publicBall } from '../models/Ball.js'
import { ChatMessage } from '../models/ChatMessage.js'
import { ChatRateLimit } from '../models/ChatRateLimit.js'
import { prepareWicketPush } from '../models/WicketPush.js'
import { config } from '../config/env.js'
import { InningsSummary } from '../models/InningsSummary.js'
import { queueInningsSummary } from './inningsSummaries.js'
import { queueWicketPush } from './wicketPushWorker.js'
import { recoverPendingPredictions, settleDeliveryOver } from './leaderboard.js'
import { applyDelivery, createMatch, replayMatch, scoringInput } from '../../../shared/scoring.js'

const transactionOptions = {
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' },
}

function publicMatch({ _id, seq, roundId, score }) {
  return { id: _id, seq, roundId, score }
}

async function insertRound(session, matchId, roundId, firstSeq, score) {
  const { teams, maxOvers } = score
  await new Round({ _id: roundId, matchId, firstSeq, teams, maxOvers }).save({ session })
}

export async function seedMatch(matchId = 'demo', options = demoMatchOptions) {
  // Competing startups may both observe an empty collection. Only one insert can win.
  try {
    return await mongoose.connection.transaction(async session => {
      const existing = await Match.findById(matchId).session(session).lean()
      if (existing) return publicMatch(existing)

      const score = createMatch(options)
      const roundId = randomUUID()
      await new Match({ _id: matchId, seq: 0, roundId, score }).save({ session })
      await insertRound(session, matchId, roundId, 1, score)
      return { id: matchId, seq: 0, roundId, score }
    }, transactionOptions)
  } catch (error) {
    if (error.code !== 11000) throw error
    const existing = await Match.findById(matchId).lean()
    if (!existing) throw error
    return publicMatch(existing)
  }
}

async function initialize() {
  await Match.createCollection()
  await Round.createIndexes()
  await Ball.createIndexes()
  await Prediction.createIndexes()
  await ChatMessage.createIndexes()
  await ChatRateLimit.createIndexes()
  await InningsSummary.createIndexes()
  await prepareWicketPush()
  await seedMatch()
  await recoverPendingPredictions()
}

// Share startup work between the server and requests arriving during initialization.
const initialization = new WeakMap()
export function prepareMatches() {
  const db = mongoose.connection.db
  if (!initialization.has(db)) {
    const pending = initialize().catch(error => {
      initialization.delete(db)
      throw error
    })
    initialization.set(db, pending)
  }
  return initialization.get(db)
}

export async function listMatches() {
  const matches = await Match.find().sort({ _id: 1 }).lean()
  return matches.map(publicMatch)
}

export async function latestSequence(matchId) {
  const match = await Match.findById(matchId).select('seq').lean()
  return match?.seq ?? null
}

export function ballsThrough(matchId, since, through, limit = 0) {
  return Ball.find({ matchId, seq: { $gt: since, $lte: through } })
    .sort({ seq: 1 }).limit(limit).select('-_id').lean()
}

export async function ballsSince(matchId, since, { through, roundId } = {}) {
  const latest = await latestSequence(matchId)
  if (latest === null) return null
  const upperBound = Math.min(through ?? latest, latest)
  if (!roundId) return ballsThrough(matchId, since, upperBound)
  return Ball.find({ matchId, roundId, seq: { $gt: since, $lte: upperBound } })
    .sort({ seq: 1 }).select('-_id').lean()
}

function ballRecord(matchId, roundId, seq, before, after, delivery) {
  // The last ball of innings one belongs to that innings even after the chase opens.
  const innings = before.innings.length
  const start = before.innings[innings - 1]
  const finish = after.innings[innings - 1]
  const { bowlerId, batRuns = 0, boundary, dismissal, wide = 0, noBall = 0, bye = 0, legBye = 0 } = delivery
  return {
    matchId, roundId, seq, innings, over: Math.floor(start.legalBalls / 6) + 1,
    strikerId: start.strikerId, nonStrikerId: start.nonStrikerId,
    bowlerId, batRuns, boundary, dismissal, extras: { wide, noBall, bye, legBye },
    legal: finish.legalBalls > start.legalBalls,
    runs: finish.runs - start.runs,
  }
}

export class StaleSequenceError extends Error {
  constructor() {
    super('The match has advanced. Reload the score before generating another delivery.')
  }
}

// Sample server time in the same read that provides the scoring input. The
// transaction will persist this timestamp only if this delivery wins the race.
const deliveryProjection = { seq: 1, roundId: 1, score: 1, startedAt: '$$NOW' }

// The caller supplies the seq it used to generate this delivery. A transaction
// retry must never apply that same delivery to a different striker or round.
export async function recordBall(matchId, expectedSeq, delivery) {
  if (!Number.isSafeInteger(expectedSeq) || expectedSeq < 0 || expectedSeq === Number.MAX_SAFE_INTEGER) {
    throw new RangeError('Invalid match sequence.')
  }
  const match = await Match.findById(matchId, deliveryProjection).lean()
  if (!match) throw new Error('Match not found.')
  if (match.seq !== expectedSeq) throw new StaleSequenceError()
  return commitDelivery(match, delivery)
}

// Use the database clock for automatic ticks so hosts with skewed clocks agree.
export async function recordGeneratedBall(matchId, generate, minIntervalMs) {
  const filter = { _id: matchId }
  if (minIntervalMs > 0) {
    filter.$expr = {
      $lte: [
        { $ifNull: ['$lastDeliveryAt', new Date(0)] },
        { $subtract: ['$$NOW', minIntervalMs] },
      ],
    }
  }
  const match = await Match.findOne(filter, deliveryProjection).lean()
  if (!match) return null
  return commitDelivery(match, generate(match.score))
}

async function commitDelivery(match, delivery) {
  const { _id: matchId, seq: expectedSeq } = match
  const seq = expectedSeq + 1
  if (!Number.isSafeInteger(seq)) throw new RangeError('Invalid match sequence.')
  let { roundId, score: before } = match
  if (before.result) {
    roundId = randomUUID()
    before = createMatch({ teams: before.teams, maxOvers: before.maxOvers })
  }
  const score = applyDelivery(before, delivery)

  // Every retry checks the exact position used for scoring. A competing write
  // invalidates the snapshot and the generated outcome together.
  return mongoose.connection.transaction(async session => {
    const result = await Match.updateOne(
      { _id: matchId, seq: expectedSeq },
      { $set: { seq, roundId, score, lastDeliveryAt: match.startedAt } },
      { session, runValidators: true },
    )
    if (result.matchedCount !== 1) throw new StaleSequenceError()

    if (match.roundId !== roundId) await insertRound(session, matchId, roundId, seq, before)
    const data = ballRecord(matchId, roundId, seq, before, score, delivery)
    const innings = score.innings[data.innings - 1]
    const inningsEnded = Boolean(innings.endReason)
    const overEnded = inningsEnded || (data.legal && innings.legalBalls % 6 === 0)
    if (overEnded) data.overResult = await settleDeliveryOver(data, inningsEnded, session)
    // The committed ball doubles as its durable commentary job.
    const ball = new Ball({ ...data, commentaryDueAt: match.startedAt })
    await ball.save({ session })
    if (config.vapid && data.dismissal) {
      await queueWicketPush(data, innings, score.teams, session, match.startedAt)
    }
    if (inningsEnded) await queueInningsSummary(data, innings, score.teams, session, match.startedAt)
    return { ball: publicBall(ball.toObject()), match: { id: matchId, seq, roundId, score } }
  }, transactionOptions)
}

export async function replayRound(matchId, roundId) {
  const round = await Round.findOne({ matchId, _id: roundId }).lean()
  if (!round) throw new Error('Round not found.')
  const match = await Match.findById(matchId).select('seq roundId').lean()
  let lastSeq = match.seq
  if (match.roundId !== roundId) {
    const nextRound = await Round.findOne({ matchId, firstSeq: { $gt: round.firstSeq } })
      .sort({ firstSeq: 1 }).lean()
    lastSeq = nextRound.firstSeq - 1
  }
  const balls = await Ball.find({ matchId, roundId, seq: { $lte: lastSeq } }).sort({ seq: 1 }).lean()
  if (balls.length !== lastSeq - round.firstSeq + 1 ||
      balls.some((ball, index) => ball.seq !== round.firstSeq + index)) {
    throw new Error('Incomplete round history.')
  }
  const options = { teams: round.teams, maxOvers: round.maxOvers }
  const score = replayMatch(options, balls.map(scoringInput))
  return { id: matchId, roundId, seq: lastSeq, score }
}
