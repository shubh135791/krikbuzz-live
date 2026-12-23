import { describe, expect, it } from 'vitest'
import { demoMatchOptions } from '../server/src/data/demo-match.js'
import { applyDelivery, createMatch } from '../server/src/services/scoring.js'
import { generateDelivery } from '../server/src/simulator/deliveryGenerator.js'

const initial = createMatch(demoMatchOptions)
const draw = (score, roll) => generateDelivery(score, () => roll / 100)

describe('demo delivery generation', () => {
  it.each([
    [0, {}], [30, { batRuns: 1 }], [62, { batRuns: 2 }], [74, { batRuns: 3 }],
    [76, { batRuns: 4, boundary: 4 }], [88, { batRuns: 6, boundary: 6 }],
    [97, { wide: 1 }], [99, { noBall: 1 }],
  ])('produces a valid outcome for a draw of %i', (roll, fields) => {
    const delivery = draw(initial, roll)
    expect(delivery).toEqual({ bowlerId: 'tides-7', ...fields })
    expect(() => applyDelivery(initial, delivery)).not.toThrow()
  })

  it('uses the actual striker for a wicket and allows only a run-out on a free hit', () => {
    const single = applyDelivery(initial, draw(initial, 40))
    const caught = generateDelivery(single, () => 0.93)
    expect(caught.dismissal.batterId).toBe('falcons-2')
    expect(applyDelivery(single, caught).innings[0].wickets).toBe(1)
    const noBall = applyDelivery(single, draw(single, 99))
    const wide = applyDelivery(noBall, draw(noBall, 97))
    const runOut = draw(wide, 93)
    expect(runOut.dismissal).toEqual({ kind: 'run_out', batterId: 'falcons-2' })
    expect(applyDelivery(wide, runOut).innings[0].bowling[0].wickets).toBe(0)
  })

  it('preserves a restored bowler until six legal balls, even after an extra', () => {
    let score = applyDelivery(initial, { bowlerId: 'tides-8', wide: 1 })
    for (let i = 0; i < 6; i++) {
      const delivery = draw(score, 0)
      expect(delivery.bowlerId).toBe('tides-8')
      score = applyDelivery(score, delivery)
    }
    expect(draw(score, 0).bowlerId).not.toBe('tides-8')
  })

  it('rotates five bowlers through 20 overs, changes sides and limits running runs to the target', () => {
    let score = initial
    for (let i = 0; i < 120; i++) score = applyDelivery(score, draw(score, 0))
    expect(score.innings[0].bowling.map(row => row.legalBalls)).toEqual([24, 24, 24, 24, 24])
    expect(score.innings[1].target).toBe(1)
    expect(draw(score, 75)).toEqual({ bowlerId: 'falcons-7', batRuns: 1 })
    const finished = applyDelivery(score, draw(score, 88))
    expect(finished.innings[1].runs).toBe(6)
    expect(finished.result.winnerTeamId).toBe('tides')
    expect(draw(finished, 0)).toEqual(draw(initial, 0))
  })

  it('generates the next innings after all out and restarts after a tie', () => {
    let score = initial
    for (let i = 0; i < 20; i++) score = applyDelivery(score, draw(score, 95))
    expect(score.innings.map(row => row.endReason)).toEqual(['all_out', 'all_out'])
    expect(score.result).toEqual({ type: 'tie' })
    expect(draw(score, 95).dismissal.batterId).toBe('falcons-1')
  })
})
