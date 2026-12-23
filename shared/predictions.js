export const buckets = ['0-5', '6-10', '11+']

export function nextPredictionOver(score) {
  if (score.result) return null
  const innings = score.innings.length
  const active = score.innings.at(-1)
  // currentBowlerId is set by any delivery and cleared after six legal balls.
  const over = Math.floor(active.legalBalls / 6) + (active.currentBowlerId ? 2 : 1)
  if (over <= score.maxOvers) return { innings, over }
  return innings === 1 ? { innings: 2, over: 1 } : null
}
