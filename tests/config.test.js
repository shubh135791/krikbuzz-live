import { describe, expect, it } from 'vitest'
import { readConfig } from '../server/src/config/env.js'

describe('startup configuration', () => {
  it('uses a local replica set by default', () => {
    const { database, host } = readConfig({})
    expect(host).toBe('127.0.0.1')
    expect(database.dbName).toBe('krikbuzz_dev')
    expect(database.uri).toContain('127.0.0.1:27017')
    expect(database.uri).toContain('replicaSet=rs0')
  })

  it('accepts a host-provided public bind address', () => {
    expect(readConfig({ HOST: '0.0.0.0' }).host).toBe('0.0.0.0')
  })

  it('keeps the test database separate even when an app URI exists', () => {
    const env = { NODE_ENV: 'test', MONGODB_URI: 'mongodb://production.example' }
    const { database } = readConfig(env)
    expect(database.uri).not.toBe(env.MONGODB_URI)
    expect(database.dbName).toBe('krikbuzz_test')
    expect(readConfig({ ...env, MONGODB_TEST_URI: 'mongodb://test.example' }).database.uri)
      .toBe('mongodb://test.example')
  })

  it('requires a production URI and accepts the Atlas SRV format', () => {
    expect(() => readConfig({ NODE_ENV: 'production' })).toThrow(/MONGODB_URI/)
    const env = { NODE_ENV: 'production', MONGODB_URI: 'mongodb+srv://example.mongodb.net/' }
    expect(() => readConfig(env)).toThrow(/JWT_SECRET/)
    const config = readConfig({ ...env, JWT_SECRET: 'x'.repeat(32) })
    expect(config.database.dbName).toBe('krikbuzz_production')
    expect(config.secureCookies).toBe(true)
  })

  it('never includes a bad connection string or password in a config error', () => {
    const uri = 'mongodb://fan:private-value@localhost:invalid'
    expect(() => readConfig({ MONGODB_URI: uri }))
      .toThrow(/^MONGODB_URI must be a valid MongoDB connection string\.$/)
  })

  it.each([
    ['PORT', '70000'], ['PORT', '3.5'], ['HOST', 'http://localhost'], ['NODE_ENV', 'prod'],
    ['CLIENT_ORIGIN', 'https://example.test/path'], ['CLIENT_ORIGIN', 'not-an-origin'],
  ])('rejects invalid %s values', (name, value) => {
    expect(() => readConfig({ [name]: value })).toThrow(name)
  })
})
