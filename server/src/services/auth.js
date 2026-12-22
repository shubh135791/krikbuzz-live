import bcrypt from 'bcrypt'
import mongoose from 'mongoose'
import { User } from '../models/User.js'
import { Session } from '../models/Session.js'
import { issueToken, verifyToken } from '../utils/token.js'

const cost = 12

export async function createAccount({ name, email, password }, role = 'fan') {
  const passwordHash = await bcrypt.hash(password, cost)
  const user = new User({ name, email, passwordHash, role })
  return user
}

export async function registerFan(input) {
  const user = await createAccount(input)
  const { token, session } = issueToken(user.id)

  // A failed session insert must not leave a registered account behind.
  await mongoose.connection.transaction(async (transaction) => {
    await user.save({ session: transaction })
    await new Session(session).save({ session: transaction })
  })
  return { token, user: user.publicProfile() }
}

export async function loginUser({ email, password }) {
  const user = await User.findOne({ email }).select('+passwordHash')
  if (!user) {
    // Do comparable password work even if the email does not exist.
    await bcrypt.hash(password, cost)
    return null
  }
  if (!await bcrypt.compare(password, user.passwordHash)) return null
  const { token, session } = issueToken(user.id)
  await Session.create(session)
  return { token, user: user.publicProfile() }
}

export async function resolveSession(token) {
  const claims = verifyToken(token)
  if (!claims) return null

  const session = await Session.findOne({
    _id: claims.jti, userId: claims.sub, expiresAt: { $gt: new Date() },
  }).populate('userId')
  if (!session?.userId) return null
  return { sessionId: session.id, user: session.userId.publicProfile() }
}
