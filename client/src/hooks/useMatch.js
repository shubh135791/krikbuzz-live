import { useEffect, useState } from 'react'
import { applyDelivery, createMatch, scoringInput } from '../../../shared/scoring.js'
import { subscribeToMatch } from '../services/matchFeed.js'

async function getJson(path, signal) {
  const response = await fetch(path, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error('Match data is unavailable.')
  return response.json()
}

export function useMatch(matchId, withHistory, onChat) {
  const [view, setView] = useState({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let stop
    let current
    let connectedBefore = false
    let synced = false
    function mergeCommentary(roundId, seq, commentary) {
      if (!current || current.match.roundId !== roundId) return
      const balls = current.balls.map(ball => ball.seq === seq ? { ...ball, commentary } : ball)
      current = { ...current, balls }
      if (synced) setView(previous => ({ ...previous, balls }))
    }

    function historyPath(match) {
      const query = new URLSearchParams({ through: match.seq, roundId: match.roundId })
      return '/api/matches/' + encodeURIComponent(matchId) + '/balls?' + query
    }

    function connect() {
      if (!current || stop || !navigator.onLine) return
      stop = subscribeToMatch({
        matchId,
        since: current.match.seq,
        waitForReplay: true,
        onChat,
        onCommentary: withHistory ? ({ roundId, seq, commentary }) => mergeCommentary(roundId, seq, commentary) : undefined,
        onLeaderboard: withHistory ? ({ roundId, seq }) => {
          if (current.match.roundId !== roundId) return
          current = { ...current, leaderboardSeq: seq }
          if (synced) setView({ ...current, status: 'live' })
        } : undefined,
        onBall(ball) {
          const { match, balls } = current
          const sameRound = ball.roundId === match.roundId
          const score = sameRound ? match.score : createMatch({ teams: match.score.teams, maxOvers: match.score.maxOvers })
          const nextScore = applyDelivery(score, scoringInput(ball))
          current = {
            match: { id: matchId, seq: ball.seq, roundId: ball.roundId, score: nextScore },
            leaderboardSeq: sameRound ? current.leaderboardSeq : undefined,
            balls: withHistory ? [...(sameRound ? balls : []), ball] : [],
            latestLive: synced ? ball : null,
          }
          if (synced) setView({ ...current, status: 'live' })
        },
        onStatus(status) {
          synced = status === 'caught-up'
          if (synced) {
            setView({ ...current, status: connectedBefore ? 'caught-up' : 'live' })
            connectedBefore = true
          } else {
            const phase = status === 'invalid-subscription' ? 'stale' : 'reconnecting'
            setView(previous => ({ ...previous, latestLive: null, status: phase }))
          }
        },
      })
    }

    function offline() {
      stop?.()
      stop = undefined
      synced = false
      if (current) setView(previous => ({ ...previous, latestLive: null, status: 'reconnecting' }))
    }

    async function load() {
      try {
        const { matches } = await getJson('/api/matches', signal)
        const match = matches.find(item => item.id === matchId)
        if (signal.aborted) return
        if (!match) {
          setView({ status: 'empty' })
          return
        }
        const { balls } = withHistory ? await getJson(historyPath(match), signal) : { balls: [] }
        if (signal.aborted) return
        current = { match, balls }
        setView({ ...current, status: 'reconnecting' })
        connect()
      } catch {
        if (!signal.aborted) setView({ status: 'error' })
      }
    }

    window.addEventListener('online', connect)
    window.addEventListener('offline', offline)
    void load()
    return () => {
      controller.abort()
      stop?.()
      window.removeEventListener('online', connect)
      window.removeEventListener('offline', offline)
    }
  }, [matchId, withHistory, attempt, onChat])

  return {
    ...view,
    retry() {
      setView({ status: 'loading' })
      setAttempt(value => value + 1)
    },
  }
}
