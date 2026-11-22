import { useState } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import SaveDialog from '../pages/upload/SaveDialog.jsx'
import { useWorkflow } from '../state/WorkflowContext.jsx'
import AppNav from './AppNav.jsx'
import './ApplicationLayout.css'

const STEPS = [
  { to: '/upload', label: 'Upload Spreadsheet', needsCases: false },
  { to: '/client-info', label: 'Client Information', needsCases: true },
  { to: '/applications', label: 'Review & Edit', needsCases: true },
  { to: '/download', label: 'Download', needsCases: true },
]

function linkClass({ isActive }) {
  return isActive ? 'is-active' : undefined
}

export default function ApplicationLayout() {
  const { workflow, activeSessionId, setWorkflow, removeSession } = useWorkflow()
  const navigate = useNavigate()
  const [confirmingLeave, setConfirmingLeave] = useState(false)
  const applicationName = workflow.client?.fullName || 'New application'
  // Matches the redirect to /upload these screens do when no cases are selected
  const hasCases = workflow.cases.length > 0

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
    <>
      <AppNav onApplicationClick={guardDashboard} />
      <div className="application-layout">
        <nav className="application-sidebar" aria-label="Application">
          <NavLink to="/dashboard" className="application-sidebar-back" onClick={guardDashboard}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M19 12H5m0 0 6-6m-6 6 6 6" />
            </svg>
            Dashboard
          </NavLink>
          <p className="application-sidebar-name">{applicationName}</p>
          <p className="application-sidebar-hint">Refreshing or closing this tab, signing out, or letting your session expire clears all applications in this tab.</p>
          {STEPS.map((step) => (step.needsCases && !hasCases ? (
            <span key={step.to} className="is-disabled" aria-disabled="true" aria-describedby="application-steps-hint">
              {step.label}
            </span>
          ) : (
            <NavLink key={step.to} to={step.to} className={linkClass}>{step.label}</NavLink>
          )))}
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
    </>
  )
}
