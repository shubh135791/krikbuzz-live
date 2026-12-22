export function authorize(role) {
  return (req, res, next) => {
    if (req.auth.user.role !== role) {
      return res.status(403).json({ error: 'You do not have permission to do that.' })
    }
    next()
  }
}
