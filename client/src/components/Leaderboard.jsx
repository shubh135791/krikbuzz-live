import { useEffect, useState } from 'react'
import { useAuth } from '../store/auth.js'
import { authApi } from '../services/auth.js'

function pointsLabel(points) {
  return points === 1 ? '1 point' : points + ' points'
}

export default function Leaderboard({ match, status, updateSeq }) {
  const token = useAuth(state => state.token)
  const [board, setBoard] = useState(null)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const { id, roundId } = match
  const live = status === 'live' || status === 'caught-up'

  useEffect(() => {
    if (!live) return
    const controller = new AbortController()
    const { signal } = controller
    setError(false)
    async function load() {
      try {
        const { data } = await authApi.leaderboard(id, token, signal)
        if (data.roundId === roundId) setBoard({ ...data, token })
      } catch (err) {
        if (signal.aborted) return
        if (err.response?.status === 401) void useAuth.getState().request('me')
        setError(true)
      }
    }
    void load()
    return () => controller.abort()
  }, [id, roundId, live, token, updateSeq, attempt])

  const leaders = board?.roundId === roundId ? board.leaders : null
  const viewer = leaders && board.token === token ? board.viewer : null
  return <section className="match-card match-leaderboard" aria-labelledby="leaderboard-heading">
    <div className="match-card-heading"><h2 id="leaderboard-heading">Fan leaderboard</h2><span>This round</span></div>
    {!live && <p className="leaderboard-status">Waiting for live rankings…</p>}
    {live && !leaders && !error && <p className="leaderboard-status">Loading rankings…</p>}
    {error && <p className="leaderboard-status">Rankings could not be updated.{' '}
      <button type="button" className="match-action" onClick={() => setAttempt(value => value + 1)}>Retry</button>
    </p>}
    {leaders?.length === 0 && <p className="leaderboard-status">Rankings begin when the first prediction is scored.</p>}
    {leaders?.length > 0 && <table>
      <thead><tr><th scope="col">Rank</th><th scope="col">Fan</th><th scope="col">Points</th></tr></thead>
      <tbody>{leaders.map(entry => <tr key={entry.userId} data-viewer={entry.userId === viewer?.userId}>
        <td>{entry.rank}</td><th scope="row">{entry.name}{entry.userId === viewer?.userId && ' (you)'}</th>
        <td>{entry.points}</td>
      </tr>)}</tbody>
    </table>}
    {token && leaders && <p className="leaderboard-viewer" aria-live="polite">
      {viewer ? 'Your rank · #' + viewer.rank + ' · ' + pointsLabel(viewer.points) : 'You are unranked this round.'}
    </p>}
  </section>
}
