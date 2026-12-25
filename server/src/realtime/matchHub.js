import { WebSocket, WebSocketServer } from 'ws'
import { ballsThrough, latestSequence } from '../services/matches.js'
import { subscribeToDatabaseEvents } from './ballStream.js'

const pageSize = 128
const maxPending = 512
const maxBufferedBytes = 256 * 1024

const eventFeature = { chat: 'chat', commentary: 'commentary', 'innings-summary': 'summaries' }
const recentEventLimit = 2048

function sendBall(fan, ball, serialized) {
  const { socket } = fan
  if (ball.seq <= fan.seq) return
  if (socket.readyState !== WebSocket.OPEN) return
  if (socket.bufferedAmount >= maxBufferedBytes || ball.seq !== fan.seq + 1) {
    socket.close(1013, 'Resume from your last applied sequence')
    return
  }
  socket.send(serialized ?? JSON.stringify({ type: 'ball', ...ball }))
  fan.seq = ball.seq
  if (fan.leaderboard && !fan.pending && ball.overResult) {
    const { matchId, roundId, seq } = ball
    socket.send(JSON.stringify({ type: 'leaderboard', matchId, roundId, seq }))
  }
}

export function attachMatchHub(server, {
  readPage = ballsThrough, heartbeatMs = 30000, subscribe = subscribeToDatabaseEvents, instanceId,
} = {}) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 })
  const rooms = new Map()
  const recentEvents = new Set()
  let streamReady
  let stopped = false

  if (instanceId) {
    sockets.on('headers', headers => headers.push('X-Krikbuzz-Instance: ' + instanceId))
  }

  function broadcast({ id, matchId, payload }) {
    const room = rooms.get(matchId)
    if (!room?.size || recentEvents.has(id)) return
    recentEvents.add(id)
    if (recentEvents.size > recentEventLimit) recentEvents.delete(recentEvents.values().next().value)
    const serialized = JSON.stringify(payload)
    for (const fan of room) {
      const { socket, pending } = fan
      if (socket.readyState !== WebSocket.OPEN) continue
      if (payload.type === 'ball') {
        if (!pending) sendBall(fan, payload, serialized)
        else if (pending.length < maxPending) pending.push(payload)
        else socket.close(1013, 'Replay queue full')
      } else {
        if (!fan[eventFeature[payload.type]] || pending || payload.seq > fan.seq) continue
        if (socket.bufferedAmount >= maxBufferedBytes) socket.close(1013, 'Refresh match on reconnect')
        else socket.send(serialized)
      }
    }
  }

  function ensureStream() {
    if (!streamReady) {
      const opening = Promise.resolve().then(() => subscribe(broadcast, () => {
        if (stopped || streamReady !== opening) return
        streamReady = undefined
        for (const socket of sockets.clients) socket.close(1013, 'Match stream interrupted')
        void opening.then(source => source.close()).catch(() => {})
      }))
      streamReady = opening
      opening.catch(() => {
        if (streamReady === opening) streamReady = undefined
      })
    }
    return streamReady
  }

  async function join(socket, matchId, since, { sync, leaderboard, chat, commentary, summaries }) {
    const room = rooms.get(matchId) ?? new Set()
    rooms.set(matchId, room)
    const fan = { socket, seq: since, pending: [], leaderboard, chat, commentary, summaries }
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
    if (sync && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'caught-up', seq: fan.seq }))
    }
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
      const features = Object.fromEntries(['sync', 'leaderboard', 'chat', 'commentary', 'summaries'].map(key => [key, params.get(key) === '1']))
      join(ws, matchId, Number(since), features).catch(() => ws.close(1013, 'Match feed unavailable'))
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
