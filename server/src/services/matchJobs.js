import { createSimulator } from '../simulator/matchSimulator.js'
import { createCommentaryProvider } from './commentaryProvider.js'
import { startCommentaryWorker } from './commentaryWorker.js'
import { createInningsSummaryProvider, startInningsSummaryWorker } from './inningsSummaryWorker.js'
import { startWicketPushWorker } from './wicketPushWorker.js'

export function startMatchJobs(apiKey, vapid) {
  const simulator = createSimulator('demo')
  const commentary = startCommentaryWorker(apiKey ? createCommentaryProvider({ apiKey }) : undefined)
  const summaries = startInningsSummaryWorker(apiKey ? createInningsSummaryProvider({ apiKey }) : undefined)
  const wicketPush = startWicketPushWorker(vapid)
  simulator.start()
  return {
    async stop() {
      await Promise.all([simulator.stop(), commentary.stop(), summaries.stop(), wicketPush.stop()])
    },
  }
}
