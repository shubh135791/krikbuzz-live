import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { authApi, errorMessage } from '../services/auth.js'
import { useAuth } from '../store/auth.js'

function mergeMessages(current, incoming) {
  const byId = new Map(current.map(message => [message.id, message]))
  for (const message of incoming) byId.set(message.id, message)
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id))
}

function Composer({ live, token, matchId, receive }) {
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [waitUntil, setWaitUntil] = useState(0)
  useEffect(() => {
    if (!waitUntil) return
    const timer = setTimeout(() => { setWaitUntil(0); setError('') }, Math.max(0, waitUntil - Date.now()))
    return () => clearTimeout(timer)
  }, [waitUntil])

  async function send(event) {
    event.preventDefault()
    if (!draft.trim() || sending || waitUntil || !live) return
    setSending(true)
    setError('')
    try {
      const { data } = await authApi.sendChat(matchId, token, draft.trim())
      receive([data.message])
      setDraft('')
    } catch (failure) {
      const seconds = Number(failure.response?.headers['retry-after'])
      if (seconds > 0) setWaitUntil(Date.now() + seconds * 1000)
      setError(errorMessage(failure) + (seconds > 0 ? ' Retry in ' + seconds + 's.' : ''))
    } finally {
      setSending(false)
    }
  }
  return <form onSubmit={send} className="chat-compose">
    <label htmlFor="chat-text">Your message</label>
    <textarea id="chat-text" value={draft} maxLength={280} rows={2} readOnly={sending}
      onChange={event => setDraft(event.target.value)} placeholder="Talk about the match…" />
    {error && <p role="alert">{error}</p>}
    <button className="match-action" disabled={!live || sending || !!waitUntil || !draft.trim()}>
      {sending ? 'Sending…' : 'Send message'}
    </button>
  </form>
}

export default function ChatPanel({ matchId, live, visible, listener }) {
  const { user, token, status, restore } = useAuth()
  const location = useLocation()
  const [messages, setMessages] = useState([])
  const [before, setBefore] = useState(null)
  const [loading, setLoading] = useState(true)
  const [paging, setPaging] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [readingThrough, setReadingThrough] = useState(null)
  const list = useRef(null)
  const follow = useRef(true)
  const prependAnchor = useRef(null)
  // undefined means first visit. null means the last synced history was empty.
  const historyHead = useRef(undefined)
  const receive = useCallback(batch => setMessages(rows => mergeMessages(rows, batch)), [])

  useLayoutEffect(() => {
    listener.current = message => receive([message])
    return () => { listener.current = null }
  }, [listener, receive])

  useEffect(() => {
    if (!live) return
    const controller = new AbortController()
    const { signal } = controller
    async function sync() {
      setLoading(true)
      setHistoryError('')
      try {
        const previousHead = historyHead.current
        let cursor
        let newest
        do {
          const { data } = await authApi.chatPage(matchId, cursor, signal)
          if (signal.aborted) return
          if (!cursor) newest = data.messages.at(-1)?.id ?? null
          receive(data.messages)
          cursor = data.nextBefore
          if (previousHead === undefined) {
            setBefore(cursor)
            break
          }
          if (previousHead && data.messages.some(message => message.id <= previousHead)) break
        } while (cursor)
        historyHead.current = newest
      } catch {
        if (!signal.aborted) setHistoryError('refresh')
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    }
    void sync()
    return () => controller.abort()
  }, [matchId, live, receive, attempt])

  async function loadOlder() {
    setPaging(true)
    setHistoryError('')
    try {
      const { data } = await authApi.chatPage(matchId, before)
      const element = list.current
      if (!element) return
      const first = element.querySelector('[data-message]')
      if (first) prependAnchor.current = { id: first.dataset.message, top: first.offsetTop - element.scrollTop }
      if (follow.current) setReadingThrough(messages.at(-1)?.id)
      follow.current = false
      receive(data.messages)
      setBefore(data.nextBefore)
    } catch {
      setHistoryError('older')
    } finally {
      setPaging(false)
    }
  }

  useLayoutEffect(() => {
    if (!visible) return
    const element = list.current
    if (prependAnchor.current) {
      const { id, top } = prependAnchor.current
      const row = element.querySelector('[data-message="' + id + '"]')
      if (row) element.scrollTop = row.offsetTop - top
      prependAnchor.current = null
    } else if (follow.current) element.scrollTop = element.scrollHeight
  }, [messages, visible])

  function trackScroll() {
    const element = list.current
    if (!visible) return
    const nearEnd = element.scrollHeight - element.clientHeight - element.scrollTop < 24
    if (follow.current && !nearEnd) setReadingThrough(messages.at(-1)?.id)
    follow.current = nearEnd
    if (nearEnd) setReadingThrough(null)
  }
  const unseen = readingThrough ? messages.filter(message => message.id > readingThrough).length : 0
  return <section className="match-card match-chat" aria-labelledby="chat-title">
    <h2 id="chat-title">Fan chat</h2>
    {!live && <p role="status">Chat disconnected. Waiting for the live feed…</p>}
    {loading && live && <p role="status">Loading messages…</p>}
    {historyError && <p role="alert">{historyError === 'older' ? 'Could not load older messages.' : 'Could not refresh chat history.'} <button className="match-action"
      onClick={() => historyError === 'older' ? loadOlder() : setAttempt(n => n + 1)}>Retry</button></p>}
    {before && <button className="match-action" disabled={paging || loading || !live} onClick={loadOlder}>
      {paging ? 'Loading…' : 'Load older messages'}
    </button>}
    <ol className="chat-list" aria-label="Chat messages" tabIndex={0} ref={list} onScroll={trackScroll}>
      {messages.map(message => <li key={message.id} data-message={message.id}>
        <div><strong>{message.senderName}</strong> <time dateTime={message.createdAt}>
          {new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </time></div>
        <p>{message.text}</p>
      </li>)}
    </ol>
    {!messages.length && !loading && !historyError && <p>No messages yet. Start the conversation.</p>}
    {unseen > 0 && <button className="match-action" onClick={() => {
      follow.current = true
      list.current.scrollTop = list.current.scrollHeight
      setReadingThrough(null)
    }}>{unseen} new {unseen === 1 ? 'message' : 'messages'} ↓</button>}
    {status === 'checking' ? <p>Checking your session…</p>
      : status === 'unavailable' ? <button className="match-action" onClick={restore}>Retry session</button>
      : !user ? <Link className="match-action" to="/login" state={{ from: location }}>Log in to chat</Link>
      : user.role === 'fan' ? <Composer key={user.id} {...{ live, token, matchId, receive }} />
      : <p>Posting is open to fan accounts.</p>}
  </section>
}
