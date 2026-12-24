import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribeToMatch } from '../client/src/services/matchFeed.js'

class Socket {
  static OPEN = 1
  static clients = []
  readyState = 1
  constructor(url) {
    this.url = url
    Socket.clients.push(this)
  }
  ball(seq) {
    this.onmessage({ data: JSON.stringify({ type: 'ball', seq, matchId: 'demo' }) })
  }
  close(code = 1000) {
    this.readyState = 3
    this.onclose({ code })
  }
}

describe('browser match feed', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    Socket.clients = []
    vi.stubGlobal('window', { location: { href: 'https://example.org/match/demo' } })
    vi.stubGlobal('WebSocket', Socket)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('requests a gap from the last applied ball, ignores duplicates and stops on cleanup', () => {
    const received = []
    const stop = subscribeToMatch({ matchId: 'demo', since: 42, onBall: b => received.push(b.seq) })
    const [first] = Socket.clients
    expect(first.url.href).toBe('wss://example.org/ws?matchId=demo&since=42')
    first.ball(43)
    first.ball(43)
    first.onmessage({ data: '{"type":"chat"}' })
    first.ball(45)
    first.ball(46)
    vi.advanceTimersByTime(250)
    const second = Socket.clients[1]
    expect(second.url.searchParams.get('since')).toBe('43')
    second.ball(44)
    second.ball(45)
    second.close(1006)
    stop()
    vi.runAllTimers()
    expect(Socket.clients).toHaveLength(2)
    expect(received).toEqual([43, 44, 45])
  })

  it('retains the cursor if applying a ball fails and stops retrying invalid subscriptions', () => {
    const status = vi.fn()
    subscribeToMatch({ matchId: 'demo', onStatus: status, onBall: () => { throw Error('failed') } })
    Socket.clients[0].ball(1)
    vi.advanceTimersByTime(250)
    const second = Socket.clients[1]
    expect(second.url.searchParams.get('since')).toBe('0')
    second.close(1008)
    vi.runAllTimers()
    expect(status).toHaveBeenLastCalledWith('invalid-subscription')
    expect(Socket.clients).toHaveLength(2)
  })

  it('keeps the connection syncing until the server confirms the applied cursor', () => {
    const updates = []
    const stop = subscribeToMatch({
      matchId: 'demo',
      since: 30,
      waitForReplay: true,
      onBall: ball => updates.push(ball.seq),
      onStatus: state => updates.push(state),
    })
    try {
      const socket = Socket.clients.at(-1)
      expect(socket.url.searchParams.get('sync')).toBe('1')
      socket.onopen()
      socket.ball(31)
      expect(updates).toEqual(['connecting', 'syncing', 31])
      socket.onmessage({ data: '{"type":"caught-up","seq":31}' })
      expect(updates.at(-1)).toBe('caught-up')
    } finally {
      stop()
    }
  })
})
