import mongoose from 'mongoose'
import { z } from 'zod'
import { buckets, nextPredictionOver } from '../../../shared/predictions.js'
import { Match } from '../models/Match.js'
import { Prediction } from '../models/Prediction.js'

export const pickSchema = z.strictObject({
  roundId: z.string().min(1).max(128).optional(),
  innings: z.int().min(1).max(2),
  over: z.int().min(1).max(20),
  bucket: z.enum(buckets),
})

const publicFields = 'roundId innings over bucket status points acceptedAtSeq actualRuns settledAtSeq -_id'

export async function myPredictions(req, res) {
  const match = await Match.findById(req.params.id).select('roundId').lean()
  if (!match) return res.status(404).json({ error: 'Match not found.' })
  const predictions = await Prediction.find({ roundId: match.roundId, userId: req.auth.user.id })
    .select(publicFields).sort({ innings: 1, over: 1 }).lean()
  res.json({ roundId: match.roundId, predictions })
}

export async function predict(req, res) {
  const matchId = req.params.id
  const userId = req.auth.user.id
  const { innings, over, bucket } = req.body
  let roundId = req.body.roundId
  try {
    const result = await mongoose.connection.transaction(async session => {
      const match = await Match.findById(matchId).select('roundId seq score').session(session).lean()
      if (!match) return { code: 404, error: 'Match not found.' }
      // Pin the round even when callers use the original three-field contract.
      roundId ??= match.roundId
      const next = nextPredictionOver(match.score)
      if (roundId !== match.roundId || next?.innings !== innings || next?.over !== over) {
        return { code: 409, error: 'Predictions are closed for that over.' }
      }
      // The delivery transaction writes this same document. A concurrent ball
      // causes a write conflict and MongoDB retries with a fresh score snapshot.
      const guard = await Match.updateOne({ _id: matchId, roundId, seq: match.seq },
        { $inc: { predictionRevision: 1 } }, { session })
      if (!guard.modifiedCount) return { code: 409, error: 'Match advanced. Please try again.' }
      const pick = new Prediction({ matchId, roundId, userId, innings, over, bucket, acceptedAtSeq: match.seq })
      await pick.save({ session })
      return {
        code: 201,
        prediction: { roundId, innings, over, bucket, acceptedAtSeq: match.seq, points: pick.points, status: pick.status },
      }
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } })
    const { code, ...body } = result
    res.status(code).json(body)
  } catch (error) {
    if (error.code !== 11000) throw error
    res.status(409).json({ error: 'You already picked a bucket for this over.' })
  }
}
