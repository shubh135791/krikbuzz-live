import { WebSocket, WebSocketServer } from 'ws'
import { ballsThrough, latestSequence } from '../services/matches.js'
import { openBallStream } from './ballStream.js'

const pageSize = 128
const maxPending = 512
const maxBufferedBytes = 256 * 1024

function sendBall(fan, ball) {
  const { socket } = fan
  if (ball.seq <= fan.seq) return
  if (socket.readyState !== WebSocket.OPEN) return
  if (socket.bufferedAmount >= maxBufferedBytes || ball.seq !== fan.seq + 1) {
    socket.close(1013, 'Resume from your last applied sequence')
    return
  }
  socket.send(JSON.stringify({ type: 'ball', ...ball }))
  fan.seq = ball.seq
}

export function attachMatchHub(server, { readPage = ballsThrough, heartbeatMs = 30000 } = {}) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 })
  const rooms = new Map()
  let streamReady
  let stopped = false

  async function broadcast(stream) {
    try {
      for await (const { fullDocument: ball } of stream) {
        for (const fan of rooms.get(ball.matchId) ?? []) {
          if (fan.socket.readyState !== WebSocket.OPEN) continue
          if (!fan.pending) sendBall(fan, ball)
          else if (fan.pending.length < maxPending) fan.pending.push(ball)
          else fan.socket.close(1013, 'Replay queue full')
        }
      }
    } catch {
      // A new connection opens a fresh stream and replays from durable storage.
    } finally {
      streamReady = undefined
      if (!stopped) {
        for (const socket of sockets.clients) socket.close(1013, 'Match stream interrupted')
      }
      await stream.close().catch(() => {})
    }
  }

  function ensureStream() {
    if (!streamReady) {
      streamReady = openBallStream().then(stream => {
        if (!stopped) void broadcast(stream)
        return stream
      }).catch(error => {
        streamReady = undefined
        throw error
      })
    }
    return streamReady
  }

  async function join(socket, matchId, since) {
    const room = rooms.get(matchId) ?? new Set()
    rooms.set(matchId, room)
    const fan = { socket, seq: since, pending: [] }
    room.add(fan)
    socket.once('close', () => {
      room.delete(fan)
      if (!room.size) rooms.delete(matchId)
    })
    await ensureStream()
    const through = await latestSequence(matchId)
    if (through === null || since > through) {
      socket.close(1008, through === null ? 'Unknown match' : 'Cursor exceeds match sequence')
      return
    }

    while (fan.seq < through && socket.readyState === WebSocket.OPEN) {
      const page = await readPage(matchId, fan.seq, through, pageSize)
      if (!page.length) throw new Error('Incomplete match history')
      for (const ball of page) sendBall(fan, ball)
    }
    // The stream preserves commit order. This handoff is synchronous so a live
    // callback cannot interleave with the last buffered delivery.
    for (const ball of fan.pending) sendBall(fan, ball)
    fan.pending = null
  }

  function upgrade(request, socket, head) {
    const [path] = request.url.split('?', 1)
    const params = new URLSearchParams(request.url.slice(path.length))
    const matchId = params.get('matchId')
    const since = params.get('since') ?? '0'
    if (path !== '/ws' || params.getAll('matchId').length !== 1 || !matchId ||
        params.getAll('since').length > 1 || !/^\d+$/.test(since) || !Number.isSafeInteger(Number(since))) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n')
      return
    }
    sockets.handleUpgrade(request, socket, head, ws => {
      ws.isAlive = true
      ws.on('pong', () => { ws.isAlive = true })
      ws.on('error', () => ws.terminate())
      ws.on('message', () => ws.close(1008, 'Read-only feed'))
      join(ws, matchId, Number(since)).catch(() => ws.close(1013, 'Match feed unavailable'))
    })
  }

  server.on('upgrade', upgrade)
  const heartbeat = setInterval(() => {
    for (const socket of sockets.clients) {
      if (!socket.isAlive) socket.terminate()
      else if (socket.readyState === WebSocket.OPEN) {
        socket.isAlive = false
        socket.ping()
      }
    }
  }, heartbeatMs)
  heartbeat.unref()

  return {
    async close() {
      stopped = true
      clearInterval(heartbeat)
      server.off('upgrade', upgrade)
      for (const socket of sockets.clients) socket.terminate()
      sockets.close()
      const stream = await streamReady?.catch(() => null)
      await stream?.close()
    },
  }
}
