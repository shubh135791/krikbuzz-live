import { Activity, RefreshCw } from 'lucide-react'
import { useHealth } from './hooks/useHealth.js'
import HealthDetails from './components/HealthDetails.jsx'
import stadium from './assets/stadium.svg'

export default function App() {
  const { result, database, retry } = useHealth()
  const checking = result === null || database === null
  const title = !result ? 'Checking server' : result.healthy ? 'Server connected' : 'Health check failed'

  return (
    <>
      <header className="border-b border-slate-200 bg-white">
        <div className="page flex h-[76px] items-center justify-between">
          <div className="brand flex items-center gap-2">
            <img src="/mark.svg" alt="" width="42" height="36" />
            <span>Krikbuzz <span className="text-emerald-700">Live</span></span>
          </div>
          <span className="flex items-center gap-2 text-sm font-bold text-slate-600">
            <Activity size={18} className="text-emerald-700" aria-hidden="true" />
            System status
          </span>
        </div>
      </header>
      <main className="page">
        <article className="panel">
          <div className="hero relative isolate overflow-hidden text-white">
            <img src={stadium} alt="" className="art pointer-events-none absolute -z-10" />
            <div role="status" aria-live="polite" aria-atomic="true">
              <p className="eyebrow flex items-center gap-3">
                <span className={checking ? 'dot pending' : result.healthy ? 'dot' : 'dot failed'} />
                API health check
              </p>
              <h1>{title}</h1>
              <p className="description">{result?.message ?? 'Waiting for the Krikbuzz API to respond.'}</p>
            </div>
            <button className="check inline-flex items-center gap-2.5 transition-colors"
              onClick={retry} disabled={checking}>
              <RefreshCw size={17} aria-hidden="true" className={checking ? 'motion-safe:animate-spin' : ''} />
              {checking ? 'Checking…' : result.healthy ? 'Check again' : 'Try again'}
            </button>
          </div>
          <HealthDetails result={result} database={database} />
        </article>
      </main>
    </>
  )
}
