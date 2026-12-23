import { useState } from 'react'
import { CircleCheck, LoaderCircle, ShieldCheck, StepForward } from 'lucide-react'

function outcome(ball) {
  if (ball.dismissal) return 'Wicket'
  if (ball.extras.wide) return 'Wide'
  if (ball.extras.noBall) return 'No-ball'
  if (!ball.runs) return 'Dot ball'
  return ball.runs === 1 ? '1 run' : ball.runs + ' runs'
}

export default function AdminControls({ run, busy }) {
  const [lastBall, setLastBall] = useState(null)

  async function simulate() {
    setLastBall(null)
    const result = await run('simulate')
    if (result) setLastBall(result.ball)
  }

  return <section className="admin-controls" aria-labelledby="demo-heading">
    <h2 id="demo-heading">Demo match</h2>
    <p>Play one ball now. The match continues automatically.</p>
    <button className="primary" onClick={simulate} disabled={!!busy}>
      {busy === 'simulate'
        ? <><LoaderCircle size={19} className="motion-safe:animate-spin" aria-hidden="true" />Simulating…</>
        : <><StepForward size={19} aria-hidden="true" />Simulate next ball</>}
    </button>
    <div role="status" aria-live="polite">
      {lastBall && <span className="delivery-receipt">
        <CircleCheck size={17} aria-hidden="true" />
        Ball #{lastBall.seq} saved · {outcome(lastBall)}
      </span>}
    </div>
    <button className="verify-admin" onClick={() => run('adminAccess')} disabled={!!busy}>
      <ShieldCheck size={17} aria-hidden="true" />{busy === 'adminAccess' ? 'Checking…' : 'Verify admin access'}
    </button>
  </section>
}
