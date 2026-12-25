import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { createClient } from 'redis'
import { committedEvent, openMatchStream } from './ballStream.js'

const heartbeatMs = 2000
const silenceMs = 8000

function redisClient(url) {
  return createClient({
    url,
    disableOfflineQueue: true,
    socket: { connectTimeout: 3000, reconnectStrategy: false },
  })
}

export function subscribeThroughRedis({ url, channel }) {
  return async (emit, interrupt) => {
    const client = redisClient(url)
    let closed = false
    let timer
    let epoch
    let serial = 0
    const ready = Promise.withResolvers()
    // Connection failure can reject this before SUBSCRIBE has been sent.
    void ready.promise.catch(() => {})

    function close() {
      closed = true
      clearTimeout(timer)
      if (client.isOpen) client.destroy()
    }

    function disconnected() {
      if (closed) return
      close()
      ready.reject(new Error('Redis match stream interrupted'))
      interrupt()
    }

    function renewTimeout() {
      clearTimeout(timer)
      timer = setTimeout(disconnected, silenceMs).unref()
    }

    function receive(raw) {
      if (closed) return
      let frame
      try {
        frame = JSON.parse(raw)
      } catch {
        disconnected()
        return
      }
      if (typeof frame?.epoch !== 'string' || !Number.isSafeInteger(frame.serial) || frame.serial < 1) {
        disconnected()
        return
      }
      // Redis delivers this relay's publications in order. A gap or a new
      // epoch means clients must recover from MongoDB, including non-ball events.
      if (epoch !== undefined && (frame.epoch !== epoch || frame.serial > serial + 1)) {
        disconnected()
        return
      }
      if (frame.serial <= serial) return
      epoch = frame.epoch
      serial = frame.serial
      renewTimeout()
      if (frame.event) {
        if (typeof frame.event.id !== 'string' || typeof frame.event.matchId !== 'string' ||
            !['ball', 'chat', 'commentary', 'innings-summary'].includes(frame.event.payload?.type)) {
          disconnected()
          return
        }
        emit(frame.event)
      }
      ready.resolve()
    }

    client.on('error', disconnected)
    client.on('end', disconnected)
    try {
      await client.connect()
      renewTimeout()
      // Establish the relay's position before the hub reads its replay boundary.
      await Promise.all([client.subscribe(channel, receive), ready.promise])
      return { close }
    } catch (error) {
      close()
      throw error
    }
  }
}

export async function publishThroughRedis({ url, channel, signal }) {
  while (!signal.aborted) {
    const client = redisClient(url)
    const epoch = randomUUID()
    let stream
    let serial = 0
    let nextHeartbeat = 0
    const close = () => { if (client.isOpen) client.destroy() }
    client.on('error', close)
    signal.addEventListener('abort', close, { once: true })

    async function publish(event = null) {
      await client.withCommandOptions({ abortSignal: AbortSignal.timeout(3000) })
        .publish(channel, JSON.stringify({ epoch, serial: ++serial, event }))
      nextHeartbeat = performance.now() + heartbeatMs
    }

    try {
      await client.connect()
      stream = await openMatchStream()
      // Start a new epoch whenever the relay loses either connection. Durable
      // ball and chat history covers writes during the interruption.
      while (!signal.aborted && client.isReady) {
        if (performance.now() >= nextHeartbeat) await publish()
        const change = await stream.tryNext()
        const event = change && committedEvent(change)
        if (event) await publish(event)
      }
      if (!signal.aborted) console.warn('Redis relay disconnected. Reopening live feed.')
    } catch (error) {
      if (!signal.aborted) console.warn('Redis relay unavailable. Reopening live feed.', error.name)
    } finally {
      signal.removeEventListener('abort', close)
      close()
      await stream?.close().catch(() => {})
    }

    if (!signal.aborted) await wait(1000, undefined, { signal }).catch(() => {})
  }
}
