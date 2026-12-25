import { useEffect, useRef, useState } from 'react'

const noSpeech = 'No speech was recognized. Try again or type your question.'
const errors = {
  'not-allowed': 'Microphone access is blocked. Allow it in your browser settings or type your question.',
  'service-not-allowed': 'Your browser blocked speech recognition. Type your question instead.',
  'audio-capture': 'No microphone is available. Connect one or type your question.',
  'no-speech': noSpeech,
  network: 'The browser could not reach its speech service. Try again or type your question.',
}

export function useSpeechQuestion({ disabled, onTranscript }) {
  const Recognition = window.isSecureContext && (window.SpeechRecognition ?? window.webkitSpeechRecognition)
  const active = useRef(null)
  const [phase, setPhase] = useState('idle')
  const [message, setMessage] = useState('')

  function cancel() {
    const session = active.current
    active.current = null
    session?.abort()
    setPhase('idle')
    setMessage('')
  }

  useEffect(() => () => {
    const session = active.current
    active.current = null
    session?.abort()
  }, [])

  useEffect(() => {
    if (disabled && active.current) cancel()
  }, [disabled])

  function start() {
    if (!Recognition || disabled || active.current) return
    setMessage('')
    try {
      const session = new Recognition()
      session.lang = 'en-IN'
      session.continuous = false
      session.interimResults = false
      let gotOutcome = false
      active.current = session

      session.onstart = () => {
        if (active.current === session) setPhase(current => current === 'starting' ? 'listening' : current)
      }
      session.onspeechend = () => {
        if (active.current === session) setPhase('finishing')
      }
      session.onresult = event => {
        if (active.current !== session) return
        const transcript = event.results[event.resultIndex]?.[0]?.transcript.trim()
        if (!transcript) return
        gotOutcome = true
        onTranscript(transcript)
        setMessage('Question added. Review it and press Ask.')
      }
      session.onerror = event => {
        if (active.current !== session) return
        gotOutcome = true
        setMessage(errors[event.error] ?? 'Voice input stopped. Try again or type your question.')
      }
      session.onend = () => {
        if (active.current !== session) return
        active.current = null
        setPhase('idle')
        if (!gotOutcome) setMessage(noSpeech)
      }

      setPhase('starting')
      session.start()
    } catch {
      active.current = null
      setPhase('idle')
      setMessage('Could not start voice input. Try again or type your question.')
    }
  }

  function stop() {
    setPhase('finishing')
    active.current?.stop()
  }

  return { supported: Boolean(Recognition), phase, message, start, stop, cancel }
}
