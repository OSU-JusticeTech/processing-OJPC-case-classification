import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import AppNav from '../../shared/AppNav.jsx'
import { createInitialWorkflow, useWorkflow } from '../../state/WorkflowContext.jsx'
import './DashboardScreen.css'

const STEP_STATUS = {
  '/upload': 'Uploading',
  '/client-info': 'Client information',
  '/applications': 'Review & Edit',
  '/download': 'Ready to sign',
}

// Done only while the last page is still Sign & Download, so going back to edit
// drops the application back to an in-progress step.
export function applicationStatus(session) {
  if (session.lastPath === '/download' && session.workflow?.signature?.signedOff) {
    return { label: 'Done', done: true }
  }
  return { label: STEP_STATUS[session.lastPath] ?? 'Uploading', done: false }
}

export default function DashboardScreen() {
  const navigate = useNavigate()
  const {
    sessions,
    activeSessionId,
    createSession,
    switchSession,
    removeSession,
  } = useWorkflow()
  // Removing deletes everything entered for an application, so it is confirmed first
  const [confirmingId, setConfirmingId] = useState(null)

  // Drafts are new applications not yet past Upload; they stay off the Dashboard
  const savedSessions = sessions.filter((session) => !session.workflow?.draft)

  function handleNewCase() {
    // Only one draft at a time, so abandoned drafts don't pile up
    sessions.filter((session) => session.workflow?.draft).forEach((session) => removeSession(session.id))
    createSession({ ...createInitialWorkflow(), draft: true })
    navigate('/upload')
  }

  function handleRemove(id) {
    removeSession(id)
    setConfirmingId(null)
  }

  function handleOpenCase(id) {
    navigate(switchSession(id))
  }

  const newCaseButton = (
    <button type="button" className="button-next" onClick={handleNewCase}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 5v14M5 12h14" />
      </svg>
      New application
    </button>
  )

  return (
    <>
      <AppNav />
    <main className="page dashboard-page">
      <div className="dashboard-header">
        <h1>Application Dashboard</h1>
        {savedSessions.length > 0 && newCaseButton}
      </div>

      <p className="hint">Refreshing or closing this tab, signing out, or letting your session expire clears all applications in this tab.</p>

      {savedSessions.length === 0 ? (
        <section className="card dashboard-empty">
          <h2 className="card-title">No applications yet</h2>
          <p>Start a new application to upload a client's eligibility spreadsheet.</p>
          {newCaseButton}
        </section>
      ) : (
        <section className="card dashboard-list">
          <ul className="dashboard-cases" aria-label="Applications">
            {savedSessions.map((session) => {
              const name = session.workflow?.client?.fullName || 'Untitled'
              const fileName = session.workflow?.upload?.fileName
              const isActive = session.id === activeSessionId
              const status = applicationStatus(session)
              if (session.id === confirmingId) {
                return (
                  <li key={session.id} className="dashboard-case dashboard-case--confirm">
                    <p className="dashboard-confirm-text" role="alert">
                      Remove <strong>{name}</strong>? This deletes everything entered for this application.
                    </p>
                    <button type="button" className="dashboard-confirm-cancel" onClick={() => setConfirmingId(null)}>
                      Cancel
                    </button>
                    <button type="button" className="dashboard-confirm-remove" onClick={() => handleRemove(session.id)}>
                      Yes, remove
                    </button>
                  </li>
                )
              }
              return (
                <li key={session.id} className="dashboard-case">
                  <button
                    type="button"
                    className="dashboard-case-open"
                    aria-current={isActive ? 'true' : undefined}
                    onClick={() => handleOpenCase(session.id)}
                  >
                    <span className="dashboard-case-name">{name}</span>
                    {fileName && <span className="dashboard-case-file">{fileName}</span>}
                  </button>
                  <span className={`dashboard-status${status.done ? ' dashboard-status--done' : ''}`}>
                    {status.done && (
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M5 12.5 10 17l9-10" />
                      </svg>
                    )}
                    {status.label}
                  </span>
                  <button
                    type="button"
                    className="dashboard-case-remove"
                    aria-label={`Remove ${name}`}
                    onClick={() => setConfirmingId(session.id)}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M6 6l12 12M18 6 6 18" />
                    </svg>
                    Remove
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </main>
    </>
  )
}
