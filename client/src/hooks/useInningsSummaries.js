import { useEffect, useState } from 'react'

export function useInningsSummaries(match, live, revision) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const { id, roundId, score } = match
  const completed = score.innings.filter(innings => innings.endReason).length

  useEffect(() => {
    if (!live) return
    const controller = new AbortController()
    const { signal } = controller
    setError(false)
    async function load() {
      try {
        const response = await fetch('/api/matches/' + encodeURIComponent(id) + '/innings-summaries', {
          signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
          cache: 'no-store',
        })
        if (!response.ok) throw new Error('Summary request failed')
        const { summaries } = await response.json()
        if (!signal.aborted) setData({ roundId, completed, summaries })
      } catch {
        if (!signal.aborted) setError(true)
      }
    }
    void load()
    return () => controller.abort()
  }, [id, roundId, completed, live, revision, attempt])

  const summaries = (data?.summaries ?? []).filter(summary => summary.seq <= match.seq)
  return {
    current: summaries.filter(summary => summary.roundId === roundId),
    previous: summaries.filter(summary => summary.roundId !== roundId),
    loaded: data?.roundId === roundId && data.completed === completed,
    error,
    retry: () => setAttempt(value => value + 1),
  }
}
