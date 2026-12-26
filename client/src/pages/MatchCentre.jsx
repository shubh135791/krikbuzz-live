import { useCallback, useRef, useState } from 'react'
import ChatPanel from '../components/ChatPanel.jsx'
import AskPanel from '../components/AskPanel.jsx'
import { Activity, ArrowLeft, ArrowRight, Radio, UserRound } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import Leaderboard from '../components/Leaderboard.jsx'
import PredictionPanel from '../components/PredictionPanel.jsx'
import WicketAlerts from '../components/WicketAlerts.jsx'
import Brand from '../components/Brand.jsx'
import { useMatch } from '../hooks/useMatch.js'
import { useInningsSummaries } from '../hooks/useInningsSummaries.js'
import './match-centre.css'

const statuses = {
  live: 'Live',
  'caught-up': 'Caught up',
  reconnecting: 'Reconnecting',
  offline: 'Offline',
  stale: 'Feed unavailable',
}
const dismissals = {
  bowled: 'Bowled',
  caught: 'Caught',
  lbw: 'LBW',
  stumped: 'Stumped',
  hit_wicket: 'Hit wicket',
  run_out: 'Run out',
}
const rate = number => number == null ? '—' : number.toFixed(2)

function MatchHeader({ landing }) {
  return <header className="match-header">
    <div className="match-shell match-header-inner">
      <Brand />
      <nav aria-label="Main navigation">
        {!landing && <Link to="/" className="match-home"><ArrowLeft size={15} aria-hidden="true" /> Matches</Link>}
        <Link to="/status" className="match-system" aria-label="System status"><Activity size={17} aria-hidden="true" /> <span>System status</span></Link>
        <Link to="/account" className="match-account"><UserRound size={16} aria-hidden="true" /> Account</Link>
      </nav>
    </div>
  </header>
}

function FeedStatus({ status }) {
  return <span className="match-feed-status" data-phase={status}>
    <Radio size={15} aria-hidden="true" /> {statuses[status]}
  </span>
}

function TeamBadge({ team, index }) {
  return <span className="match-team-badge" data-team={index} aria-hidden="true">
    {team.name.split(/\s+/).slice(0, 2).map(word => word[0]).join('')}
  </span>
}

function MatchHero({ match, status, landing }) {
  const { id, score } = match
  return <section className="match-hero" aria-labelledby="match-title">
    <div className="match-hero-content">
      <div className="match-hero-meta"><span>Demo match · {score.maxOvers} {score.maxOvers === 1 ? 'over' : 'overs'}</span><FeedStatus status={status} /></div>
      <h1 id="match-title">
        <span className="match-title-team">{score.teams[0].name}</span>{' '}
        <span className="match-title-vs">vs</span>{' '}
        <span className="match-title-team">{score.teams[1].name}</span>
      </h1>
      <div className="match-hero-teams">
        {score.teams.map((team, index) => {
          const innings = score.innings.find(item => item.battingTeamId === team.id)
          return <div className="match-team" key={team.id}>
            <TeamBadge team={team} index={index} />
            <div>
              <span className="match-team-name">{team.name}</span>
              <strong>{innings ? innings.runs + '/' + innings.wickets : 'Yet to bat'}</strong>
              {innings && <span className="match-team-overs">{innings.overs} ov</span>}
            </div>
          </div>
        })}
      </div>
      {landing && <Link className="match-watch" to={'/match/' + encodeURIComponent(id)}>
        Watch live match <ArrowRight size={17} aria-hidden="true" />
      </Link>}
    </div>
  </section>
}

function matchSummary(score, innings) {
  if (score.result?.type === 'tie') return 'Match tied'
  if (score.result) {
    const { winnerTeamId, margin, unit } = score.result
    const winner = score.teams.find(team => team.id === winnerTeamId)
    return winner.name + ' won by ' + margin + ' ' + (margin === 1 ? unit.slice(0, -1) : unit)
  }
  if (innings.target !== null) {
    return innings.runsNeeded + ' runs needed from ' + innings.ballsRemaining + ' balls'
  }
  return score.teams.find(team => team.id === innings.battingTeamId).name + ' batting'
}

