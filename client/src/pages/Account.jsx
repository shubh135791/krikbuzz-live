import { useState } from 'react'
import { LogOut, ShieldCheck } from 'lucide-react'
import { useAuth } from '../store/auth.js'
import Brand from '../components/Brand.jsx'
import UserMenu from '../components/UserMenu.jsx'

export default function Account() {
  const { user, request } = useAuth()
  const [busy, setBusy] = useState(null)
  async function run(action) {
    setBusy(action)
    await request(action)
    setBusy(null)
  }

  return <>
    <title>My account | Krikbuzz Live</title>
    <header className="border-b border-slate-200 bg-white">
      <div className="page flex h-[76px] items-center justify-between">
        <Brand />
        <UserMenu user={user} onLogout={() => run('logout')} busy={!!busy} />
      </div>
    </header>
    <main className="profile">
      <div className="profile-top">
        <p>My account</p>
        <h1>Hi, {user.name}</h1>
      </div>
      <div className="profile-info">
        <dl>
          <dt>Email address</dt><dd>{user.email}</dd>
          <dt>Account role</dt><dd><span className="role">{user.role}</span></dd>
        </dl>
        {user.role === 'admin' && <button className="primary" onClick={() => run('adminAccess')} disabled={!!busy}>
          <ShieldCheck size={19} />{busy === 'adminAccess' ? 'Checking…' : 'Verify admin access'}
        </button>}
        <button className="sign-out" disabled={!!busy} onClick={() => run('logout')}>
          <LogOut size={18} />{busy === 'logout' ? 'Logging out…' : 'Log out'}
        </button>
      </div>
    </main>
  </>
}
