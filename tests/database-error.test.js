import { describe, expect, it } from 'vitest'
import { databaseErrorDetails } from '../server/src/config/databaseError.js'

describe('safe database diagnostics', () => {
  it('includes connection codes but excludes URI and server messages', () => {
    const secret = 'mongodb+srv://user:private-password@example.net/'
    const error = {
      name: 'MongoServerSelectionError',
      message: secret,
      reason: { servers: new Map([['host', {
        error: { name: 'MongoNetworkError', code: 'ETIMEDOUT', message: secret },
      }]]) },
    }
    const details = databaseErrorDetails(error)
    expect(details.serverErrors).toEqual([{ name: 'MongoNetworkError', code: 'ETIMEDOUT', codeName: undefined }])
    expect(JSON.stringify(details)).not.toContain(secret)
  })

  it('recognizes a generic Atlas authentication error without returning its message', () => {
    const details = databaseErrorDetails({
      name: 'MongoServerError',
      code: 8000,
      codeName: 'AtlasError',
      message: 'bad auth : Authentication failed for private-user',
    })
    expect(details).toEqual({ name: 'MongoServerError', code: 8000, codeName: 'AtlasError', category: 'authentication' })
  })
})
