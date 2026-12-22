import axios from 'axios'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkHealth } from '../client/src/services/health.js'

afterEach(() => vi.restoreAllMocks())

describe('client health check', () => {
  it('accepts a successful health response and measures a real round trip', async () => {
    const get = vi.spyOn(axios, 'get').mockResolvedValue({ status: 200, data: { status: 'ok' } })
    const { signal } = new AbortController()
    const result = await checkHealth(signal)

    expect(get).toHaveBeenCalledWith('/api/health', expect.objectContaining({ signal, timeout: 5000 }))
    expect(result.healthy).toBe(true)
    expect(result.elapsed).toBeGreaterThanOrEqual(0)
    expect(result.checkedAt).toBeInstanceOf(Date)
    expect(result.body).toBe('{"status":"ok"}')
  })

  it.each([
    [200, '<html>wrong route</html>'],
    [200, { status: 'error' }],
    [503, { status: 'ok' }],
  ])('rejects invalid health results with HTTP %i and body %j', async (status, data) => {
    vi.spyOn(axios, 'get').mockResolvedValue({ status, data })
    const result = await checkHealth(new AbortController().signal)
    expect(result).toMatchObject({ healthy: false, status, body: null })
  })

  it('distinguishes a timeout from an HTTP failure', async () => {
    vi.spyOn(axios, 'get').mockRejectedValue({ code: 'ECONNABORTED' })
    const result = await checkHealth(new AbortController().signal)
    expect(result.healthy).toBe(false)
    expect(result.status).toBeUndefined()
    expect(result.message).toContain('5 seconds')
  })

  it('ignores a cancelled check', async () => {
    const controller = new AbortController()
    controller.abort()
    expect(await checkHealth(controller.signal)).toBeNull()
  })
})
