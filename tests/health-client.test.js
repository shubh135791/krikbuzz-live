import axios from 'axios'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkHealth, checkReadiness } from '../client/src/services/health.js'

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

describe('client database indicator', () => {
  it.each([
    [200, { status: 'ready' }, 'Ready'],
    [503, { status: 'unavailable' }, 'Unavailable'],
    [200, { status: 'ok' }, 'Unknown'],
    [502, '<html>bad gateway</html>', 'Unknown'],
  ])('renders HTTP %i with %j as %s', async (status, data, expected) => {
    const get = vi.spyOn(axios, 'get').mockResolvedValue({ status, data })
    expect(await checkReadiness(new AbortController().signal)).toBe(expected)
    expect(get).toHaveBeenCalledWith('/api/ready', expect.any(Object))
  })

  it('does not label a browser network failure as a database outage', async () => {
    vi.spyOn(axios, 'get').mockRejectedValue(new Error('network unavailable'))
    expect(await checkReadiness(new AbortController().signal)).toBe('Unknown')
  })
})
