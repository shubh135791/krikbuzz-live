import { createSimulator } from '../simulator/matchSimulator.js'
import { createCommentaryProvider } from './commentaryProvider.js'
import { startCommentaryWorker } from './commentaryWorker.js'
import { startGroqCommentary } from './groqCommentary.js'
import { createInningsSummaryProvider, startInningsSummaryWorker } from './inningsSummaryWorker.js'
import { startWicketPushWorker } from './wicketPushWorker.js'

export function startMatchJobs({ openAiApiKey, groqApiKey, vapid }) {
  const simulator = createSimulator('demo')
  const commentary = groqApiKey
    ? startGroqCommentary(groqApiKey)
    : startCommentaryWorker(openAiApiKey ? createCommentaryProvider({ apiKey: openAiApiKey }) : undefined)
  const summaries = startInningsSummaryWorker(createInningsSummaryProvider({ apiKey: openAiApiKey, groqApiKey }))
  const wicketPush = startWicketPushWorker(vapid)
  simulator.start()
  return {
    async stop() {
      await Promise.all([simulator.stop(), commentary.stop(), summaries.stop(), wicketPush.stop()])
    },
  }
}
