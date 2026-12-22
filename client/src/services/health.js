import axios from 'axios'

export const healthPath = '/api/health'

export async function checkHealth(signal) {
  const started = performance.now()
  let response

  try {
    response = await axios.get(healthPath, {
      signal,
      timeout: 5000,
      // Display an HTTP error separately from a connection failure.
      validateStatus: () => true,
    })
  } catch (error) {
    if (signal.aborted) return null
    const message = error.code === 'ECONNABORTED'
      ? 'The server took more than 5 seconds to respond.'
      : 'Could not reach the server. Check the connection and retry.'
    return { healthy: false, message, checkedAt: new Date() }
  }

  const healthy = response.status === 200 && response.data?.status === 'ok'
  return {
    healthy,
    message: healthy
      ? 'The Krikbuzz API is responding as expected.'
      : 'The API did not return the expected health response.',
    checkedAt: new Date(),
    elapsed: Math.round(performance.now() - started),
    status: response.status,
    // Never render an unexpected HTML error page or a server stack trace.
    body: healthy ? JSON.stringify({ status: response.data.status }) : null,
  }
}
