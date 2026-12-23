// Start with the sequence belonging to the caller's score snapshot. onBall
// applies one delivery synchronously. Call the returned cleanup on unmount.
export function subscribeToMatch({ matchId, since = 0, onBall, onStatus = () => {} }) {
  if (!matchId || !Number.isSafeInteger(since) || since < 0) {
    throw new RangeError('Invalid match subscription')
  }
  let lastApplied = since
  let attempts = 0
  let socket
  let retryTimer
  let stopped = false

  function connect() {
    const url = new URL('/ws', window.location.href)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    url.searchParams.set('matchId', matchId)
    url.searchParams.set('since', lastApplied)
    const current = new WebSocket(url)
    socket = current
    onStatus('connecting')
    current.onopen = () => {
      if (!stopped) onStatus('connected')
    }
    current.onmessage = ({ data }) => {
      if (stopped || current !== socket || current.readyState !== WebSocket.OPEN) return
      try {
        const ball = JSON.parse(data)
        if (ball.type !== 'ball') return
        if (ball.matchId !== matchId || !Number.isSafeInteger(ball.seq) || ball.seq < 1) {
          throw new Error('Invalid delivery')
        }
        if (ball.seq <= lastApplied) return
        if (ball.seq !== lastApplied + 1) throw new Error('Missing delivery')
        onBall(ball)
        lastApplied = ball.seq
        attempts = 0
      } catch {
        // Request the entire missing range from the last consecutive success.
        current.close(4000, 'Replay required')
      }
    }
    current.onclose = ({ code }) => {
      if (stopped || current !== socket) return
      if (code === 1008) {
        onStatus('invalid-subscription')
        return
      }
      const delay = Math.min(10000, 250 * 2 ** Math.min(attempts++, 6))
      retryTimer = setTimeout(connect, delay * (0.5 + Math.random() * 0.5))
      onStatus('reconnecting')
    }
  }

  connect()
  return () => {
    stopped = true
    clearTimeout(retryTimer)
    socket.close()
  }
}
