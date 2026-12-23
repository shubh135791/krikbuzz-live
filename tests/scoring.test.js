import { describe, expect, it } from 'vitest'
import { applyDelivery, createMatch, replayMatch } from '../server/src/services/scoring.js'
import { demoMatchOptions } from '../server/src/data/demo-match.js'
import { deliveriesTo84For2 } from './fixtures/scoring.js'

const openingBowler = 'tides-11'
const chaseBowler = 'falcons-11'
const ball = (input = {}) => ({ bowlerId: openingBowler, ...input })
const chaseBall = (input = {}) => ({ bowlerId: chaseBowler, ...input })
const active = match => match.innings.at(-1)
const shortMatch = { ...demoMatchOptions, maxOvers: 1 }
const firstOver = [ball({ batRuns: 4, boundary: 4 }), ...Array.from({ length: 5 }, () => ball())]

describe('cricket scoring engine', () => {
  it('replays the required 84/2 checkpoint and distinguishes a wide from a legal dot', () => {
    const match = replayMatch(demoMatchOptions, deliveriesTo84For2)
    expect(active(match)).toMatchObject({ runs: 84, wickets: 2, legalBalls: 63, overs: '10.3', runRate: 8 })
    const wide = { bowlerId: 'tides-10', wide: 1 }
    const dot = { bowlerId: 'tides-10' }
    const afterWide = applyDelivery(match, wide)
    expect(active(afterWide)).toMatchObject({ runs: 85, legalBalls: 63, overs: '10.3', runRate: 8.1 })
    const afterDot = applyDelivery(afterWide, dot)
    expect(active(afterDot)).toMatchObject({ runs: 85, wickets: 2, legalBalls: 64, overs: '10.4', runRate: 7.97 })
    expect(afterDot).toEqual(replayMatch(demoMatchOptions, [...deliveriesTo84For2, wide, dot]))
    expect(applyDelivery(JSON.parse(JSON.stringify(afterWide)), dot)).toEqual(afterDot)
    expect(active(match).runs).toBe(84)
  })

  it('accounts for dots, singles, doubles, triples and boundaries in player figures', () => {
    const match = replayMatch(demoMatchOptions, [
      ball({ batRuns: 1 }), ball({ batRuns: 2 }), ball({ batRuns: 3 }),
      ball({ batRuns: 4, boundary: 4 }), ball(), ball({ batRuns: 6, boundary: 6 }),
    ])
    const score = active(match)
    expect(score).toMatchObject({ runs: 16, wickets: 0, overs: '1.0', strikerId: 'falcons-2', nonStrikerId: 'falcons-1' })
    expect(score.batting[0]).toMatchObject({ playerId: 'falcons-1', runs: 11, balls: 4, fours: 1, sixes: 1, strikeRate: 275 })
    expect(score.batting[1]).toMatchObject({ playerId: 'falcons-2', runs: 5, balls: 2, strikeRate: 250 })
    expect(score.bowling).toEqual([{ playerId: openingBowler, runs: 16, wickets: 0, legalBalls: 6, overs: '1.0', economy: 16 }])
    expect(() => applyDelivery(match, ball())).toThrow(/consecutive/)
    const next = applyDelivery(match, { bowlerId: 'tides-10' })
    expect(active(next).bowling[1]).toMatchObject({ playerId: 'tides-10', overs: '0.1' })
  })

  it('swaps ends for both an odd run and the completion of an over', () => {
    const match = replayMatch(demoMatchOptions, [
      ...Array.from({ length: 5 }, () => ball()), ball({ batRuns: 1 }),
    ])
    expect(active(match).strikerId).toBe('falcons-1')
    expect(active(match).nonStrikerId).toBe('falcons-2')
  })

  it('scores wides and no-balls without advancing legal balls and allocates byes correctly', () => {
    const initial = createMatch(demoMatchOptions)
    expect(active(initial)).toMatchObject({ overs: '0.0', runs: 0, runRate: null, ballsRemaining: 120 })
    const wide = applyDelivery(initial, ball({ wide: 1 }))
    expect(active(wide)).toMatchObject({ overs: '0.0', runs: 1, runRate: null, strikerId: 'falcons-1' })
    expect(active(wide).bowling[0].economy).toBeNull()
    expect(() => applyDelivery(wide, { bowlerId: 'tides-10' })).toThrow(/during an over/)
    const match = [ball({ noBall: 1, batRuns: 4, boundary: 4 }), ball({ wide: 2 }),
      ball({ bye: 1 }), ball({ legBye: 2 })].reduce(applyDelivery, wide)
    const score = active(match)
    expect(score).toMatchObject({ runs: 11, overs: '0.2', legalBalls: 2, strikerId: 'falcons-1', freeHit: false })
    expect(score.extras).toEqual({ total: 7, wide: 3, noBall: 1, bye: 1, legBye: 2 })
    expect(score.batting[0]).toMatchObject({ runs: 4, balls: 2, fours: 1 })
    expect(score.batting[1]).toMatchObject({ runs: 0, balls: 1 })
    expect(score.bowling[0]).toMatchObject({ runs: 8, economy: 24 })
  })

  it('keeps a free hit after a wide and clears it on the next legal delivery', () => {
    const match = replayMatch(demoMatchOptions, [ball({ noBall: 1, bye: 1 }), ball({ wide: 1 })])
    expect(active(match)).toMatchObject({ runs: 3, legalBalls: 0, freeHit: true, strikerId: 'falcons-2' })
    const caught = ball({ dismissal: { kind: 'caught', batterId: 'falcons-2' } })
    expect(() => applyDelivery(match, caught)).toThrow(/free hit/)
    const afterDot = applyDelivery(match, ball())
    expect(active(afterDot).freeHit).toBe(false)
    expect(active(applyDelivery(afterDot, caught)).wickets).toBe(1)
  })

  it('scores a stumping on a wide and a run-out on a no-ball with the correct wicket credits', () => {
    const match = replayMatch(demoMatchOptions, [
      ball({ wide: 1, dismissal: { kind: 'stumped', batterId: 'falcons-1' } }),
      ball({ noBall: 1, batRuns: 1, dismissal: { kind: 'run_out', batterId: 'falcons-2', end: 'non_striker' } }),
    ])
    const score = active(match)
    expect(score).toMatchObject({ runs: 3, wickets: 2, overs: '0.0', strikerId: 'falcons-3', nonStrikerId: 'falcons-4' })
    expect(score.batting[0]).toMatchObject({ balls: 0, dismissal: { kind: 'stumped', bowlerId: openingBowler } })
    expect(score.batting[1].dismissal).toEqual({ kind: 'run_out', bowlerId: null })
    expect(score.bowling[0]).toMatchObject({ runs: 3, wickets: 1 })
  })

  it('distinguishes all-run fours from boundaries', () => {
    const match = applyDelivery(createMatch(demoMatchOptions), ball({ batRuns: 4 }))
    expect(active(match).batting[0]).toMatchObject({ runs: 4, fours: 0 })
  })

  it.each([
    [ball({ wide: 1, batRuns: 2 }), /wide/],
    [ball({ wide: 1, noBall: 1 }), /wide/],
    [ball({ bye: 1, legBye: 1 }), /mutually exclusive/],
    [ball({ batRuns: 2, bye: 1 }), /mutually exclusive/],
    [ball({ batRuns: 5, boundary: 4 }), /boundary/],
    [ball({ batRuns: -1 }), /batRuns/],
    [ball({ noBall: 1, dismissal: { kind: 'bowled', batterId: 'falcons-1' } }), /no-ball/],
    [ball({ wide: 1, dismissal: { kind: 'bowled', batterId: 'falcons-1' } }), /wide/],
    [ball({ dismissal: { kind: 'lbw', batterId: 'falcons-2' } }), /striker/],
    [ball({ dismissal: { kind: 'run_out', batterId: 'falcons-3' } }), /at the crease/],
    [{ bowlerId: 'falcons-11' }, /bowling team/],
  ])('rejects an invalid delivery without changing the score', (delivery, message) => {
    const match = createMatch(demoMatchOptions)
    const snapshot = structuredClone(match)
    expect(() => applyDelivery(match, delivery)).toThrow(message)
    expect(match).toEqual(snapshot)
  })

  it('ends the first innings at all out and sets the chase target', () => {
    let match = createMatch(demoMatchOptions)
    for (let index = 0; index < 10; index += 1) {
      const bowlerId = index < 6 ? openingBowler : 'tides-10'
      match = applyDelivery(match, { bowlerId, dismissal: { kind: 'bowled', batterId: active(match).strikerId } })
    }
    expect(match.innings[0]).toMatchObject({ runs: 0, wickets: 10, overs: '1.4', endReason: 'all_out' })
    expect(match.innings[0].batting).toHaveLength(11)
    expect(active(match)).toMatchObject({ target: 1, battingTeamId: 'tides', bowlingTeamId: 'falcons', overs: '0.0', strikerId: 'tides-1' })
  })

  it('opens a chase at the over limit and calculates runs needed and required rate', () => {
    const match = replayMatch(shortMatch, firstOver)
    expect(match.innings[0]).toMatchObject({ runs: 4, overs: '1.0', endReason: 'overs_complete' })
    expect(active(match)).toMatchObject({ target: 5, runsNeeded: 5, ballsRemaining: 6, requiredRate: 5 })
    const afterTwo = [chaseBall(), chaseBall({ batRuns: 2 })].reduce(applyDelivery, match)
    expect(active(afterTwo)).toMatchObject({ runsNeeded: 3, ballsRemaining: 4, requiredRate: 4.5, runRate: 6 })
  })

  it('ends a successful chase on the winning wide even with legal balls remaining', () => {
    const match = replayMatch(shortMatch, [...firstOver, chaseBall({ batRuns: 4, boundary: 4 }), chaseBall({ wide: 1 })])
    expect(active(match)).toMatchObject({ runs: 5, legalBalls: 1, ballsRemaining: 5, runsNeeded: 0, requiredRate: 0, endReason: 'target_reached' })
    expect(match.result).toEqual({ type: 'win', winnerTeamId: 'tides', margin: 10, unit: 'wickets' })
    expect(() => applyDelivery(match, chaseBall())).toThrow(/already ended/)
  })

  it.each([
    [4, { type: 'tie' }, 'overs_complete'],
    [3, { type: 'win', winnerTeamId: 'falcons', margin: 1, unit: 'runs' }, 'overs_complete'],
    [5, { type: 'win', winnerTeamId: 'tides', margin: 10, unit: 'wickets' }, 'target_reached'],
  ])('finishes a chase scoring %i on its last legal delivery', (batRuns, result, endReason) => {
    const match = replayMatch(shortMatch, [...firstOver,
      ...Array.from({ length: 5 }, () => chaseBall()), chaseBall({ batRuns })])
    expect(active(match)).toMatchObject({ ballsRemaining: 0, endReason, overs: '1.0' })
    expect(match.result).toEqual(result)
  })
})
