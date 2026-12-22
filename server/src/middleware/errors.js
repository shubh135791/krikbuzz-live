export function notFound(_req, res) {
  res.status(404).json({ error: 'Route not found' })
}

export function handleError(error, _req, res, next) {
  if (res.headersSent) return next(error)

  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON' })
  }
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body too large' })
  }

  // Database exceptions may contain identifying user data.
  console.error('Unhandled API error', error.name)
  if (error.name === 'MongoServerSelectionError' || error.name === 'MongoNetworkError') {
    return res.status(503).json({ error: 'Service temporarily unavailable.' })
  }
  res.status(500).json({ error: 'Internal server error' })
}
