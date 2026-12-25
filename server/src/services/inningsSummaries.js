import { InningsSummary, publicInningsSummary } from '../models/InningsSummary.js'
import { Match, Round } from '../models/Match.js'

const count = (amount, unit, plural = unit + 's') => amount + ' ' + (amount === 1 ? unit : plural)

function inningsSnapshot(innings, teams, lastBall) {
  const { battingTeamId, runs, wickets, overs, endReason, batting, bowling, extras } = innings
  const team = teams.find(item => item.id === battingTeamId).name
  const players = new Map(teams.flatMap(item => item.players.map(player => [player.id, player.name])))
  const facts = []
  const topRuns = Math.max(0, ...batting.map(batter => batter.runs))
  if (topRuns > 0) {
    const leaders = batting.filter(batter => batter.runs === topRuns)
    const names = leaders.map(batter => players.get(batter.playerId)).join(', ')
    const text = leaders.length === 1 ? names + ' top-scored with ' + count(topRuns, 'run')
      : names + ' shared the top score with ' + count(topRuns, 'run') + ' each'
    facts.push({ id: 'batting', text: text + '.' })
  }

  const bestBowler = [...bowling].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0]
  if (bestBowler) {
    const name = players.get(bestBowler.playerId)
    facts.push({ id: 'bowling', text: name + ' took ' + count(bestBowler.wickets, 'wicket') +
      ' for ' + count(bestBowler.runs, 'run') + '.' })
  }

  facts.push(
    { id: 'final-over', text: 'The batting side scored ' + count(lastBall.overResult.runs, 'run') +
      ' in over ' + lastBall.over + '.' },
    { id: 'extras', text: 'Extras contributed ' + count(extras.total, 'run') + '.' },
    { id: 'boundaries', text: 'The batters hit ' + count(batting.reduce((total, row) =>
      total + row.fours + row.sixes, 0), 'boundary', 'boundaries') + '.' },
  )
  return { team, runs, wickets, overs, endReason, facts }
}

export async function queueInningsSummary(ball, innings, teams, session, dueAt) {
  const { matchId, roundId, innings: number, seq } = ball
  await new InningsSummary({
    matchId, roundId, innings: number, seq,
    snapshot: inningsSnapshot(innings, teams, ball), dueAt,
  }).save({ session })
}

export async function listInningsSummaries(matchId, roundId) {
  const match = await Match.findById(matchId).select('roundId').lean()
  if (!match) return null
  let roundIds
  if (roundId) {
    if (!await Round.exists({ _id: roundId, matchId })) return null
    roundIds = [roundId]
  } else {
    // Anchor the previous round to the same current round as the match read.
    const current = await Round.findById(match.roundId).select('firstSeq').lean()
    const previous = current && await Round.findOne({ matchId, firstSeq: { $lt: current.firstSeq } })
      .sort({ firstSeq: -1 }).select('_id').lean()
    roundIds = previous ? [match.roundId, previous._id] : [match.roundId]
  }
  const summaries = await InningsSummary.find({ matchId, roundId: { $in: roundIds } })
    .sort({ seq: 1 }).lean()
  return summaries.map(publicInningsSummary)
}
