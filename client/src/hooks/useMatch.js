import { useEffect, useState } from 'react'
import { applyDelivery, createMatch, scoringInput } from '../../../shared/scoring.js'
import { subscribeToMatch } from '../services/matchFeed.js'
import { readScorecard, saveScorecard } from '../services/scorecardStorage.js'

async function getJson(path, signal) {
  const response = await fetch(path, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    cache: 'no-store',
  })
  if (!response.ok) throw new Error('Match data is unavailable.')
  return response.json()
}

export function useMatch(matchId, withHistory, onChat, onInningsSummary) {
  const [view, setView] = useState({ status: 'loading' })
  const [announcement, setAnnouncement] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let stop
    let current
    let connectedBefore = false
    let synced = false
    let loading = false
    let cachedCursor

    function remember(superseded) {
      if (withHistory) void saveScorecard(current, superseded)
    }

    function mergeCommentary(roundId, lines) {
      if (signal.aborted || current.match.roundId !== roundId || !lines.size) return
      const balls = current.balls.map(ball => {
        const commentary = lines.get(ball.seq)
        return commentary && commentary !== ball.commentary ? { ...ball, commentary } : ball
      })
      if (balls.every((ball, index) => ball === current.balls[index])) return
      current = { ...current, balls }
      if (synced) setView(previous => ({ ...previous, balls }))
    }

    function historyPath(match) {
      const query = new URLSearchParams({ through: match.seq, roundId: match.roundId })
      return '/api/matches/' + encodeURIComponent(matchId) + '/balls?' + query
    }

    async function refreshCommentary(match) {
      // A line for an already-received ball may have finished during replay.
      try {
        const { balls } = await getJson(historyPath(match), signal)
        mergeCommentary(match.roundId, new Map(balls.filter(ball => ball.commentary).map(ball => [ball.seq, ball.commentary])))
      } catch {
        // A history request failure leaves the recorded outcome visible.
      }
    }

    function connect() {
      if (!current || stop || !navigator.onLine) return
      stop = subscribeToMatch({
        matchId,
        since: current.match.seq,
        onChat,
        onInningsSummary,
        onCommentary: withHistory ? ({ roundId, seq, commentary }) => {
          mergeCommentary(roundId, new Map([[seq, commentary]]))
        } : undefined,
        waitForReplay: true,
        onBall(ball) {
          const { match, balls } = current
          const sameRound = ball.roundId === match.roundId
          const score = sameRound ? match.score : createMatch({ teams: match.score.teams, maxOvers: match.score.maxOvers })
          const nextScore = applyDelivery(score, scoringInput(ball))
          current = {
            leaderboardSeq: sameRound ? current.leaderboardSeq : undefined,
            match: { id: matchId, seq: ball.seq, roundId: ball.roundId, score: nextScore },
            balls: withHistory ? [...(sameRound ? balls : []), ball] : [],
            latestLive: synced ? ball : null,
            savedAt: Date.now(),
          }
          if (synced) {
            remember()
            setView({ ...current, status: 'live' })
          }
        },
        onLeaderboard: withHistory ? ({ roundId, seq }) => {
          if (!synced || current.match.roundId !== roundId) return
          current = { ...current, leaderboardSeq: seq }
          setView({ ...current, status: 'live' })
        } : undefined,
        onStatus(status) {
          synced = status === 'caught-up'
          if (synced) {
            cachedCursor = undefined
            remember()
            setView({ ...current, status: connectedBefore ? 'caught-up' : 'live' })
            const innings = current.match.score.innings.at(-1)
            setAnnouncement(connectedBefore
              ? 'Caught up. Current score: ' + innings.runs + ' runs, ' + innings.wickets +
                ' wickets, ' + innings.overs + ' overs.'
              : 'Live score connected.')
            connectedBefore = true
            if (withHistory) void refreshCommentary(current.match)
          } else {
            if (status === 'invalid-subscription' && cachedCursor) {
              const superseded = cachedCursor
              cachedCursor = undefined
              stop?.()
              stop = undefined
              void load(superseded)
              return
            }
            const phase = status === 'invalid-subscription' ? 'stale' : 'reconnecting'
            setView(previous => ({ ...previous, latestLive: null, status: phase }))
            setAnnouncement(phase === 'stale' ? 'Live updates unavailable.' : 'Reconnecting to the live score.')
          }
        },
      })
    }

    function offline() {
      stop?.()
      stop = undefined
      synced = false
      setView(previous => ({ ...(previous.match ? previous : current), latestLive: null, status: 'offline' }))
      if (current) setAnnouncement('Offline. Showing the last received score.')
    }

    function showCurrent() {
      if (!navigator.onLine) {
        offline()
      } else {
        setView({ ...current, status: 'reconnecting' })
        connect()
      }
    }

    async function load(superseded) {
      if (loading) return
      loading = true
      const startedOnline = navigator.onLine
      setView(current ? { ...current, status: 'reconnecting' } : { status: 'loading' })
      setAnnouncement('')
      try {
        if (startedOnline) {
          try {
            const { matches } = await getJson('/api/matches', signal)
            const match = matches.find(item => item.id === matchId)
            if (signal.aborted) return
            if (!match) {
              current = undefined
              setView({ status: 'empty' })
              return
            }
            const { balls } = withHistory ? await getJson(historyPath(match), signal) : { balls: [] }
            if (signal.aborted) return
            current = { match, balls, savedAt: Date.now() }
            remember(superseded)
            showCurrent()
            return
          } catch {
            if (signal.aborted) return
          }
        }

        const snapshot = superseded ? null : await readScorecard(matchId)
        if (signal.aborted) return
        if (snapshot) {
          cachedCursor = snapshot
          connectedBefore = true
          current = { ...snapshot, balls: withHistory ? snapshot.balls : [] }
          showCurrent()
        } else if (navigator.onLine && current) {
          setView({ ...current, status: 'stale' })
        } else {
          setView({ status: navigator.onLine ? 'error' : 'offline' })
        }
      } finally {
        loading = false
        if (!signal.aborted && !startedOnline && navigator.onLine && !current) void load()
      }
    }

    function online() {
      if (current) connect()
      else void load()
    }

    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    void load()
    return () => {
      controller.abort()
      stop?.()
      window.removeEventListener('online', online)
      window.removeEventListener('offline', offline)
    }
  }, [matchId, withHistory, attempt, onChat, onInningsSummary])

  return {
    ...view,
    announcement,
    retry() {
      setView({ status: 'loading' })
      setAttempt(value => value + 1)
    },
  }
}
