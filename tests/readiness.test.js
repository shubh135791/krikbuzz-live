import { afterEach, describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import mongoose from 'mongoose'
import app from '../server/src/app.js'

afterEach(() => vi.restoreAllMocks())

const primary = { isWritablePrimary: true, setName: 'rs0', logicalSessionTimeoutMinutes: 30 }

describe('GET /api/ready', () => {
  it('keeps API health independent of a disconnected database', async () => {
    await request(app).get('/api/health').expect(200, { status: 'ok' })
    await request(app).get('/api/ready').expect('Cache-Control', 'no-store')
      .expect(503, { status: 'unavailable' })
  })

  it('checks for a writable primary with session support', async () => {
    const command = vi.fn().mockResolvedValue(primary)
    vi.spyOn(mongoose, 'connection', 'get').mockReturnValue({ readyState: 1, db: { command } })
    await request(app).get('/api/ready').expect(200, { status: 'ready' })
    expect(command).toHaveBeenCalledWith({ hello: 1 }, { timeoutMS: 1800 })
  })

  it('rejects a standalone server, a secondary and a failed probe without leaking details', async () => {
    const command = vi.fn()
      .mockResolvedValueOnce({ ...primary, setName: undefined })
      .mockResolvedValueOnce({ ...primary, isWritablePrimary: false })
      .mockRejectedValueOnce(new Error('private details'))
    vi.spyOn(mongoose, 'connection', 'get').mockReturnValue({ readyState: 1, db: { command } })
    for (let i = 0; i < 3; i++) {
      await request(app).get('/api/ready').expect(503, { status: 'unavailable' })
    }
  })
})
