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

  console.error(error.message)
  res.status(500).json({ error: 'Internal server error' })
}
