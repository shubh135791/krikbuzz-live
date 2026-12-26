import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Activity, ArrowRight, Eye, EyeOff, LoaderCircle, LockKeyhole, Mail, UserRound } from 'lucide-react'
import { loginSchema, signupSchema } from '../../../shared/auth.js'
import { useAuth } from '../store/auth.js'
import { errorMessage } from '../services/auth.js'
import Brand from '../components/Brand.jsx'
import match from '../assets/night-match.png'

function Field({ id, label, icon: Icon, error, hint, children, ...input }) {
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    <div className="control" data-invalid={!!error}>
      <Icon size={19} aria-hidden="true" />
      <input id={id} required aria-invalid={!!error} aria-describedby={error || hint ? id + '-info' : undefined} {...input} />
      {children}
    </div>
    {error ? <p id={id + '-info'} role="alert">{error.message}</p>
      : hint && <p id={id + '-info'}>{hint}</p>}
  </div>
}

export default function Auth({ mode }) {
  const signup = mode === 'signup'
  const { state } = useLocation()
  const navigate = useNavigate()
  const submit = useAuth(store => store.submit)
  const expired = useAuth(store => store.expired)
  const [visible, setVisible] = useState(false)
  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(signup ? signupSchema : loginSchema),
    defaultValues: { email: state?.email ?? '' },
  })
  async function onSubmit(input) {
    try {
      await submit(mode, input)
      if (signup) navigate('/login', { replace: true, state: { from: state?.from, email: input.email } })
    } catch (error) {
      const field = error.response?.data?.field
      setError(field || 'root', { message: errorMessage(error) }, { shouldFocus: true })
    }
  }
  const title = signup ? 'Create your account' : 'Welcome back'
  const toggle = visible ? 'Hide password' : 'Show password'

  return <main className="auth">
    <title>{title} | Krikbuzz Live</title>
    <div className="night">
      <img className="night-art" src={match} fetchPriority="high" alt="" />
      <Brand />
      <p>Every ball.<br /><span>Every moment.</span></p>
    </div>
    <div className="form-side">
      <Link to="/status" className="status-link"><Activity size={17} aria-hidden="true" />System status</Link>
      <section className="form-wrap">
        <h1>{title}</h1>
        <p className="subtitle">{signup ? 'Join the Krikbuzz Live community.' : 'Log in to your Krikbuzz Live account.'}</p>
        {expired && !signup && <p role="status" className="mb-5 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">Session expired. Please log in again.</p>}
        <form noValidate onSubmit={handleSubmit(onSubmit)}>
          {signup && <Field id="name" label="Full name" icon={UserRound} autoComplete="name"
            placeholder="Enter your name" error={errors.name} {...register('name')} />}
          <Field id="email" label="Email address" type="email" icon={Mail} autoComplete="email"
            autoCapitalize="none" placeholder="you@example.com" error={errors.email} {...register('email')} />
          <Field id="password" label="Password" type={visible ? 'text' : 'password'} icon={LockKeyhole}
            autoComplete={signup ? 'new-password' : 'current-password'}
            placeholder={signup ? 'Create a password' : 'Enter your password'}
            hint={signup ? 'Use at least 8 characters.' : null} error={errors.password} {...register('password')}>
            <button type="button" onClick={() => setVisible(!visible)} aria-label={toggle} title={toggle}>
              {visible ? <EyeOff size={19} /> : <Eye size={19} />}
            </button>
          </Field>
          {errors.root && <p role="alert">{errors.root.message}</p>}
          <button className="primary" disabled={isSubmitting} type="submit">
            {isSubmitting ? <><LoaderCircle className="motion-safe:animate-spin" size={20} />
              {signup ? 'Creating account…' : 'Logging in…'}</>
              : <>{signup ? 'Create account' : 'Log in'}<ArrowRight size={20} aria-hidden="true" /></>}
          </button>
        </form>
        <p className="switch">{signup ? 'Already have an account?' : 'New to Krikbuzz Live?'}{' '}
          <Link to={signup ? '/login' : '/signup'} state={state}>{signup ? 'Log in' : 'Create an account'}</Link>
        </p>
      </section>
    </div>
  </main>
}
