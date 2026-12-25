import mongoose from 'mongoose'
import { ChatMessage, publicChatMessage } from '../models/ChatMessage.js'
import { Ball, publicBall } from '../models/Ball.js'
import { InningsSummary } from '../models/InningsSummary.js'
import { prepareMatches } from '../services/matches.js'

// Capture a database position before clients read their replay boundary. Even
// if the driver's first watch request runs later, it includes intervening commits.
export async function openMatchStream() {
  const db = mongoose.connection.db
  if (!db) throw new Error('Database unavailable')
  await prepareMatches()
  const { operationTime } = await db.command({ hello: 1 })
  return db.watch([
    { $match: { $or: [
      { operationType: 'insert', 'ns.coll': { $in: [Ball.collection.name, ChatMessage.collection.name] } },
      { operationType: 'update', 'ns.coll': Ball.collection.name, 'updateDescription.updatedFields.commentary': { $exists: true } },
      { operationType: 'update', 'ns.coll': InningsSummary.collection.name, 'updateDescription.updatedFields.recap': { $exists: true } },
    ] } },
  ], { startAtOperationTime: operationTime, maxAwaitTimeMS: 250, fullDocument: 'updateLookup' })
}

export function committedEvent({ ns, operationType, fullDocument }) {
  if (!fullDocument) return null
  const { matchId, roundId, seq } = fullDocument
  const position = [matchId, roundId, seq].join(':')
  if (ns.coll === ChatMessage.collection.name) {
    const message = publicChatMessage(fullDocument)
    return { id: 'chat:' + message.id, matchId, payload: { type: 'chat', message } }
  }
  if (ns.coll === InningsSummary.collection.name) {
    const { innings } = fullDocument
    return { id: 'summary:' + position, matchId, payload: { type: 'innings-summary', matchId, roundId, seq, innings } }
  }
  if (operationType === 'update') {
    const { commentary } = fullDocument
    return { id: 'commentary:' + position, matchId, payload: { type: 'commentary', matchId, roundId, seq, commentary } }
  }
  return { id: 'ball:' + position, matchId, payload: { type: 'ball', ...publicBall(fullDocument) } }
}

export async function subscribeToDatabaseEvents(emit, interrupt) {
  const stream = await openMatchStream()
  async function consume() {
    try {
      for await (const change of stream) {
        const event = committedEvent(change)
        if (event) emit(event)
      }
    } catch {
      // The next subscription opens a fresh stream and replays committed balls.
    } finally {
      interrupt()
      await stream.close().catch(() => {})
    }
  }
  void consume()
  return { close: () => stream.close() }
}
