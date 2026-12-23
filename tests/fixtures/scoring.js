// Twenty-one boundaries and two wickets in 63 legal deliveries.
export const deliveriesTo84For2 = Array.from({ length: 63 }, (_, index) => {
  const bowlerId = `tides-${9 + (Math.floor(index / 6) % 3)}`
  if (index === 4) return { bowlerId, dismissal: { kind: 'bowled', batterId: 'falcons-1' } }
  if (index === 16) return { bowlerId, dismissal: { kind: 'caught', batterId: 'falcons-3' } }
  if (index % 3 === 0) return { bowlerId, batRuns: 4, boundary: 4 }
  return { bowlerId }
})
