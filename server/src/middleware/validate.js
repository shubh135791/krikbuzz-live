export function validate(schema) {
  return (req, res, next) => {
    const parsed = schema.safeParse(req.body)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      const message = issue.code === 'unrecognized_keys' ? 'Unexpected field.' : issue.message
      return res.status(400).json({ error: message, field: issue.path[0] })
    }
    req.body = parsed.data
    next()
  }
}