function ScoreStrip({ match, status, latestLive }) {
  const { score } = match
  const innings = score.innings.at(-1)
  const stale = status === 'reconnecting' || status === 'stale' || status === 'offline'
  const effect = latestLive?.dismissal ? 'wicket' : latestLive?.boundary ? 'boundary' : undefined
  return <section className="match-strip" aria-label="Current score" data-seq={match.seq}>
    {effect && <span key={latestLive.seq} data-effect={effect} className="match-score-effect" aria-hidden="true" />}
    <div className="match-strip-score">
      <strong>{innings.runs}/{innings.wickets}</strong><span>{innings.overs} / {score.maxOvers} ov</span>
    </div>
    <div className="match-strip-context">
      <p>{matchSummary(score, innings)}</p>
      <span>{stale ? 'Score may be out of date' : score.result ? 'Final score' : 'Innings ' + score.innings.length}
        {' · CRR '}{rate(innings.runRate)}
      </span>
    </div>
  </section>
}

function outcome(ball) {
  const terms = []
  if (ball.dismissal) terms.push(dismissals[ball.dismissal.kind])
  if (ball.boundary === 4) terms.push('Four')
  if (ball.boundary === 6) terms.push('Six')
  const extras = [[ball.extras.wide, 'wide'], [ball.extras.noBall, 'no-ball'],
    [ball.extras.bye, 'bye'], [ball.extras.legBye, 'leg bye']]
  for (const [count, label] of extras) {
    if (count) terms.push(count + ' ' + label + (count > 1 ? 's' : ''))
  }
  if (ball.batRuns > 0 && !ball.boundary) terms.push(ball.batRuns + (ball.batRuns === 1 ? ' run' : ' runs'))
  return terms.join(' · ') || 'Dot ball'
}

function BallChip({ ball }) {
  let label = ball.runs || '·'
  if (ball.extras.wide) label = ball.runs > 1 ? ball.runs + 'Wd' : 'Wd'
  if (ball.extras.noBall) label = ball.runs > 1 ? ball.runs + 'Nb' : 'Nb'
  if (ball.dismissal) label = ball.runs ? 'W+' + ball.runs : 'W'
  const kind = ball.dismissal ? 'wicket' : ball.boundary ? 'boundary' : ball.legal ? 'legal' : 'extra'
  return <span className="match-ball-chip" data-kind={kind} title={outcome(ball)}>
    <span aria-hidden="true">{label}</span><span className="sr-only">{outcome(ball)}</span>
  </span>
}

function LiveDetails({ score, balls, playerName }) {
  const innings = score.innings.at(-1)
  const latest = balls.at(-1)
  const currentBowler = innings.currentBowlerId ?? innings.previousOverBowlerId
  return <section className="match-card match-live-details" aria-labelledby="match-details">
    <h2 id="match-details">Match details</h2>
    <dl className="match-details-grid">
      {innings.target !== null && <div><dt>Target</dt><dd>{innings.target}</dd></div>}
      {innings.target !== null && !score.result && <div><dt>Required rate</dt><dd>{rate(innings.requiredRate)}</dd></div>}
      {!score.result && <div><dt>Balls remaining</dt><dd>{innings.ballsRemaining}</dd></div>}
      <div><dt>Extras</dt><dd>{innings.extras.total}</dd></div>
    </dl>
    {!score.result && <div className="match-players">
      <div><span>On strike</span><strong>{playerName(innings.strikerId)}</strong></div>
      <div><span>{innings.currentBowlerId ? 'Bowling' : 'Last bowler'}</span><strong>{playerName(currentBowler)}</strong></div>
    </div>}
    {latest && <div className="match-recent">
      <h3>Recent balls</h3>
      <ol aria-label="Recent deliveries, oldest first">
        {balls.slice(-6).map(ball => <li key={ball.seq}><BallChip ball={ball} /></li>)}
      </ol>
    </div>}
  </section>
}

