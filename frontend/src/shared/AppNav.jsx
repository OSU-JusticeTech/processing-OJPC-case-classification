import { NavLink, useNavigate } from 'react-router-dom'
import { useAuth } from '../pages/auth/AuthContext.jsx'
import './AppNav.css'

export default function AppNav() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()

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
          <NavLink to="/processing" className={({ isActive }) => (isActive ? 'is-active' : undefined)}>
            Case Search
          </NavLink>
          <NavLink to="/stored" className={({ isActive }) => (isActive ? 'is-active' : undefined)}>
            Stored
          </NavLink>
          <NavLink to="/laws" className={({ isActive }) => (isActive ? 'is-active' : undefined)}>
            Law Rules
          </NavLink>
          <NavLink to="/upload" className={({ isActive }) => (isActive ? 'is-active' : undefined)}>
            Upload Spreadsheet
          </NavLink>
          <NavLink to="/client-info" className={({ isActive }) => (isActive ? 'is-active' : undefined)}>
            Client Info
          </NavLink>
          <NavLink to="/applications" className={({ isActive }) => (isActive ? 'is-active' : undefined)}>
            Applications
          </NavLink>
          <NavLink to="/download" className={({ isActive }) => (isActive ? 'is-active' : undefined)}>
            Download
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
