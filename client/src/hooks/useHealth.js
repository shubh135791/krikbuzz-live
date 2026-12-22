import { useEffect, useState } from 'react'
import { checkHealth, checkReadiness } from '../services/health.js'

export function useHealth() {
  const [result, setResult] = useState(null)
  const [database, setDatabase] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller

    checkHealth(signal).then((data) => {
      if (!signal.aborted) setResult(data)
    })
    checkReadiness(signal).then((status) => {
      if (!signal.aborted) setDatabase(status)
    })
    return () => controller.abort()
  }, [attempt])

  function retry() {
    setResult(null)
    setDatabase(null)
    setAttempt((previous) => previous + 1)
  }

  return { result, database, retry }
}
