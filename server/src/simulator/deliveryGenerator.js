import { createMatch } from '../services/scoring.js'

function selectBowler(teams, innings) {
  if (innings.currentBowlerId) return innings.currentBowlerId

  const team = teams.find(team => team.id === innings.bowlingTeamId)
  const bowlers = team.players.slice(-5)
  const over = Math.floor(innings.legalBalls / 6)
  const selected = bowlers[over % bowlers.length]
  // A restored game may have used a different rotation in the previous over.
  if (selected.id === innings.previousOverBowlerId) return bowlers[(over + 1) % bowlers.length].id
  return selected.id
}

function wicket(innings, random) {
  const kinds = ['caught', 'caught', 'bowled', 'lbw', 'run_out', 'stumped']
  const kind = innings.freeHit ? 'run_out' : kinds[Math.floor(random() * kinds.length)]
  return { kind, batterId: innings.strikerId }
}

// The draw is injectable so tests can play a whole game with known outcomes.
export function generateDelivery(score, random = Math.random) {
  const { teams, maxOvers } = score
  const current = score.result ? createMatch({ teams, maxOvers }) : score
  const innings = current.innings.at(-1)
  const bowlerId = selectBowler(teams, innings)
  const roll = random() * 100

  if (roll < 30) return { bowlerId }
  if (roll < 62) return { bowlerId, batRuns: 1 }
  if (roll < 74) return { bowlerId, batRuns: Math.min(2, innings.runsNeeded ?? 2) }
  if (roll < 76) return { bowlerId, batRuns: Math.min(3, innings.runsNeeded ?? 3) }
  if (roll < 88) return { bowlerId, batRuns: 4, boundary: 4 }
  if (roll < 93) return { bowlerId, batRuns: 6, boundary: 6 }
  if (roll < 97) return { bowlerId, dismissal: wicket(innings, random) }
  if (roll < 99) return { bowlerId, wide: 1 }
  return { bowlerId, noBall: 1 }
}
