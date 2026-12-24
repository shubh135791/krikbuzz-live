import { Ball } from '../models/Ball.js'
import { Match } from '../models/Match.js'
import { classifyQuestion, questionScope, subjectMatches } from './askIntent.js'

const unsupported = { status: 'unsupported', answer: 'I can answer questions about recorded match stats. Try asking about runs, wickets, sixes, bowling figures, the target, or the required run rate.' }
const unavailable = answer => ({ status: 'unavailable', answer })
const answered = answer => ({ status: 'answered', answer })
const count = (n, word, plural = word + 's') => n + ' ' + (n === 1 ? word : plural)

function matchingRoster(teams, subject) {
  const matches = []
  for (const team of teams) {
    if ([team.name, team.id].some(name => subjectMatches(name, subject))) matches.push({ team })
    for (const player of team.players) {
      if (subjectMatches(player.name, subject)) matches.push({ team, player })
    }
  }
  return matches
}

function scoreLeaders(rows, names) {
  const highest = Math.max(0, ...rows.map(row => row.runs))
  if (highest === 0) return unavailable('No batter has scored a run in the selected innings yet.')
  const leaders = rows.filter(row => row.runs === highest).map(row => names.get(row.playerId))
  return answered(leaders.length === 1
    ? leaders[0] + ' leads with ' + count(highest, 'run') + '.'
    : leaders.join(', ') + ' share the lead with ' + count(highest, 'run') + ' each.')
}

function wicketLeaders(rows, names) {
  const highest = Math.max(0, ...rows.map(row => row.wickets))
  if (highest === 0) return unavailable('No bowler has taken a wicket in that selection yet.')
  const leaders = rows.filter(row => row.wickets === highest).map(row => names.get(row.playerId))
  return answered(leaders.length === 1
    ? leaders[0] + ' leads with ' + count(highest, 'wicket') + '.'
    : leaders.join(', ') + ' share the lead with ' + count(highest, 'wicket') + ' each.')
}

function performerChoices(innings, team) {
  const scope = (team ? ' for ' + team.name : '') + (innings === null ? '' : ' in innings ' + innings)
  return {
    status: 'clarify',
    answer: 'Do you mean the top scorer or the top wicket taker?',
    choices: [
      { label: 'Top scorer', question: 'Top scorer' + scope },
      { label: 'Top wicket taker', question: 'Top wicket taker' + scope },
    ],
  }
}

async function overAnswer(match, entry, over) {
  const { number } = entry
  if (over !== null && (!Number.isSafeInteger(over) || over < 1 || over > match.score.maxOvers)) {
    return unavailable('That over is outside this match. Choose an over from 1 to ' + match.score.maxOvers + '.')
  }
  const [total] = await Ball.aggregate([
    { $match: { matchId: match._id, roundId: match.roundId, innings: number, ...(over !== null && { over }), seq: { $lte: match.seq } } },
    { $group: { _id: '$over', runs: { $sum: '$runs' }, legalBalls: { $sum: { $cond: ['$legal', 1, 0] } } } },
    { $sort: { _id: -1 } },
    { $limit: 1 },
  ])
  if (!total) return unavailable(over === null ? 'This innings has no recorded deliveries yet.'
    : 'Over ' + over + ' of innings ' + number + ' has no recorded deliveries yet.')
  const label = 'Over ' + total._id + ' of innings ' + number
  return answered(label + ' has ' + count(total.runs, 'run') + ' including extras, from ' + count(total.legalBalls, 'legal ball') + '.')
}

