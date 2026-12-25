import { describe, expect, it, vi } from 'vitest'
import { classifyQuestion, createAskClassifier } from '../server/src/services/askIntent.js'
import { createChatModerator } from '../server/src/services/chatModeration.js'
import { groqRateLimited } from '../server/src/services/groq.js'
import { createInningsSummaryProvider } from '../server/src/services/inningsSummaryWorker.js'

function completion(value, finishReason = 'stop') {
  return Response.json({ choices: [{ finish_reason: finishReason, message: { content: JSON.stringify(value) } }] })
}

describe('Groq-backed AI', () => {
  it('keeps common questions local and validates Groq intent and subject', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(completion({ intent: 'topScorer', subject: null }))
      .mockResolvedValueOnce(completion({ intent: 'runs', subject: 'Invented player' }))
    const classify = createAskClassifier({ groqApiKey: 'groq-test', request })
    expect(await classifyQuestion('Who is the top scorer?', classify)).toEqual({ intent: 'topScorer', subject: null })
    expect(request).not.toHaveBeenCalled()
    expect(await classifyQuestion('Which batter leads the match?', classify)).toEqual({ intent: 'topScorer', subject: null })
    expect(await classifyQuestion('How is the batting going?', classify)).toEqual({ intent: 'unsupported', subject: null })
    const [url, init] = request.mock.calls[0]
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions')
    expect(init.headers.Authorization).toBe('Bearer groq-test')
    expect(JSON.parse(init.body).model).toBe('openai/gpt-oss-20b')
  })

  it('fails closed on malformed, truncated and rate-limited moderation output', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(completion({ violation: 0 }))
      .mockResolvedValueOnce(completion({ violation: 1 }))
      .mockResolvedValueOnce(completion({ violation: '0' }))
      .mockResolvedValueOnce(completion({ violation: 0 }, 'length'))
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '30' } }))
    const moderate = createChatModerator({ groqApiKey: 'groq-test', request })
    expect(await moderate('Great shot!')).toBe('approved')
    expect(await moderate('Flagged chat fixture')).toBe('blocked')
    expect(await moderate('Malformed response fixture')).toBe('unavailable')
    expect(await moderate('Truncated response fixture')).toBe('unavailable')
    expect(await moderate('Rate-limit fixture')).toBe('unavailable')
    expect(await moderate('While rate-limited')).toBe('unavailable')
    expect(request).toHaveBeenCalledTimes(5)
    const { body } = request.mock.calls[0][1]
    expect(JSON.parse(body)).toMatchObject({
      model: 'openai/gpt-oss-safeguard-20b',
      messages: [{ role: 'system' }, { role: 'user', content: 'Great shot!' }],
    })
  })

  it('uses a separate model for innings recaps and signals the scorecard fallback on quota exhaustion', async () => {
    const choice = { intro: 1, highlights: ['team', 'batting', 'bowling'] }
    const request = vi.fn()
      .mockResolvedValueOnce(completion(choice))
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
    const recap = createInningsSummaryProvider({ groqApiKey: 'groq-test', request })
    const options = { intros: ['A', 'B'], facts: [] }
    const { signal } = new AbortController()
    expect(await recap(options, signal)).toEqual(choice)
    expect(await recap(options, signal)).toBe(groqRateLimited)
    expect(await recap(options, signal)).toBe(groqRateLimited)
    expect(request).toHaveBeenCalledTimes(2)
    expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({
      model: 'openai/gpt-oss-120b',
      messages: [{ role: 'system' }, { role: 'user', content: JSON.stringify(options) }],
    })
  })
})
