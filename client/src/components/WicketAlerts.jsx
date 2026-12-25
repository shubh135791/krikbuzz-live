import { useEffect, useState } from 'react'
import { Bell } from 'lucide-react'
import { errorMessage } from '../services/auth.js'
import { wicketPushApi } from '../services/wicketPush.js'

function supported() {
  return import.meta.env.PROD && window.isSecureContext &&
    'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

async function activeWorker() {
  const registration = await navigator.serviceWorker.register('/sw.js')
  if (registration.active) return registration
  let timer
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Notifications could not start. Try again shortly.')), 8000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export default function WicketAlerts({ matchId, offline }) {
  const available = supported()
  const [settings, setSettings] = useState(null)
  const [permission, setPermission] = useState(() => available ? Notification.permission : null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    if (!available || offline) return
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      try {
        const [config, registration] = await Promise.all([
          wicketPushApi.config(matchId, signal),
          navigator.serviceWorker.getRegistration(),
        ])
        const subscription = await registration?.pushManager.getSubscription()
        const enabled = subscription ? await wicketPushApi.status(matchId, subscription, signal) : false
        if (!signal.aborted) {
          setSettings({ ...config, enabled })
          setError('')
        }
      } catch (error) {
        if (!signal.aborted) setError(errorMessage(error))
      }
    }
    void load()
    return () => controller.abort()
  }, [available, matchId, offline, refresh])

  async function toggle() {
    setError('')
    setBusy(true)
    try {
      if (settings.enabled) {
        const registration = await navigator.serviceWorker.getRegistration()
        const subscription = await registration?.pushManager.getSubscription()
        if (subscription) await wicketPushApi.disable(matchId, subscription)
      } else {
        const choice = await Notification.requestPermission()
        setPermission(choice)
        if (choice !== 'granted') {
          if (choice !== 'denied') setError('Choose Allow to receive wicket alerts.')
          return
        }
        const registration = await activeWorker()
        const subscription = await registration.pushManager.getSubscription() ??
          await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: settings.publicKey })
        await wicketPushApi.enable(matchId, subscription)
      }
      setSettings({ ...settings, enabled: !settings.enabled })
    } catch (error) {
      setError(error.response ? errorMessage(error) : 'Could not change wicket alerts. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  async function testNotification() {
    setError('')
    setBusy(true)
    try {
      if (Notification.permission !== 'granted') {
        setPermission(Notification.permission)
        setError('Allow notifications in your browser settings to receive wicket alerts.')
        return
      }
      const registration = await activeWorker()
      await registration.showNotification('Krikbuzz alert test', {
        body: 'Notifications are enabled for this browser.',
        icon: '/icon-192.png',
        tag: 'krikbuzz-alert-test',
        data: { path: '/match/' + encodeURIComponent(matchId) },
      })
      setError('Test notification sent to this device. Check its notification area.')
    } catch {
      setError('This browser could not show a notification. Check site and device notification settings.')
    } finally {
      setBusy(false)
    }
  }

  let message = error
  if (!available) message = 'Push notifications are unavailable in this browser.'
  else if (offline) message = 'Reconnect to change wicket alerts.'
  else if (permission === 'denied') message = 'Allow notifications in your browser settings to receive wicket alerts.'
  else if (settings && !settings.publicKey && !settings.enabled) message = 'Wicket alerts are unavailable right now.'

  const showButton = available && settings && (settings.enabled || settings.publicKey)
  return <div className="match-wicket-alerts">
    {showButton && <button type="button" className="match-action" onClick={toggle}
      disabled={busy || offline || permission === 'denied'}>
      <Bell size={16} aria-hidden="true" />
      {settings.enabled ? 'Turn off wicket alerts' : 'Turn on wicket alerts'}
    </button>}
    {available && settings?.enabled && <button type="button" className="match-action"
      onClick={testNotification} disabled={busy}>Test notification</button>}
    <span role="status">{busy ? 'Updating wicket alerts…' : message || (settings?.enabled ? 'Alerts on for this match.' : '')}</span>
    {available && !offline && !settings && error && <button type="button" className="match-action"
      onClick={() => { setError(''); setRefresh(value => value + 1) }}>Retry wicket alerts</button>}
  </div>
}
