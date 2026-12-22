import { signupSchema } from '../../shared/auth.js'
import { connectDatabase, disconnectDatabase } from '../src/config/database.js'
import { config } from '../src/config/env.js'
import { User } from '../src/models/User.js'
import { createAccount } from '../src/services/auth.js'

const parsed = signupSchema.safeParse({
  name: process.env.ADMIN_NAME,
  email: process.env.ADMIN_EMAIL,
  password: process.env.ADMIN_PASSWORD,
})

if (!parsed.success) {
  console.error('Set ADMIN_NAME, ADMIN_EMAIL and a valid ADMIN_PASSWORD in your private environment.')
  process.exitCode = 1
} else {
  try {
    await connectDatabase(config.database)
    await User.createIndexes()
    const admin = await createAccount(parsed.data, 'admin')
    await admin.save()
    console.log('Admin created. Remove the seed credentials from the environment.')
  } catch (error) {
    console.error(error.code === 11000
      ? 'That email already exists. No account was changed.'
      : 'Could not create the admin. Check the local database and settings.')
    process.exitCode = 1
  } finally {
    await disconnectDatabase()
  }
}
