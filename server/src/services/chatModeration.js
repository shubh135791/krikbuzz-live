const endpoint = 'https://api.openai.com/v1/moderations'
const model = 'omni-moderation-latest'

export function createChatModerator({ apiKey, request = globalThis.fetch, timeoutMs = 3500, maxInFlight = 16 } = {}) {
  let inFlight = 0

  return async function moderateChat(text) {
    if (!apiKey || inFlight >= maxInFlight) return 'unavailable'

    const start = performance.now()
    let outcome = 'unavailable'
    let providerStatus
    inFlight++
    try {
      const response = await request(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, input: text }),
        signal: AbortSignal.timeout(timeoutMs),
      })
      providerStatus = response.status
      if (!response.ok) {
        await response.body?.cancel()
        return outcome
      }

      const { results } = await response.json()
      if (!Array.isArray(results) || results.length !== 1 || typeof results[0]?.flagged !== 'boolean') {
        return outcome
      }
      outcome = results[0].flagged ? 'blocked' : 'approved'
      return outcome
    } catch {
      // A timeout, network failure, or malformed response never approves a post.
      return outcome
    } finally {
      inFlight--
      const report = outcome === 'unavailable' ? console.warn : console.info
      report('Chat moderation', { model, outcome, providerStatus, latencyMs: Math.round(performance.now() - start) })
    }
  }
}
