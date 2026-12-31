import { useEffect } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../pages/auth/AuthContext.jsx'
import { useOptionalWorkflow } from '../state/WorkflowContext.jsx'
import './AppNav.css'

// Wizard steps a case can be resumed on. The Dashboard and processing screens
// are not recorded, so resuming a case always lands on one of its own steps.
export const APPLICATION_STEP_PATHS = ['/upload', '/client-info', '/applications', '/download']
const APPLICATION_PATHS = ['/dashboard', ...APPLICATION_STEP_PATHS]

export default function AppNav({ onApplicationClick }) {
  const { user, logout } = useAuth()
  const sessionManager = useOptionalWorkflow()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const inApplication = APPLICATION_PATHS.includes(pathname)

  useEffect(() => {
    if (APPLICATION_STEP_PATHS.includes(pathname)) sessionManager?.setSessionPath(pathname)
  }, [pathname])

  function handleSignOut() {
    navigate('/login', { replace: true })
    logout()
  }

  return (
    <header className="app-nav">
      <div className="app-nav-inner">
        <div className="app-nav-brand">
          <div className="app-nav-logo" aria-hidden="true" />
          <span className="app-nav-title">OJPC</span>
        </div>
        <nav className="app-nav-links" aria-label="Main">
          <NavLink to="/dashboard" className={inApplication ? 'is-active' : undefined} onClick={onApplicationClick}>
            Dashboard
          </NavLink>
          <NavLink to="/processing" className={({ isActive }) => (isActive ? 'is-active' : undefined)}>
            Case search
          </NavLink>
          <NavLink to="/stored" className={({ isActive }) => (isActive ? 'is-active' : undefined)}>
            Stored cases
          </NavLink>
          <NavLink to="/laws" className={({ isActive }) => (isActive ? 'is-active' : undefined)}>
            Law rules
          </NavLink>
        </nav>
        <div className="app-nav-user">
          {user?.email && <span className="app-nav-email">{user.email}</span>}
          <button type="button" className="app-nav-logout" onClick={handleSignOut}>
            Sign out
          </button>
        </div>
      </div>
    </header>
  )
}
