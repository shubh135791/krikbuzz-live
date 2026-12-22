import { Activity, ArrowUpRight, Clock3, Database, Timer } from 'lucide-react'
import { healthPath, readinessPath } from '../services/health.js'

function Metric({ icon: Icon, name, value }) {
  return (
    <div className="metric flex items-center gap-3.5">
      <span className="metric-icon"><Icon size={21} aria-hidden="true" /></span>
      <div>
        <dt className="text-[13px] font-semibold text-slate-600">{name}</dt>
        <dd className="mt-0.5 text-lg font-extrabold tabular-nums">{value ?? '—'}</dd>
      </div>
    </div>
  )
}

export default function HealthDetails({ result, database }) {
  const { elapsed, status, checkedAt, body } = result ?? {}

  return (
    <>
      <dl className="metrics grid grid-cols-1 sm:grid-cols-3">
        <Metric icon={Activity} name="HTTP status" value={status === 200 ? '200 OK' : status} />
        <Metric icon={Timer} name="Response time" value={elapsed != null ? `${elapsed} ms` : null} />
        <Metric icon={Clock3} name="Last checked" value={checkedAt?.toLocaleTimeString()} />
      </dl>
      <section aria-label="Health endpoint" className="endpoint flex flex-wrap items-center justify-between gap-4">
        <a className="group inline-flex items-center gap-3" href={healthPath} target="_blank" rel="noreferrer">
          <span className="rounded-md bg-emerald-100 px-2.5 py-1 text-xs font-extrabold text-emerald-800">GET</span>
          <code className="font-semibold group-hover:underline">/api/health</code>
          <ArrowUpRight size={17} className="text-slate-500" aria-hidden="true" />
          <span className="sr-only">Open in a new tab</span>
        </a>
        <div className="flex items-center gap-3 text-sm text-slate-600">
          <span className="font-medium">Response</span>
          <code className="rounded-md bg-slate-100 px-3 py-1.5 text-slate-800">
            {body ?? (result ? 'Unavailable' : 'Pending')}
          </code>
        </div>
      </section>
      <section aria-label="Database readiness" className="endpoint flex flex-wrap items-center justify-between gap-3">
        <a className="inline-flex items-center gap-2 text-sm font-bold hover:underline"
          href={readinessPath} target="_blank" rel="noreferrer">
          <Database size={18} aria-hidden="true" className="text-slate-500" />
          MongoDB
          <ArrowUpRight size={16} aria-hidden="true" className="text-slate-500" />
          <span className="sr-only">View readiness in a new tab</span>
        </a>
        <span role="status" className="database-status" data-state={database}>
          <span className="sr-only">Database status </span>
          {database ?? 'Checking…'}
        </span>
      </section>
    </>
  )
}
