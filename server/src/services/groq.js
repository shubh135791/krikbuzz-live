const endpoint = 'https://api.groq.com/openai/v1/chat/completions'
export const groqRateLimited = Symbol('Groq rate limit')

export function createGroqCompletion({ apiKey, model, request, safeguard = false, reasoningEffort = 'low' }) {
  let retryAt = 0

  return async (messages, signal) => {
    signal.throwIfAborted()
    if (Date.now() < retryAt) return groqRateLimited
    const response = await request(endpoint, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        max_completion_tokens: 512,
        ...(!safeguard && { reasoning_effort: reasoningEffort, response_format: { type: 'json_object' } }),
        messages,
      }),
      signal,
    })
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status !== 429) throw new Error('Groq HTTP ' + response.status)
      const retrySeconds = Number(response.headers.get('Retry-After'))
      const delay = Number.isFinite(retrySeconds) && retrySeconds > 0 ? retrySeconds : 60
      retryAt = Math.max(retryAt, Date.now() + delay * 1000)
      return groqRateLimited
    }
    const { choices } = await response.json()
    const choice = choices?.[0]
    if (choice?.finish_reason !== 'stop') throw new Error('Incomplete Groq completion')
    return JSON.parse(choice.message.content)
  }
}
