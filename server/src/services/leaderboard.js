import mongoose from 'mongoose'
import { buckets } from '../../../shared/predictions.js'
import { Ball } from '../models/Ball.js'
import { Match } from '../models/Match.js'
import { Prediction } from '../models/Prediction.js'
import { User } from '../models/User.js'

function bucketForRuns(runs) {
  if (runs <= 5) return buckets[0]
  if (runs <= 10) return buckets[1]
  return buckets[2]
}

async function overTotals({ roundId, innings, over, seq }, session = null) {
  const [total] = await Ball.aggregate([
    { $match: { roundId, innings, over, seq: { $lte: seq } } },
    { $group: {
      _id: null,
      runs: { $sum: '$runs' },
      legalBalls: { $sum: { $cond: ['$legal', 1, 0] } },
      lastSeq: { $max: '$seq' },
    } },
  ]).session(session)
  return total
}

export function settlePredictions({ roundId, innings, over, seq, runs }, session = null) {
  const bucket = bucketForRuns(runs)
  const adjacent = buckets.filter((_, index) => Math.abs(index - buckets.indexOf(bucket)) === 1)
  return Prediction.updateMany(
    { roundId, innings, over, status: 'pending' },
    [{ $set: {
      status: 'settled',
      actualRuns: runs,
      actualBucket: bucket,
      settledAtSeq: seq,
      points: { $cond: [{ $eq: ['$bucket', bucket] }, 10, { $cond: [{ $in: ['$bucket', adjacent] }, 3, 0] }] },
    } }],
    { session, updatePipeline: true },
  )
}

export async function settleDeliveryOver(ball, inningsEnded, session) {
  const earlier = await overTotals({ ...ball, seq: ball.seq - 1 }, session)
  const runs = (earlier?.runs ?? 0) + ball.runs
  await settlePredictions({ ...ball, runs }, session)
  if (inningsEnded) {
    await Prediction.updateMany(
      { roundId: ball.roundId, innings: ball.innings, over: { $gt: ball.over }, status: 'pending' },
      { $set: { status: 'void' } },
      { session },
    )
  }
  return { runs, bucket: bucketForRuns(runs) }
}

// Recover predictions accepted before settlement was introduced. Each over is
// closed by committed deliveries or by the end of its innings or round.
export async function recoverPendingPredictions() {
  const pending = Prediction.aggregate([
    { $match: { status: 'pending' } },
    { $group: { _id: { matchId: '$matchId', roundId: '$roundId', innings: '$innings', over: '$over' } } },
  ]).cursor({ batchSize: 100 })
  for await (const { _id: target } of pending) {
    const match = await Match.findById(target.matchId).select('roundId seq score.innings.endReason').lean()
    if (!match) continue
    const ended = target.roundId !== match.roundId || Boolean(match.score.innings[target.innings - 1]?.endReason)
    const total = await overTotals({ ...target, seq: match.seq })
    if (total && (total.legalBalls === 6 || ended)) {
      await settlePredictions({ ...target, seq: total.lastSeq, runs: total.runs })
    } else if (!total && ended) {
      await Prediction.updateMany({ ...target, status: 'pending' }, { $set: { status: 'void' } })
    }
  }
}

export async function getLeaderboard(matchId, userId) {
  const match = await Match.findById(matchId).select('roundId seq').lean()
  if (!match) return null
  const [result] = await Prediction.aggregate([
    { $match: { roundId: match.roundId, status: 'settled', settledAtSeq: { $lte: match.seq } } },
    { $group: { _id: '$userId', points: { $sum: '$points' } } },
    { $lookup: {
      from: User.collection.name, localField: '_id', foreignField: '_id',
      pipeline: [{ $project: { _id: 0, name: 1 } }], as: 'fan',
    } },
    { $unwind: '$fan' },
    { $setWindowFields: { sortBy: { points: -1 }, output: { rank: { $rank: {} } } } },
    { $sort: { rank: 1, _id: 1 } },
    { $project: { _id: 0, userId: '$_id', name: '$fan.name', rank: 1, points: 1 } },
    { $facet: {
      leaders: [{ $limit: 10 }],
      viewer: userId ? [{ $match: { userId: new mongoose.Types.ObjectId(userId) } }] : [{ $match: { userId: null } }],
    } },
  ])
  return { roundId: match.roundId, leaders: result.leaders, viewer: result.viewer[0] ?? null }
}
