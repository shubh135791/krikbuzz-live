import { useEffect, useState } from 'react'
import { checkHealth } from '../services/health.js'

export function useHealth() {
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    checkHealth(controller.signal).then((data) => {
      if (!controller.signal.aborted) setResult(data)
    })
    return () => controller.abort()
  }, [attempt])

  function retry() {
    setResult(null)
    setAttempt((previous) => previous + 1)
  }

  return { result, retry }
}
