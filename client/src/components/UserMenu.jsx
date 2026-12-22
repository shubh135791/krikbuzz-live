import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, Activity, LogOut, UserRound } from 'lucide-react'

export default function UserMenu({ user, onLogout, busy }) {
  const [open, setOpen] = useState(false)
  const container = useRef(null)
  const trigger = useRef(null)
  useEffect(() => {
    if (!open) return
    function outside(event) {
      if (!container.current.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  function close() {
    setOpen(false)
    trigger.current.focus()
  }
  const initials = user.name.split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('')
  return <div className="user-menu" ref={container}
    onKeyDown={event => { if (event.key === 'Escape') close() }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
    <button ref={trigger} aria-label="Account menu" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span>{initials}</span><ChevronDown size={17} />
    </button>
    {open && <nav aria-label="Account">
      <Link to="/account" onClick={close}><UserRound size={17} />My account</Link>
      <Link to="/status"><Activity size={17} />System status</Link>
      <button disabled={busy} onClick={() => { close(); onLogout() }}><LogOut size={17} />Log out</button>
    </nav>}
  </div>
}
