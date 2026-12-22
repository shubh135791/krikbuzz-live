import { describe, expect, it } from 'vitest'
import request from 'supertest'
import app from '../server/src/app.js'
import { config } from '../server/src/config/env.js'

describe('GET /api/health', () => {
  it('returns the exact public JSON contract, without caching', async () => {
    const response = await request(app)
      .get('/api/health')
      .expect(200)
      .expect('Content-Type', /application\/json/)
      .expect('Cache-Control', 'no-store')

    expect(response.body).toEqual({ status: 'ok' })
  })

  it('sets browser security headers and allows the configured client', async () => {
    await request(app)
      .get('/api/health')
      .set('Origin', config.clientOrigin)
      .expect('Access-Control-Allow-Origin', config.clientOrigin)
      .expect('X-Content-Type-Options', 'nosniff')
  })

  it('does not reflect an arbitrary cross-origin requester', async () => {
    const origin = 'https://another-site.example'
    const res = await request(app).get('/api/health').set('Origin', origin)
    expect(res.headers['access-control-allow-origin']).not.toBe(origin)
  })
})

describe('API error responses', () => {
  it('returns JSON for an unknown endpoint', async () => {
    await request(app).get('/api/missing').expect(404, { error: 'Route not found' })
  })

  it('rejects malformed JSON without exposing server details', async () => {
    await request(app)
      .post('/api/health')
      .type('json')
      .send('{')
      .expect(400, { error: 'Invalid JSON' })
  })

  it('rejects oversized JSON', async () => {
    await request(app)
      .post('/api/health')
      .send({ text: 'a'.repeat(33 * 1024) })
      .expect(413, { error: 'Request body too large' })
  })
})
