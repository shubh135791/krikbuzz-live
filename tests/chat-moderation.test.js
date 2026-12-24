import { describe, expect, it, vi } from 'vitest'
import { createChatModerator } from '../server/src/services/chatModeration.js'

describe('chat moderation provider', () => {
  it('returns unavailable without a key and never calls the provider', async () => {
    const request = vi.fn()
    expect(await createChatModerator({ request })('Good shot!')).toBe('unavailable')
    expect(request).not.toHaveBeenCalled()
  })

  it('sends the text as moderation input and rejects an invalid classification', async () => {
    const request = vi.fn(async () => Response.json({ results: [{ flagged: 'false' }] }))
    const moderate = createChatModerator({ apiKey: 'test-key', request })
    expect(await moderate('Good shot!')).toBe('unavailable')
    const [url, options] = request.mock.calls[0]
    expect(url).toBe('https://api.openai.com/v1/moderations')
    expect(JSON.parse(options.body)).toEqual({ model: 'omni-moderation-latest', input: 'Good shot!' })
  })

  it('limits simultaneous calls and releases the slot after a timeout', async () => {
    const request = vi.fn((_url, { signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })).mockResolvedValueOnce(new Response(null, { status: 429 }))
    const moderate = createChatModerator({ apiKey: 'test-key', request, timeoutMs: 30, maxInFlight: 1 })
    expect(await moderate('First')).toBe('unavailable')
    const pending = moderate('Second')
    expect(await moderate('Third')).toBe('unavailable')
    expect(request).toHaveBeenCalledTimes(2)
    expect(await pending).toBe('unavailable')
    request.mockResolvedValueOnce(Response.json({ results: [{ flagged: false }] }))
    expect(await moderate('Fourth')).toBe('approved')
  })
})
