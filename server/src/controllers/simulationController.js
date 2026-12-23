import { simulateNextBall } from '../simulator/matchSimulator.js'
import { StaleSequenceError } from '../services/matches.js'

export async function simulate(req, res) {
  try {
    const saved = await simulateNextBall(req.params.id)
    if (!saved) return res.status(404).json({ error: 'Match not found.' })
    res.json(saved)
  } catch (error) {
    if (error instanceof StaleSequenceError) {
      return res.status(409).json({ error: 'A delivery just arrived. Try again for the next ball.' })
    }
    throw error
  }
}
