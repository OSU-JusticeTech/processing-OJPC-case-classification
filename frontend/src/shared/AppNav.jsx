import { useEffect } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../pages/auth/AuthContext.jsx'
import { useOptionalWorkflow } from '../state/WorkflowContext.jsx'
import './AppNav.css'

export default function AppNav() {
  const { user, logout } = useAuth()
  const sessionManager = useOptionalWorkflow()
  const workflow = sessionManager?.workflow
  const sessions = sessionManager?.sessions ?? []
  const activeSessionId = sessionManager?.activeSessionId
  const storageError = sessionManager?.storageError
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const activeName = workflow?.client?.fullName || workflow?.upload.fileName || 'New client case'

  useEffect(() => {
    sessionManager?.setSessionPath(pathname)
  }, [pathname])

  function handleSignOut() {
    logout()
    navigate('/login')
  }

  function handleNewCase() {
    sessionManager?.createSession()
    navigate('/upload')
  }

  function handleSwitchCase(id) {
    navigate(sessionManager?.switchSession(id) ?? '/upload')
  }

  function handleRemoveCase(id) {
    const removingActive = id === activeSessionId
    const nextSession = sessions.find((session) => session.id !== id)
    sessionManager?.removeSession(id)
    if (removingActive) navigate(nextSession?.lastPath || '/upload')
  }

  const sessionLabels = sessions.map((session, index) => {
    const name = session.workflow?.client?.fullName
      || session.workflow?.upload?.fileName
      || 'New client case'
    const duplicateIndex = sessions.slice(0, index).filter((candidate) => (
      (candidate.workflow?.client?.fullName || candidate.workflow?.upload?.fileName || 'New client case') === name
    )).length
    return { ...session, label: duplicateIndex ? `${name} (${duplicateIndex + 1})` : name }
  })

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
          <details className="app-nav-sessions">
            <summary aria-label={`Client cases, ${sessions.length} open`}>
              {activeName} ({sessions.length})
            </summary>
            <div className="app-nav-session-list">
              {sessionLabels.map((session) => (
                <div className="app-nav-session" key={session.id}>
                  <button
                    type="button"
                    className="app-nav-session-open"
                    aria-current={session.id === activeSessionId ? 'page' : undefined}
                    onClick={() => handleSwitchCase(session.id)}
                  >
                    {session.label}
                  </button>
                  <button
                    type="button"
                    className="app-nav-session-remove"
                    aria-label={`Remove ${session.label}`}
                    onClick={() => handleRemoveCase(session.id)}
                  >
                    Remove
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="app-nav-new-case"
                aria-label="Start a new client case"
                onClick={handleNewCase}
              >
                New client case
              </button>
              {storageError && <p className="app-nav-storage-error" role="alert">{storageError}</p>}
            </div>
          </details>
          <button type="button" className="app-nav-logout" onClick={handleSignOut}>
            Sign out
          </button>
        </div>
      </div>
    </header>
  )
}
