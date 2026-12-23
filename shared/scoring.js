import { z } from 'zod'

const ballsPerOver = 6
const id = z.string().trim().min(1)
const name = z.string().trim().min(1)

const teamSchema = z.strictObject({
  id,
  name,
  players: z.array(z.strictObject({ id, name })).length(11),
})

const matchSchema = z.strictObject({
  teams: z.tuple([teamSchema, teamSchema]),
  maxOvers: z.int().min(1).max(20).default(20),
})

const runs = z.int().nonnegative().default(0)
const dismissalSchema = z.strictObject({
  kind: z.enum(['bowled', 'caught', 'lbw', 'stumped', 'hit_wicket', 'run_out']),
  batterId: id,
  end: z.enum(['striker', 'non_striker']).optional(),
})

const deliverySchema = z.strictObject({
  bowlerId: id,
  batRuns: runs,
  wide: runs,
  noBall: z.literal(1).optional(),
  bye: runs,
  legBye: runs,
  boundary: z.union([z.literal(4), z.literal(6)]).optional(),
  dismissal: dismissalSchema.optional(),
})

const wideDismissals = new Set(['stumped', 'hit_wicket', 'run_out'])

export function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / ballsPerOver)}.${legalBalls % ballsPerOver}`
}

function rate(runsScored, legalBalls) {
  return legalBalls === 0 ? null : Number((runsScored * ballsPerOver / legalBalls).toFixed(2))
}

function batter(id) {
  return { playerId: id, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: null, dismissal: null }
}

function createInnings(batting, bowling, maxOvers, target = null) {
  const [striker, nonStriker] = batting.players
  const ballsRemaining = maxOvers * ballsPerOver
  return {
    battingTeamId: batting.id,
    bowlingTeamId: bowling.id,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    extras: { total: 0, wide: 0, noBall: 0, bye: 0, legBye: 0 },
    strikerId: striker.id,
    nonStrikerId: nonStriker.id,
    batting: [batter(striker.id), batter(nonStriker.id)],
    bowling: [],
    currentBowlerId: null,
    previousOverBowlerId: null,
    freeHit: false,
    runRate: null,
    target,
    ballsRemaining,
    runsNeeded: target,
    requiredRate: target === null ? null : rate(target, ballsRemaining),
    endReason: null,
  }
}

// The first team bats first. The player's order is the batting order.
export function createMatch(options) {
  const { teams, maxOvers } = matchSchema.parse(options)
  const playerIds = teams.flatMap(team => team.players.map(player => player.id))
  if (teams[0].id === teams[1].id || new Set(playerIds).size !== playerIds.length) {
    throw new Error('Team IDs and player IDs must be unique within the match.')
  }
  return { teams, maxOvers, innings: [createInnings(...teams, maxOvers)], result: null }
}

function validateDelivery(innings, bowlingTeam, delivery) {
  const { bowlerId, batRuns, wide, noBall, bye, legBye, boundary, dismissal } = delivery
  if (!bowlingTeam.players.some(player => player.id === bowlerId)) {
    throw new Error('The bowler must belong to the bowling team.')
  }
  if (innings.currentBowlerId && innings.currentBowlerId !== bowlerId) {
    throw new Error('The bowler cannot change during an over.')
  }
  if (innings.previousOverBowlerId === bowlerId) {
    throw new Error('A bowler cannot bowl consecutive overs.')
  }
  if (wide && (batRuns || noBall || bye || legBye)) {
    throw new Error('A wide cannot also have bat runs or another kind of extra.')
  }
  if ((bye && legBye) || (batRuns && (bye || legBye))) {
    throw new Error('Bat runs, byes and leg-byes are mutually exclusive.')
  }
  if (boundary && boundary !== batRuns) {
    throw new Error('A batting boundary must match the runs scored off the bat.')
  }
  if (!dismissal) return

  const { kind, batterId, end } = dismissal
  if (batterId !== innings.strikerId && batterId !== innings.nonStrikerId) {
    throw new Error('The dismissed batter must be at the crease.')
  }
  if (kind !== 'run_out' && (batterId !== innings.strikerId || end)) {
    throw new Error('This dismissal applies only to the striker.')
  }
  if ((noBall || innings.freeHit) && kind !== 'run_out') {
    throw new Error('Only a run-out is supported on a no-ball or free hit.')
  }
  if (wide && !wideDismissals.has(kind)) {
    throw new Error('This dismissal cannot occur on a wide.')
  }
  if ((kind !== 'run_out' && (batRuns || bye || legBye || wide > 1)) || boundary) {
    throw new Error('These runs cannot be scored with this dismissal.')
  }
}

function swapStrike(innings) {
  const strikerId = innings.strikerId
  innings.strikerId = innings.nonStrikerId
  innings.nonStrikerId = strikerId
}

function recordDismissal(innings, battingTeam, dismissal, bowler, hasBallsLeft) {
  innings.wickets += 1
  const creditedBowlerId = dismissal.kind === 'run_out' ? null : bowler.playerId
  if (creditedBowlerId) bowler.wickets += 1
  const dismissed = innings.batting.find(row => row.playerId === dismissal.batterId)
  dismissed.dismissal = { kind: dismissal.kind, bowlerId: creditedBowlerId }

  // For a run-out, the scorer may specify the vacant end after the attempted run.
  const defaultEnd = innings.strikerId === dismissal.batterId ? 'striker' : 'non_striker'
  const survivor = defaultEnd === 'striker' ? innings.nonStrikerId : innings.strikerId
  const incoming = hasBallsLeft ? battingTeam.players[innings.batting.length] : null
  if (incoming) innings.batting.push(batter(incoming.id))

  const vacantEnd = dismissal.end ?? defaultEnd
  innings.strikerId = vacantEnd === 'striker' ? (incoming?.id ?? null) : survivor
  innings.nonStrikerId = vacantEnd === 'non_striker' ? (incoming?.id ?? null) : survivor
}

function updateRates(innings, bowler) {
  innings.overs = formatOvers(innings.legalBalls)
  innings.runRate = rate(innings.runs, innings.legalBalls)
  bowler.overs = formatOvers(bowler.legalBalls)
  bowler.economy = rate(bowler.runs, bowler.legalBalls)
  if (innings.target !== null) {
    innings.runsNeeded = Math.max(0, innings.target - innings.runs)
    if (innings.runsNeeded === 0) innings.requiredRate = 0
    else if (innings.endReason) innings.requiredRate = null
    else innings.requiredRate = rate(innings.runsNeeded, innings.ballsRemaining)
  }
}

function scoreDelivery(innings, battingTeam, delivery, maxOvers) {
  const { bowlerId, batRuns, wide, noBall = 0, bye, legBye, boundary, dismissal } = delivery
  const legal = !wide && !noBall
  const extras = wide + noBall + bye + legBye
  const deliveryRuns = batRuns + extras
  const striker = innings.batting.find(row => row.playerId === innings.strikerId)
  let bowler = innings.bowling.find(row => row.playerId === bowlerId)
  if (!bowler) {
    bowler = { playerId: bowlerId, runs: 0, wickets: 0, legalBalls: 0, overs: '0.0', economy: null }
    innings.bowling.push(bowler)
  }

  innings.currentBowlerId = bowlerId
  innings.runs += deliveryRuns
  innings.extras.total += extras
  innings.extras.wide += wide
  innings.extras.noBall += noBall
  innings.extras.bye += bye
  innings.extras.legBye += legBye
  bowler.runs += batRuns + wide + noBall
  striker.runs += batRuns
  if (boundary === 4) striker.fours += 1
  if (boundary === 6) striker.sixes += 1

  // Wides never count as balls faced. A no-ball scored off the bat does.
  if (legal || (noBall && batRuns)) striker.balls += 1
  striker.strikeRate = striker.balls ? Number((100 * striker.runs / striker.balls).toFixed(2)) : null

  if (legal) {
    innings.legalBalls += 1
    bowler.legalBalls += 1
    innings.freeHit = false
  } else if (noBall) {
    innings.freeHit = true
  }

  // Penalty runs do not move the batters. Ordinary boundaries have even allowances.
  const runningRuns = batRuns + bye + legBye + Math.max(0, wide - 1)
  if (runningRuns % 2 === 1) swapStrike(innings)

  if (innings.target !== null && innings.runs >= innings.target) {
    if (dismissal) throw new Error('A wicket cannot count after the winning run.')
    innings.endReason = 'target_reached'
  }

  innings.ballsRemaining = maxOvers * ballsPerOver - innings.legalBalls
  if (dismissal) recordDismissal(innings, battingTeam, dismissal, bowler, innings.ballsRemaining > 0)
  if (innings.wickets === battingTeam.players.length - 1) innings.endReason = 'all_out'
  if (!innings.endReason && innings.ballsRemaining === 0) innings.endReason = 'overs_complete'

  if (legal && innings.legalBalls % ballsPerOver === 0) {
    innings.previousOverBowlerId = bowlerId
    innings.currentBowlerId = null
    if (!innings.endReason) swapStrike(innings)
  }
  updateRates(innings, bowler)
}

function matchResult(first, second, battingTeam) {
  if (second.endReason === 'target_reached') {
    const remainingWickets = battingTeam.players.length - 1 - second.wickets
    return { type: 'win', winnerTeamId: second.battingTeamId, margin: remainingWickets, unit: 'wickets' }
  }
  if (first.runs === second.runs) return { type: 'tie' }
  return { type: 'win', winnerTeamId: first.battingTeamId, margin: first.runs - second.runs, unit: 'runs' }
}

// Apply one delivery to a plain JSON snapshot and return a fresh snapshot.
export function applyDelivery(match, input) {
  if (match.result) throw new Error('The match has already ended.')
  const delivery = deliverySchema.parse(input)
  const innings = match.innings.at(-1)
  const batting = match.teams.find(team => team.id === innings.battingTeamId)
  const bowling = match.teams.find(team => team.id === innings.bowlingTeamId)
  validateDelivery(innings, bowling, delivery)

  const next = structuredClone(match)
  const active = next.innings.at(-1)
  scoreDelivery(active, batting, delivery, next.maxOvers)
  if (active.endReason && next.innings.length === 1) {
    next.innings.push(createInnings(bowling, batting, next.maxOvers, active.runs + 1))
  } else if (active.endReason) {
    next.result = matchResult(next.innings[0], active, batting)
  }
  return next
}

export function replayMatch(options, deliveries) {
  return deliveries.reduce(applyDelivery, createMatch(options))
}

export function scoringInput({ bowlerId, batRuns, extras, boundary, dismissal }) {
  const { wide, noBall, bye, legBye } = extras
  const input = { bowlerId, batRuns, wide, bye, legBye }
  if (noBall) input.noBall = noBall
  if (boundary) input.boundary = boundary
  if (dismissal) input.dismissal = dismissal
  return input
}
