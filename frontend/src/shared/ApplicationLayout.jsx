import { NavLink, Outlet } from 'react-router-dom'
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
  const { workflow } = useWorkflow()
  const applicationName = workflow.client?.fullName || 'New application'
  // Matches the redirect to /upload these screens do when no cases are selected
  const hasCases = workflow.cases.length > 0

  return (
    <>
      <AppNav />
      <div className="application-layout">
        <nav className="application-sidebar" aria-label="Application">
          <NavLink to="/dashboard" className="application-sidebar-back">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M19 12H5m0 0 6-6m-6 6 6 6" />
            </svg>
            Dashboard
          </NavLink>
          <p className="application-sidebar-name">{applicationName}</p>
          {STEPS.map((step) => (step.needsCases && !hasCases ? (
            <span key={step.to} className="is-disabled" aria-disabled="true" aria-describedby="application-steps-hint">
              {step.label}
            </span>
          ) : (
            <NavLink key={step.to} to={step.to} className={linkClass}>{step.label}</NavLink>
          )))}
          {!hasCases && (
            <p id="application-steps-hint" className="application-sidebar-hint">
              Upload a spreadsheet and click Next to unlock the remaining steps.
            </p>
          )}
        </nav>
        <div className="application-content">
          <Outlet />
        </div>
      </div>
    </>
  )
}
