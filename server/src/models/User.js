import mongoose from 'mongoose'

const userSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, trim: true, lowercase: true },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ['fan', 'admin'], default: 'fan', required: true },
}, { autoCreate: false, autoIndex: false, timestamps: true })

// New documents and login queries can contain a hash even with select: false.
userSchema.methods.publicProfile = function () {
  return { id: this.id, name: this.name, email: this.email, role: this.role }
}

export const User = mongoose.model('User', userSchema)
