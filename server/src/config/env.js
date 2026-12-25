import { randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import { resolve } from 'node:path'
import dotenv from 'dotenv'
import mongoose from 'mongoose'
import { setVapidDetails } from 'web-push'

dotenv.config({ path: resolve(import.meta.dirname, '../../../.env'), quiet: true })

const localMongo = 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true'
const databaseNames = {
  development: 'krikbuzz_dev',
  test: 'krikbuzz_test',
  production: 'krikbuzz_production',
}

export function readConfig(env) {
  const mode = env.NODE_ENV ?? 'development'
  if (!Object.hasOwn(databaseNames, mode)) {
    throw new Error('NODE_ENV must be development, test or production.')
  }

  const port = Number(env.PORT ?? 5000)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be a TCP port between 1 and 65535.')
  }
  const host = env.HOST?.trim() ?? '127.0.0.1'
  if (!isIP(host)) throw new Error('HOST must be an IPv4 or IPv6 bind address.')

  const clientOrigin = env.CLIENT_ORIGIN ?? 'http://localhost:3000'
  if (!URL.canParse(clientOrigin) || !/^https?:\/\//.test(clientOrigin) ||
      new URL(clientOrigin).origin !== clientOrigin) {
    throw new Error('CLIENT_ORIGIN must be an HTTP(S) origin without a path.')
  }

  const key = mode === 'test' ? 'MONGODB_TEST_URI' : 'MONGODB_URI'
  const uri = env[key] ?? (mode === 'production' ? '' : localMongo)
  // The driver parses URI options here without opening a network connection.
  try {
    new mongoose.mongo.MongoClient(uri)
  } catch {
    // Driver parse errors can include the original credentials.
    throw new Error(`${key} must be a valid MongoDB connection string.`)
  }

  const redisUrl = env.REDIS_URL?.trim()
  if (redisUrl && !env.JWT_SECRET) throw new Error('Set the same JWT_SECRET on both APIs when using Redis.')
  // Local standalone sessions expire on restart unless a stable secret is configured.
  const jwtSecret = env.JWT_SECRET ?? (mode === 'production' ? '' : randomBytes(32).toString('hex'))
  if (Buffer.byteLength(jwtSecret.trim()) < 32) {
    throw new Error('JWT_SECRET must have at least 32 bytes of private key material.')
  }
  const instanceId = env.INSTANCE_ID ?? 'standalone'
  if (!/^[\w-]{1,64}$/.test(instanceId)) {
    throw new Error('INSTANCE_ID must be 1–64 letters, digits, underscores or hyphens.')
  }
  if (redisUrl) {
    const redis = URL.parse(redisUrl)
    if (!redis?.hostname || !['redis:', 'rediss:'].includes(redis.protocol)) {
      throw new Error('REDIS_URL must be a redis:// or rediss:// URL with a host.')
    }
  }
  const redisChannel = env.REDIS_CHANNEL ?? 'krikbuzz:' + databaseNames[mode] + ':match-events:v1'
  if (!/^[\w:-]{1,120}$/.test(redisChannel)) {
    throw new Error('REDIS_CHANNEL must be 1–120 letters, digits, underscores, colons or hyphens.')
  }
  const subject = env.VAPID_SUBJECT?.trim()
  const publicKey = env.VAPID_PUBLIC_KEY?.trim()
  const privateKey = env.VAPID_PRIVATE_KEY?.trim()
  const vapid = subject || publicKey || privateKey ? { subject, publicKey, privateKey } : undefined
  if (vapid) {
    try {
      setVapidDetails(subject, publicKey, privateKey)
    } catch {
      throw new Error('Configure a valid VAPID_SUBJECT and VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY pair.')
    }
  }
  return {
    host, port, clientOrigin, jwtSecret, instanceId, vapid, secureCookies: mode === 'production',
    redis: redisUrl ? { url: redisUrl, channel: redisChannel } : undefined,
    openAiApiKey: env.OPENAI_API_KEY?.trim(),
    groqApiKey: env.GROQ_API_KEY?.trim(),
    database: { uri, dbName: databaseNames[mode] },
  }
}

export const config = readConfig(process.env)
