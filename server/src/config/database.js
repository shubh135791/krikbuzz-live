import mongoose from 'mongoose'

mongoose.set('bufferCommands', false)

export function connectDatabase({ uri, dbName }) {
  return mongoose.connect(uri, {
    dbName,
    serverSelectionTimeoutMS: 4000,
    connectTimeoutMS: 4000,
    maxPoolSize: 10,
  })
}

export async function databaseReady() {
  if (mongoose.connection.readyState !== 1) return false

  try {
    const hello = await mongoose.connection.db.command({ hello: 1 }, { timeoutMS: 1800 })
    // The match engine needs transactions. A standalone mongod cannot provide them.
    return hello.isWritablePrimary === true &&
      Boolean(hello.setName || hello.msg === 'isdbgrid') &&
      hello.logicalSessionTimeoutMinutes != null
  } catch {
    return false
  }
}

export function disconnectDatabase() {
  return mongoose.disconnect()
}