async function compose(match, intent, scope) {
  const { score } = match
  const { teams } = score
  const names = new Map(teams.flatMap(team => team.players.map(player => [player.id, player.name])))
  const roster = intent.subject ? matchingRoster(teams, intent.subject) : []
  if (intent.subject && roster.length !== 1) return unavailable(roster.length
    ? 'That name matches more than one entry in this round. Use the full player or team name.'
    : 'I could not find that player or team in this round.')
  const { player, team } = roster[0] ?? {}
  const entries = score.innings.map((innings, i) => ({ innings, number: i + 1 }))
  if (scope.innings !== null && !entries.some(entry => entry.number === scope.innings)) {
    return unavailable('That innings has no scorecard in this round yet.')
  }
  if (scope.over !== null && intent.intent !== 'overRuns') return unsupported
  if (player && ['topPerformer', 'topScorer', 'topWicketTaker', 'overRuns', 'target', 'requiredRate'].includes(intent.intent)) return unsupported
  if (intent.intent === 'topPerformer') return performerChoices(scope.innings, team)

  const bowlingQuestion = ['bowling', 'topWicketTaker'].includes(intent.intent) || (intent.intent === 'wickets' && player)
  const eligible = entries.filter(({ innings, number }) => (scope.innings === null || scope.innings === number) &&
    (!team || team.id === (bowlingQuestion ? innings.bowlingTeamId : innings.battingTeamId)))
  const entry = eligible.at(-1)
  if (!entry) return unavailable('There is no recorded innings for that selection.')
  if (!eligible.some(({ innings }) => innings.bowling.length) && !['target', 'requiredRate'].includes(intent.intent)) {
    return unavailable('No deliveries have been recorded for that selection yet.')
  }

  const { innings, number } = entry
  const teamName = teams.find(team => team.id === innings.battingTeamId)?.name
  const batting = eligible.flatMap(({ innings }) => innings.batting)
  switch (intent.intent) {
    case 'topScorer':
      return scoreLeaders(batting, names)
    case 'topWicketTaker':
      return wicketLeaders(eligible.flatMap(({ innings }) => innings.bowling), names)
    case 'runs':
    case 'sixes': {
      if (player) {
        const row = batting.find(row => row.playerId === player.id)
        if (!row) return unavailable(player.name + ' has no recorded batting figures for that selection yet.')
        return intent.intent === 'runs'
          ? answered(player.name + ' has ' + count(row.runs, 'run') + ' off ' + count(row.balls, 'ball') + '.')
          : answered(player.name + ' has hit ' + count(row.sixes, 'six', 'sixes') + '.')
      }
      if (intent.intent === 'runs') return answered(teamName + ' are ' + innings.runs + '/' + innings.wickets + ' after ' + innings.overs + ' overs in innings ' + number + '.')
      const sixes = batting.reduce((sum, row) => sum + row.sixes, 0)
      return answered(count(sixes, 'six', 'sixes') + ' hit in ' + (team ? team.name + '’s innings' : scope.innings ? 'innings ' + number : 'this round') + '.')
    }
    case 'wickets':
      if (!player) return answered(teamName + ' have lost ' + count(innings.wickets, 'wicket') + ' in innings ' + number + '.')
      break
    case 'bowling':
      break
    case 'overRuns':
      return overAnswer(match, entry, scope.over)
    case 'target':
      return innings.target == null
        ? unavailable('The target becomes available when the chase starts.')
        : answered(teamName + '’s target is ' + count(innings.target, 'run') + '.')
    case 'requiredRate':
      if (innings.target == null) return unavailable('The required run rate becomes available when the chase starts.')
      if (innings.endReason || innings.requiredRate == null) return unavailable('The chase has ended. There is no active required run rate.')
      return answered(teamName + ' need ' + count(innings.runsNeeded, 'run') + ' from ' + count(innings.ballsRemaining, 'ball') +
        ' at ' + innings.requiredRate.toFixed(2) + ' runs per over.')
    default:
      return unsupported
  }

  const bowler = innings.bowling.find(row => row.playerId === (player?.id ?? innings.currentBowlerId ?? innings.previousOverBowlerId))
  if (!bowler) return unavailable('There are no recorded bowling figures for that selection yet.')
  const name = names.get(bowler.playerId)
  if (intent.intent === 'wickets') return answered(name + ' has taken ' + count(bowler.wickets, 'wicket') + '.')
  return answered(name + ' has ' + count(bowler.wickets, 'wicket') + ' for ' + count(bowler.runs, 'run') +
    ' from ' + bowler.overs + ' overs' + (bowler.economy == null ? '.' : ', at an economy of ' + bowler.economy.toFixed(2) + '.'))
}

export async function askMatch(matchId, question, classify) {
  const match = await Match.findById(matchId).select('roundId seq score').lean()
  if (!match) return null
  const intent = await classifyQuestion(question, classify)
  const result = intent.intent === 'unsupported' ? unsupported : await compose(match, intent, questionScope(question))
  return { ...result, seq: match.seq, roundId: match.roundId }
}
