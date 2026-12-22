import { useEffect } from 'react'
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { Toaster } from 'sonner'
import { useAuth } from './store/auth.js'
import Status from './pages/Status.jsx'
import Auth from './pages/Auth.jsx'
import Account from './pages/Account.jsx'
import './auth.css'

function SessionGate() {
  const { token, status, restore, request } = useAuth()
  useEffect(() => {
    if (!token) return
    // This schedules a server check only. The server verifies the signature and time.
    const payload = token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')
    const expires = JSON.parse(atob(payload)).exp * 1000
    const check = () => request('me')
    const timer = setTimeout(check, Math.max(0, expires - Date.now() + 1000))
    window.addEventListener('focus', check)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', check)
    }
  }, [token, request])

  if (status === 'ready') return <Outlet />
  return <main className="grid min-h-dvh place-content-center gap-5 text-center" role="status">
    {status === 'checking' ? 'Checking your session…' : <>
      <p>Could not check your session.</p>
      <button className="primary" onClick={restore}>Try again</button>
      <a href="/status">System status</a>
    </>}
  </main>
}

function ProtectedRoute() {
  const current = useLocation()
  const user = useAuth(state => state.user)
  return user ? <Outlet /> : <Navigate to="/login" replace state={{ from: current }} />
}

function GuestRoute() {
  const { state } = useLocation()
  const user = useAuth(state => state.user)
  return user ? <Navigate to={state?.from || '/account'} replace /> : <Outlet />
}

export default function App() {
  return <BrowserRouter>
    <Routes>
      <Route path="/status" element={<Status />} />
      <Route element={<SessionGate />}>
        <Route element={<GuestRoute />}>
          <Route path="/login" element={<Auth key="login" mode="login" />} />
          <Route path="/signup" element={<Auth key="signup" mode="signup" />} />
        </Route>
        <Route element={<ProtectedRoute />}>
          <Route path="/account" element={<Account />} />
        </Route>
        <Route path="*" element={<Navigate replace to="/login" />} />
      </Route>
    </Routes>
    <Toaster position="bottom-center" richColors />
  </BrowserRouter>
}
