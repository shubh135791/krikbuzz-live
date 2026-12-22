import { Link } from 'react-router-dom'

export default function Brand() {
  return <Link to="/" className="brand inline-flex items-center gap-2">
    <img src="/mark.svg" alt="" width="42" height="36" />
    <span>Krikbuzz <span className="brand-live">Live</span></span>
  </Link>
}
