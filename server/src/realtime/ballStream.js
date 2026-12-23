import mongoose from 'mongoose'
import { Ball } from '../models/Ball.js'
import { prepareMatches } from '../services/matches.js'

// Capture a database position before clients read their replay boundary. Even
// if the driver's first watch request runs later, it includes intervening commits.
export async function openBallStream() {
  const db = mongoose.connection.db
  if (!db) throw new Error('Database unavailable')
  await prepareMatches()
  const { operationTime } = await db.command({ hello: 1 })
  return db.collection(Ball.collection.name).watch([
    { $match: { operationType: 'insert' } },
    { $unset: 'fullDocument._id' },
  ], { startAtOperationTime: operationTime, maxAwaitTimeMS: 250 })
}