function BallFeed({ balls, playerName, teams, innings }) {
  const groups = []
  for (const ball of balls) {
    let group = groups.at(-1)
    if (group?.over !== ball.over || group.innings !== ball.innings) {
      group = { over: ball.over, innings: ball.innings, legal: 0, runs: 0, deliveries: [] }
      groups.push(group)
    }
    const number = (ball.over - 1) + '.' + (group.legal + 1)
    group.deliveries.push({ ball, number })
    if (ball.legal) group.legal++
    group.runs += ball.runs
  }

  return <section className="match-card match-timeline" aria-labelledby="match-feed">
    <div className="match-card-heading"><h2 id="match-feed">Ball by ball</h2><span>Latest first</span></div>
    {groups.length === 0 && <p className="match-empty">Waiting for the first delivery.</p>}
    {groups.reverse().map(group => {
      const team = teams.find(item => item.id === innings[group.innings - 1]?.battingTeamId)
      return <section key={group.innings + '-' + group.over} className="match-over">
        <h3><span>Over {group.over} <small>· {team?.name}</small></span>
          <span>{group.runs} {group.runs === 1 ? 'run' : 'runs'}</span></h3>
        <ol>
          {group.deliveries.reverse().map(({ ball, number }) => <li key={ball.seq} data-delivery={ball.seq}>
            <div className="match-delivery-number">{number}<BallChip ball={ball} /></div>
            <div>
              <p><strong>{playerName(ball.bowlerId)}</strong> to <strong>{playerName(ball.strikerId)}</strong></p>
              <p className="match-commentary">{ball.commentary
                ? <><strong>AI commentary</strong> · {ball.commentary}</>
                : outcome(ball)}</p>
            </div>
          </li>)}
        </ol>
      </section>
    })}
  </section>
}

function PlayerTable({ heading, columns, children }) {
  return <table className="match-player-table">
    <caption>{heading}</caption>
    <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
    <tbody>{children}</tbody>
  </table>
}

function InningsCard({ innings, playerName }) {
  return <>
    <PlayerTable heading="Batting" columns={['Batter', 'Runs', 'Balls', '4s', '6s', 'SR']}>
      {innings.batting.map(row => <tr key={row.playerId}>
        <th scope="row">{playerName(row.playerId)}
          {row.dismissal && <small>{dismissals[row.dismissal.kind]}</small>}
        </th>
        <td>{row.runs}</td><td>{row.balls}</td><td>{row.fours}</td><td>{row.sixes}</td><td>{rate(row.strikeRate)}</td>
      </tr>)}
    </PlayerTable>
    <PlayerTable heading="Bowling" columns={['Bowler', 'Ov', 'Runs', 'Wkts', 'Econ']}>
      {innings.bowling.map(row => <tr key={row.playerId}>
        <th scope="row">{playerName(row.playerId)}</th>
        <td>{row.overs}</td><td>{row.runs}</td><td>{row.wickets}</td><td>{rate(row.economy)}</td>
      </tr>)}
      {!innings.bowling.length && <tr><td colSpan={5}>No deliveries yet.</td></tr>}
    </PlayerTable>
  </>
}

function InningsRecap({ summary, placeholder }) {
  if (!summary?.recap) return <p className="match-innings-status" role="status">
    {summary ? 'Preparing the innings summary…' : placeholder}
  </p>
  return <div className="match-innings-recap">
    <h4>{summary.recap.source === 'ai' ? 'AI innings summary' : 'Innings summary'}</h4>
    <p>{summary.recap.text}</p>
    <ul aria-label="Innings highlights">
      {summary.recap.highlights.map(highlight => <li key={highlight}>{highlight}</li>)}
    </ul>
  </div>
}

function Scorecard({ match, playerName, live, summaryRevision }) {
  const { score } = match
  const { current, previous, loaded, error, retry } = useInningsSummaries(match, live, summaryRevision)
  const teamName = id => score.teams.find(team => team.id === id)?.name
  const active = score.innings.at(-1)
  const first = score.innings.length > 1 ? score.innings[0] : null
  const activeNumber = score.innings.length
  const placeholder = error ? 'Innings summary could not be loaded.'
    : loaded ? 'No innings summary was recorded.' : 'Loading innings summary…'
  return <section className="match-card match-scorecard" aria-labelledby="match-scorecard">
    <h2 id="match-scorecard">Player scorecard</h2>
    {error && <button className="match-action" disabled={!live} onClick={retry}>Retry summaries</button>}
    <h3>{teamName(active.battingTeamId)} · Innings {activeNumber}</h3>
    {active.endReason && <InningsRecap summary={current.find(item => item.innings === activeNumber)} placeholder={placeholder} />}
    <InningsCard innings={active} playerName={playerName} />
    {first && <details>
      <summary>{teamName(first.battingTeamId)} · Innings 1</summary>
      <InningsRecap summary={current.find(item => item.innings === 1)} placeholder={placeholder} />
      <InningsCard innings={first} playerName={playerName} />
    </details>}
    {previous.length > 0 && <details>
      <summary>Previous round summaries</summary>
      {previous.map(item => <div key={item.seq}>
        <h3>{item.team} · Innings {item.innings}</h3>
        <InningsRecap summary={item} />
      </div>)}
    </details>}
  </section>
}

