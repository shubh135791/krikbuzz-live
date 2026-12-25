import { useAuth } from './store/auth.js'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/manrope/index.css'
import './index.css'
import App from './App.jsx'

useAuth.getState().restore()
window.addEventListener('online', () => {
  const { status, restore } = useAuth.getState()
  if (status === 'unavailable') void restore()
})

// Hot reload should always use the live Vite module graph.
if (import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(error => {
    console.warn('Offline app installation failed:', error.name)
  })
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
