// Start with the sequence belonging to the caller's score snapshot. onBall
// applies one delivery synchronously. Call the returned cleanup on unmount.
export function subscribeToMatch({
  matchId, since = 0, onBall, onLeaderboard, onChat, onCommentary, onInningsSummary,
  waitForReplay = false, onStatus = () => {},
}) {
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
    if (waitForReplay) url.searchParams.set('sync', '1')
    if (onChat) url.searchParams.set('chat', '1')
    if (onCommentary) url.searchParams.set('commentary', '1')
    if (onInningsSummary) url.searchParams.set('summaries', '1')
    if (onLeaderboard) url.searchParams.set('leaderboard', '1')
    const current = new WebSocket(url)
    socket = current
    onStatus('connecting')
    current.onopen = () => {
      if (!stopped && current === socket) onStatus(waitForReplay ? 'syncing' : 'connected')
    }
    current.onmessage = ({ data }) => {
      if (stopped || current !== socket || current.readyState !== WebSocket.OPEN) return
      try {
        const ball = JSON.parse(data)
        if (waitForReplay && ball.type === 'caught-up') {
          if (ball.seq !== lastApplied) throw new Error('Replay ended at an unexpected sequence')
          attempts = 0
          onStatus('caught-up')
        }
        if (ball.type === 'leaderboard' && ball.matchId === matchId && ball.seq === lastApplied) {
          onLeaderboard?.(ball)
        }
        if (ball.type === 'chat' && ball.message?.matchId === matchId) onChat?.(ball.message)
        if (ball.type === 'innings-summary' && ball.matchId === matchId &&
            Number.isSafeInteger(ball.seq) && ball.seq > 0 && ball.seq <= lastApplied) onInningsSummary?.()
        if (ball.type === 'commentary' && ball.matchId === matchId && Number.isSafeInteger(ball.seq) &&
            ball.seq > 0 && ball.seq <= lastApplied && typeof ball.commentary === 'string') onCommentary?.(ball)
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
