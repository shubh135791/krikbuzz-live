import { z } from 'zod'

// The API runs these checks independently of the browser.
const email = z.string().trim().toLowerCase().max(254).email('Enter a valid email address.')
const password = z.string().min(1, 'Enter your password.')
  .refine(value => new TextEncoder().encode(value).length <= 72, 'Use at most 72 bytes for the password.')

export const loginSchema = z.strictObject({ email, password })
export const signupSchema = z.strictObject({
  name: z.string().trim().min(1, 'Enter your name.').max(60, 'Use a name up to 60 characters.')
    .regex(/^[^\p{Cc}]+$/u, 'Enter a name without control characters.'),
  email,
  password: password.refine(value => value.length >= 8 && value.trim().length > 0,
    'Use at least 8 characters, including a non-space character.'),
})
