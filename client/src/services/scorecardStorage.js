const storeName = 'scorecards'

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('krikbuzz-offline', 1)
    request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: 'match.id' })
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
}

export async function readScorecard(matchId) {
  let db
  try {
    db = await openDatabase()
    const snapshot = await new Promise((resolve, reject) => {
      const request = db.transaction(storeName).objectStore(storeName).get(matchId)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    if (!Number.isSafeInteger(snapshot?.match?.seq) || !snapshot.match.roundId ||
        !Array.isArray(snapshot.match.score?.innings) || !snapshot.match.score.innings.length ||
        !Array.isArray(snapshot.balls) || !Number.isFinite(snapshot.savedAt)) return null
    return snapshot
  } catch {
    return null
  } finally {
    db?.close()
  }
}

export async function saveScorecard({ match, balls, savedAt }, superseded) {
  let db
  try {
    db = await openDatabase()
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite')
      const store = transaction.objectStore(storeName)
      const request = store.get(match.id)
      request.onsuccess = () => {
        const existing = request.result
        // Avoid replacing a newer snapshot saved by another open tab.
        const rejected = superseded && existing?.savedAt === superseded.savedAt &&
          existing.match.roundId === superseded.match.roundId && existing.match.seq === superseded.match.seq
        if (!existing || rejected || existing.match.seq < match.seq ||
            (existing.match.seq === match.seq && existing.savedAt <= savedAt)) {
          store.put({ match, balls, savedAt })
        }
      }
      transaction.oncomplete = resolve
      transaction.onabort = () => reject(transaction.error)
    })
  } catch {
    // A full quota or a blocked local database must not interrupt live scoring.
  } finally {
    db?.close()
  }
}
