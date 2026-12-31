import { useState } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import SaveDialog from '../pages/upload/SaveDialog.jsx'
import { useWorkflow } from '../state/WorkflowContext.jsx'
import AppNav from './AppNav.jsx'
import { ApplicationExitProvider } from './ApplicationExitContext.jsx'
import './ApplicationLayout.css'

const STEPS = [
  { to: '/upload', label: 'Upload spreadsheet', needsCases: false },
  { to: '/client-info', label: 'Client information', needsCases: true },
  { to: '/applications', label: 'Review & edit', needsCases: true },
  { to: '/download', label: 'Download', needsCases: true },
]

/*
 * Carbon progress indicator. The four steps are linear, so everything before
 * the current step is complete and everything after it is still to come —
 * showing that is what tells you where you are in the application.
 */
function stepState(index, currentIndex, reachable) {
  if (!reachable) return 'disabled'
  if (currentIndex < 0) return 'incomplete'
  if (index < currentIndex) return 'complete'
  if (index === currentIndex) return 'current'
  return 'incomplete'
}

export default function ApplicationLayout() {
  const { workflow, activeSessionId, setWorkflow, removeSession } = useWorkflow()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [confirmingLeave, setConfirmingLeave] = useState(false)
  const applicationName = workflow.client?.fullName || 'New application'
  // Matches the redirect to /upload these screens do when no cases are selected
  const hasCases = workflow.cases.length > 0
  const currentIndex = STEPS.findIndex((step) => step.to === pathname)

  // A draft with an upload would vanish from view, so ask before leaving it
  function guardDashboard(event) {
    if (workflow.draft && workflow.upload.data) {
      event.preventDefault()
      setConfirmingLeave(true)
    }
  }

  function leave(save) {
    if (save) {
      setWorkflow((current) => ({ ...current, draft: false }))
    } else {
      removeSession(activeSessionId)
    }
    setConfirmingLeave(false)
    navigate('/dashboard')
  }

  return (
    <ApplicationExitProvider value={guardDashboard}>
      <AppNav onApplicationClick={guardDashboard} />
      <div className="application-layout">
        <nav className="application-sidebar" aria-label="Application">
          <p className="application-sidebar-name">{applicationName}</p>
          <p className="application-sidebar-hint">Refreshing or closing this tab, signing out, or letting your session expire clears all applications in this tab.</p>
          <ol className="progress-steps">
            {STEPS.map((step, index) => {
              const reachable = !step.needsCases || hasCases
              const state = stepState(index, currentIndex, reachable)
              const label = (
                <>
                  <span className="progress-step-marker" aria-hidden="true">
                    {state === 'complete' ? (
                      <svg viewBox="0 0 24 24"><path d="m5 13 4 4L19 7" /></svg>
                    ) : (
                      index + 1
                    )}
                  </span>
                  {step.label}
                </>
              )
              return (
                <li key={step.to} className={`progress-step progress-step--${state}`}>
                  {state === 'disabled' ? (
                    <span className="progress-step-body" aria-disabled="true" aria-describedby="application-steps-hint">
                      {label}
                    </span>
                  ) : (
                    <Link
                      to={step.to}
                      className="progress-step-body"
                      aria-current={state === 'current' ? 'step' : undefined}
                    >
                      {label}
                    </Link>
                  )}
                </li>
              )
            })}
          </ol>
          {!hasCases && (
            <p id="application-steps-hint" className="application-sidebar-hint">
              {workflow.upload.data
                ? 'Select the cases to file and click Next to continue.'
                : 'Upload a spreadsheet to continue.'}
            </p>
          )}
        </nav>
        <div className="application-content">
          <Outlet />
        </div>
      </div>
      {confirmingLeave && (
        <SaveDialog
          title="Save this application?"
          message="This application hasn't been saved yet. Save it to the Dashboard before going back?"
          onCancel={() => setConfirmingLeave(false)}
          choices={[
            { label: 'Cancel', variant: 'plain', onClick: () => setConfirmingLeave(false) },
            { label: "Don't save", variant: 'danger', onClick: () => leave(false) },
            { label: 'Save', variant: 'primary', onClick: () => leave(true) },
          ]}
        />
      )}
    </ApplicationExitProvider>
  )
}