const stateText = {
  loading: 'Loading match…',
  empty: 'Match not found.',
  error: 'Could not load match data.',
  offline: 'You are offline and this scorecard has not been saved on this device yet.',
}

export default function MatchCentre({ matchId, landing = false }) {
  const [params, setParams] = useSearchParams()
  const view = params.get('view')
  const tab = !landing && (view === 'chat' || view === 'ask') ? view : 'score'
  const [openedChat, setOpenedChat] = useState(tab === 'chat')
  const [openedAsk, setOpenedAsk] = useState(tab === 'ask')
  function selectView(next) {
    if (next === 'chat') setOpenedChat(true)
    if (next === 'ask') setOpenedAsk(true)
    setParams(previous => {
      const query = new URLSearchParams(previous)
      if (next === 'score') query.delete('view')
      else query.set('view', next)
      return query
    }, { replace: true })
  }
  const chatListener = useRef(null)
  const onChat = useCallback(message => chatListener.current?.(message), [])
  const [summaryRevision, setSummaryRevision] = useState(0)
  const onInningsSummary = useCallback(() => setSummaryRevision(value => value + 1), [])
  const { match, balls, status, latestLive, leaderboardSeq, savedAt, announcement, retry } = useMatch(
    matchId, !landing, landing ? undefined : onChat, landing ? undefined : onInningsSummary,
  )
  const live = status === 'live' || status === 'caught-up'
  const players = match ? new Map(match.score.teams.flatMap(team => team.players.map(player => [player.id, player.name]))) : null
  const playerName = id => players.get(id) ?? '—'

  return <div className="match-site">
    <title>{(landing ? 'Matches' : 'Match Centre') + ' | Krikbuzz Live'}</title>
    <a className="match-skip" href="#match-content">Skip to match content</a>
    <MatchHeader landing={landing} />
    <main id="match-content" className="match-shell match-main" tabIndex={-1}>
      <p className="sr-only" role="status" aria-atomic="true">{announcement}</p>
      {!match ? <section className="match-card match-state">
        <h1>{landing ? 'Matches' : 'Match centre'}</h1>
        <p role="status">{stateText[status]}</p>
        {status === 'error' && <button className="match-action" onClick={retry}>Try again</button>}
        {status === 'empty' && !landing && <Link className="match-action" to="/">Browse matches</Link>}
      </section> : <>
        <MatchHero match={match} status={status} landing={landing} />
        {!landing && <ScoreStrip match={match} status={status} latestLive={latestLive} />}
        {!landing && <WicketAlerts matchId={matchId} offline={status === 'offline'} />}
        {status === 'stale' && <div className="match-error">
          Live updates are unavailable. <button className="match-action" onClick={retry}>Reload score</button>
        </div>}
        {!live && savedAt && <p className="match-error">
          {status === 'offline' ? 'You are offline. Showing the last received score. ' : ''}
          Last updated <time dateTime={new Date(savedAt).toISOString()}>
            {new Date(savedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
          </time>.
        </p>}
        {!landing && <nav className="match-views" aria-label="Match views">
          <button aria-pressed={tab === 'score'} onClick={() => selectView('score')}>Scorecard</button>
          <button aria-pressed={tab === 'chat'} onClick={() => selectView('chat')}>Fan chat</button>
          <button aria-pressed={tab === 'ask'} onClick={() => selectView('ask')}>Ask the match</button>
        </nav>}
        {(openedChat || tab === 'chat') && <div hidden={tab !== 'chat'}>
          <ChatPanel matchId={matchId} live={live}
            visible={tab === 'chat'} listener={chatListener} />
        </div>}
        {(openedAsk || tab === 'ask') && <div hidden={tab !== 'ask'}>
          <AskPanel key={matchId} matchId={matchId} roundId={match.roundId} offline={status === 'offline'} visible={tab === 'ask'} />
        </div>}
        {!landing && <div className="match-grid" hidden={tab !== 'score'}>
          <LiveDetails score={match.score} balls={balls} playerName={playerName} />
          <PredictionPanel match={match} status={status} updateSeq={leaderboardSeq} />
          <Leaderboard match={match} status={status} updateSeq={leaderboardSeq} />
          <BallFeed balls={balls} teams={match.score.teams} innings={match.score.innings} playerName={playerName} />
          <Scorecard match={match} playerName={playerName} live={live} summaryRevision={summaryRevision} />
        </div>}
      </>}
    </main>
  </div>
}
