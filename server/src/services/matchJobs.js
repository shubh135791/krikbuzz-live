import { createSimulator } from '../simulator/matchSimulator.js'
import { createCommentaryProvider } from './commentaryProvider.js'
import { startCommentaryWorker } from './commentaryWorker.js'
import { createInningsSummaryProvider, startInningsSummaryWorker } from './inningsSummaryWorker.js'
import { startWicketPushWorker } from './wicketPushWorker.js'

export function startMatchJobs({ openAiApiKey, groqApiKey, vapid }) {
  const simulator = createSimulator('demo')
  const generateCommentary = openAiApiKey && !groqApiKey ? createCommentaryProvider({ apiKey: openAiApiKey }) : undefined
  const commentary = startCommentaryWorker(generateCommentary)
  const summaries = startInningsSummaryWorker(createInningsSummaryProvider({ apiKey: openAiApiKey, groqApiKey }))
  const wicketPush = startWicketPushWorker(vapid)
  simulator.start()
  return {
    async stop() {
      await Promise.all([simulator.stop(), commentary.stop(), summaries.stop(), wicketPush.stop()])
    },
  }
}
