import { resolve } from 'node:path'
import dotenv from 'dotenv'

dotenv.config({ path: resolve(import.meta.dirname, '../../../.env'), quiet: true })

const port = Number(process.env.PORT ?? 5000)
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be a TCP port between 1 and 65535.')
}

export const config = {
  port,
  clientOrigin: process.env.CLIENT_ORIGIN ?? 'http://localhost:3000',
}
