import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { Ball } from '../models/Ball.js'
import { Round } from '../models/Match.js'
import { commentaryOptions } from './commentaryProvider.js'

const maxFailures = 4
const leaseMs = 20_000

// An expired lease makes an interrupted job available to the next worker.
export async function processCommentaryJob({ generate, signal, retryBaseMs = 5000 }) {
  const lease = randomUUID()
  const now = Date.now()
  const job = await Ball.collection.findOneAndUpdate({ commentaryDueAt: { $lte: new Date(now) } }, {
    $set: { commentaryLease: lease, commentaryDueAt: new Date(now + leaseMs) },
  }, { sort: { commentaryDueAt: 1 }, returnDocument: 'after' })
  if (!job) return false
  const claimed = { _id: job._id, commentaryLease: lease }

  let line
  try {
    const round = await Round.findById(job.roundId).select('teams').lean()
    if (!round) throw new Error('Commentary roster not found')
    const options = commentaryOptions(job, round)
    line = (await generate(options, signal))?.trim()
    // Only complete server-verified lines may reach the public feed.
    if (!options.includes(line)) throw new Error('Invalid commentary')
  } catch {
    if (signal.aborted) {
      await Ball.collection.updateOne(claimed, {
        $set: { commentaryDueAt: new Date() }, $unset: { commentaryLease: '' },
      })
      return true
    }
    const failures = (job.commentaryFailures ?? 0) + 1
    if (failures < maxFailures) {
      const due = new Date(Date.now() + retryBaseMs * 2 ** (failures - 1))
      await Ball.collection.updateOne(claimed, {
        $set: { commentaryFailures: failures, commentaryDueAt: due }, $unset: { commentaryLease: '' },
      })
    } else {
      await Ball.collection.updateOne(claimed, {
        $set: { commentaryFailures: failures, commentaryFailedAt: new Date() },
        $unset: { commentaryDueAt: '', commentaryLease: '' },
      })
    }
    return true
  }

  await Ball.collection.updateOne(claimed, {
    $set: { commentary: line }, $unset: { commentaryDueAt: '', commentaryLease: '', commentaryFailures: '' },
  })
  return true
}

export function startCommentaryWorker(generate, { concurrency = 3 } = {}) {
  if (!generate) {
    console.info('AI commentary disabled. Set OPENAI_API_KEY to process queued deliveries.')
    return { stop: async () => {} }
  }
  const controller = new AbortController()
  const { signal } = controller
  async function run() {
    while (!signal.aborted) {
      try {
        if (await processCommentaryJob({ generate, signal })) continue
      } catch (error) {
        console.warn('Commentary worker database operation failed', error.name)
      }
      await wait(500, undefined, { signal, ref: false }).catch(() => {})
    }
  }

  const stats = setInterval(async () => {
    try {
      const queued = { commentaryDueAt: { $exists: true } }
      const [pending, nextJob, failed] = await Promise.all([
        Ball.countDocuments(queued),
        Ball.findOne(queued).sort({ commentaryDueAt: 1 }).select('recordedAt').lean(),
        Ball.countDocuments({ commentaryFailedAt: { $exists: true } }),
      ])
      console.info('Commentary backlog', {
        pending, failed, nextJobAgeSeconds: nextJob ? Math.round((Date.now() - nextJob.recordedAt) / 1000) : 0,
      })
    } catch (error) {
      console.warn('Commentary backlog metrics unavailable', error.name)
    }
  }, 60_000)
  stats.unref()
  const workers = Array.from({ length: concurrency }, run)
  return { async stop() {
    clearInterval(stats)
    controller.abort()
    await Promise.all(workers)
  } }
}
