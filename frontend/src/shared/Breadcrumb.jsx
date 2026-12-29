import { Link } from 'react-router-dom'
import { useApplicationExit } from './ApplicationExitContext.jsx'
import './Breadcrumb.css'

/**
 * Carbon breadcrumb. Every trail starts at the Dashboard, which is the one
 * home this app has, and every ancestor is a real link — the old trails were
 * plain text that named places you could not get to.
 *
 * `trail` holds the ancestors between the Dashboard and the current page.
 * Pass `{ label, to }` for one you can navigate to, or a bare string for a
 * step that only makes sense from where you already are.
 */
export default function Breadcrumb({ trail = [], current }) {
  const guardExit = useApplicationExit()
  const items = [{ label: 'Dashboard', to: '/dashboard' }, ...trail.map(
    (item) => (typeof item === 'string' ? { label: item } : item),
  )]

  return (
    <nav className="breadcrumb" aria-label="Breadcrumb">
      <ol className="breadcrumb-list">
        {items.map((item) => (
          <li key={item.label} className="breadcrumb-item">
            {item.to ? (
              <Link to={item.to} onClick={item.to === '/dashboard' ? guardExit : undefined}>
                {item.label}
              </Link>
            ) : (
              <span>{item.label}</span>
            )}
          </li>
        ))}
        <li className="breadcrumb-item breadcrumb-item--current" aria-current="page">
          {current}
        </li>
      </ol>
    </nav>
  )
}
