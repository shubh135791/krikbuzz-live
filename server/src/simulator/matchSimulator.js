import { recordGeneratedBall, StaleSequenceError } from '../services/matches.js'
import { generateDelivery } from './deliveryGenerator.js'

const intervalMs = 1500
const retryMs = 150

export function simulateNextBall(matchId, { automatic = false, random } = {}) {
  const generate = score => generateDelivery(score, random)
  return recordGeneratedBall(matchId, generate, automatic ? intervalMs : 0)
}

export function createSimulator(matchId) {
  let running = false
  let timer
  let pending

  function schedule(delay) {
    timer = setTimeout(() => {
      pending = tick()
    }, delay)
  }

  async function tick() {
    let delay = retryMs
    const started = performance.now()
    try {
      const saved = await simulateNextBall(matchId, { automatic: true })
      if (saved) {
        // Count storage time toward the interval and re-check the shared clock.
        delay = Math.max(0, intervalMs - (performance.now() - started))
      }
    } catch (error) {
      if (!(error instanceof StaleSequenceError)) {
        delay = 1000
        console.error('Simulator could not save a delivery. Retrying.', error.name)
      }
    } finally {
      pending = undefined
      if (running) schedule(delay)
    }
  }

  return {
    start() {
      if (running) return
      running = true
      if (!pending) schedule(0)
    },
    async stop() {
      running = false
      clearTimeout(timer)
      await pending
    },
  }
}
