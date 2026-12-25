import { useRef, useState } from 'react'
import { Mic, Square } from 'lucide-react'
import { useSpeechQuestion } from '../hooks/useSpeechQuestion.js'
import { authApi, errorMessage } from '../services/auth.js'

const questionLimit = 240
const examples = ['Who is the top scorer?', 'How many wickets have fallen?', 'How many runs in this over?', 'What is the target?']
const voiceStatus = {
  starting: 'Starting microphone…',
  listening: 'Listening… Speak your question in English.',
  finishing: 'Transcribing your question…',
}

export default function AskPanel({ matchId, roundId, offline, visible }) {
  const [question, setQuestion] = useState('')
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const field = useRef(null)
  const voice = useSpeechQuestion({
    disabled: offline || busy || !visible,
    onTranscript: transcript => setQuestion(transcript.slice(0, questionLimit)),
  })
  const dictating = voice.phase !== 'idle'
  const listening = voice.phase === 'listening'

  async function ask(text) {
    if (!text || busy || offline || dictating) return
    voice.cancel()
    setBusy(true)
    setResult(null)
    setError('')
    try {
      const { data } = await authApi.askMatch(matchId, text)
      setResult(data)
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setBusy(false)
    }
  }

  return <section className="match-card match-ask" aria-labelledby="ask-title">
    <h2 id="ask-title">Ask the match</h2>
    <p className="match-ask-intro">Get answers from this match’s recorded stats.</p>
    <div className="match-ask-examples" role="group" aria-label="Example questions">
      {examples.map(example => <button key={example} type="button" disabled={busy || dictating} onClick={() => {
        voice.cancel()
        setQuestion(example)
        field.current.focus()
      }}>{example}</button>)}
    </div>
    <form className="chat-compose" onSubmit={event => {
      event.preventDefault()
      void ask(question.trim())
    }}>
      <label htmlFor="match-question">Your question</label>
      <textarea id="match-question" ref={field} rows={2} maxLength={questionLimit} value={question} readOnly={busy || dictating}
        onChange={event => setQuestion(event.target.value)} placeholder="Ask about a player, an over, or the chase…" />
      <div className="match-ask-actions">
        <button className="match-action" disabled={busy || offline || dictating || !question.trim()}>{busy ? 'Checking stats…' : 'Ask'}</button>
        <button type="button" className="match-action" disabled={!voice.supported || busy || offline}
          onClick={listening ? voice.stop : dictating ? voice.cancel : voice.start}>
          {dictating ? <Square size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
          {listening ? 'Stop listening' : dictating ? 'Cancel voice input' : 'Speak question'}
        </button>
      </div>
      <p className="match-ask-voice" role="status" aria-atomic="true">
        {voice.supported ? voiceStatus[voice.phase] ?? voice.message : 'Voice input is unavailable in this browser. You can type your question.'}
      </p>
      {offline && <p>Reconnect to ask your question.</p>}
    </form>
    {error && <p className="match-ask-error" role="alert">{error}</p>}
    <div className="match-ask-status" role="status" aria-atomic="true">
      {busy && <p>Looking up the recorded stats…</p>}
      {result && <div className="match-ask-answer" data-status={result.status}>
        <p>{result.answer}</p>
        {result.status === 'answered' && <small>
          {result.roundId !== roundId && 'Previous round · '}
          Match data through delivery #{result.seq}
        </small>}
      </div>}
    </div>
    {result?.status === 'clarify' && <div className="match-ask-actions match-ask-choices" role="group" aria-label="Choose a performance stat">
      {result.choices.map(choice => <button key={choice.question} type="button" className="match-action"
        disabled={busy || offline || dictating} onClick={() => {
          setQuestion(choice.question)
          field.current.focus()
          void ask(choice.question)
        }}>{choice.label}</button>)}
    </div>}
  </section>
}
