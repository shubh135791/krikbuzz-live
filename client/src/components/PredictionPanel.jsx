import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { buckets, nextPredictionOver } from '../../../shared/predictions.js'
import { useAuth } from '../store/auth.js'
import { authApi, errorMessage } from '../services/auth.js'

function FanPicks({ match, live, token, updateSeq }) {
  const [picks, setPicks] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [failedPick, setFailedPick] = useState(null)
  const [refresh, setRefresh] = useState(0)
  const next = nextPredictionOver(match.score)
  const { id, roundId } = match

  useEffect(() => {
    if (!live) return
    let active = true
    setLoaded(false)
    setMessage('')
    authApi.myPicks(id, token).then(({ data }) => {
      if (!active) return
      if (data.roundId !== roundId) {
        setMessage('A new match is starting.')
        return
      }
      setPicks(data.predictions)
      setLoaded(true)
    }).catch(error => {
      if (!active) return
      setMessage(errorMessage(error))
      if (error.response?.status === 401) void useAuth.getState().request('me')
    })
    return () => { active = false }
  }, [id, roundId, token, refresh, live, updateSeq])

  const saved = picks.find(pick => pick.innings === next?.innings && pick.over === next?.over)
  const previous = picks.filter(pick => pick !== saved).at(-1)
  const scored = picks.findLast(pick => pick.status === 'settled')
  const showFailure = loaded && !saved && next && failedPick?.innings === next.innings && failedPick.over === next.over

  async function submit(bucket) {
    if (!next || !live || !loaded || saved || saving) return
    setSaving(true)
    setFailedPick(null)
    try {
      const { data } = await authApi.predict(id, token, { ...next, roundId, bucket })
      setPicks(items => [...items, data.prediction])
    } catch (error) {
      setFailedPick({ ...next, message: errorMessage(error) })
      if (error.response?.status === 401) void useAuth.getState().request('me')
      else setRefresh(value => value + 1)
    } finally {
      setSaving(false)
    }
  }

  return <>
    {next ? <>
      <p>How many runs in innings {next.innings}, over {next.over}?</p>
      <div className="pick-options" role="group" aria-label="Predicted runs">
        {buckets.map(bucket => <button key={bucket} type="button" aria-pressed={saved?.bucket === bucket}
          disabled={!live || !loaded || saving || !!saved} onClick={() => submit(bucket)}>
          {bucket}
        </button>)}
      </div>
    </> : <p>Predictions are closed for this round.</p>}
    <div aria-live="polite">
      {saving && <p>Saving prediction…</p>}
      {saved && <p>Your pick is saved · <strong>{saved.bucket} runs</strong></p>}
      {previous?.status === 'pending' && <p>Locked · Innings {previous.innings}, over {previous.over} · <strong>{previous.bucket} runs</strong></p>}
      {previous?.status === 'void' && <p>Innings {previous.innings}, over {previous.over} was not played.</p>}
      {scored && <p>Innings {scored.innings}, over {scored.over} · {scored.actualRuns} runs · <strong>+{scored.points} points</strong></p>}
      {!live && next && <p>Waiting for the live score before accepting picks.</p>}
      {message && <p>{message}</p>}
      {showFailure && <p>{failedPick.message}</p>}
      {live && !loaded && !message && <p>Loading your picks…</p>}
    </div>
    {!loaded && message && <button className="match-action" onClick={() => {
      setMessage('')
      setRefresh(value => value + 1)
    }}>Retry</button>}
  </>
}

export default function PredictionPanel({ match, status, updateSeq }) {
  const location = useLocation()
  const { user, token, status: sessionStatus, restore } = useAuth()
  const live = status === 'live' || status === 'caught-up'
  let content
  if (sessionStatus === 'checking') content = <p>Checking your session…</p>
  else if (sessionStatus === 'unavailable') content = <button className="match-action" onClick={restore}>Retry session</button>
  else if (!user) content = <Link to="/login" state={{ from: location }} className="match-action">Log in to predict</Link>
  else if (user.role !== 'fan') content = <p>Predictions are open to fan accounts.</p>
  else content = <FanPicks key={match.roundId + user.id} match={match} live={live} token={token} updateSeq={updateSeq} />
  return <section className="match-card match-predictions" aria-labelledby="prediction-heading">
    <h2 id="prediction-heading">Next-over prediction</h2>
    {content}
  </section>
}
