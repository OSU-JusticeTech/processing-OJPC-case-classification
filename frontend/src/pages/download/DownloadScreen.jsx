import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import AppNav from '../../shared/AppNav.jsx'
import { COURTS, FORM_TITLES } from '../applications/ApplicationsScreen.jsx'
import { formatDate } from '../upload/ExtractedInfo.jsx'
import { useWorkflow } from '../../state/WorkflowContext.jsx'
import './DownloadScreen.css'

// Today as YYYY-MM-DD in local time, for the date input
function today() {
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

function DownloadIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 4v11m0 0-5-5m5 5 5-5M5 20h14" />
    </svg>
  )
}

// Final page: the attorney signs off, then downloads each court's application PDFs.
// Client, cases and form edits are passed in from Review & Edit through route state.
export default function DownloadScreen() {
  const navigate = useNavigate()
  const { workflow, setWorkflow } = useWorkflow()
  const { client, cases } = workflow
  const forms = workflow.forms ?? {}
  const [attorneyName, setAttorneyName] = useState(workflow.signature?.attorneyName ?? '')
  const [signedDate, setSignedDate] = useState(workflow.signature?.signedDate ?? today())
  const [confirmed, setConfirmed] = useState(false)
  const [acknowledged, setAcknowledged] = useState(false)

  if (!client || cases.length === 0) {
    return <Navigate to="/upload" replace />
  }

  // Only courts with a Hamilton County form have PDFs to download
  const courts = COURTS.filter(
    (court) => FORM_TITLES[court.courtForm] && cases.some((c) => c.courtForm === court.courtForm),
  )
  const filled = attorneyName.trim() !== '' && signedDate !== ''

  // Pass the data back so Review & Edit keeps the edits. The forms can change there, so
  // only the name and date are kept and the attorney signs again on returning.
  function goToApplications() {
    saveSignature()
    navigate('/applications')
  }

  function saveSignature(patch = {}) {
    const signature = { attorneyName, signedDate, ...patch }
    setWorkflow((current) => ({ ...current, signature }))
    if (patch.attorneyName !== undefined) setAttorneyName(patch.attorneyName)
    if (patch.signedDate !== undefined) setSignedDate(patch.signedDate)
  }

  // Signing again needs the acknowledgement again
  function resign() {
    setConfirmed(false)
    setAcknowledged(false)
  }

  return (
    <>
      <AppNav />
    <main className="page">
      <p className="breadcrumb">Dashboard / {client.fullName} / Sign &amp; Download</p>
      <h1>Sign &amp; Download</h1>

      <section className="card">
        <h2 className="card-title">Attorney Sign-off</h2>
        {confirmed ? (
          <div className="client-info sign-off">
            <div>
              <p className="field-label">Attorney name</p>
              <p className="field-value">{attorneyName}</p>
            </div>
            <div>
              <p className="field-label">Date</p>
              <p className="field-value">{formatDate(signedDate)}</p>
            </div>
          </div>
        ) : (
          <div className="client-info sign-off">
            <div>
              <p className="field-label">
                <label htmlFor="attorney-name">Attorney name</label>
              </p>
                <input
                  id="attorney-name"
                  value={attorneyName}
                  onChange={(event) => saveSignature({ attorneyName: event.target.value })}
                />
            </div>
            <div>
              <p className="field-label">
                <label htmlFor="signed-date">Date</label>
              </p>
                <input
                  id="signed-date"
                  type="date"
                  value={signedDate}
                  onChange={(event) => saveSignature({ signedDate: event.target.value })}
                />
            </div>
          </div>
        )}
        <label className="sign-off-acknowledge">
          <input
            type="checkbox"
            checked={acknowledged}
            disabled={confirmed}
            onChange={(e) => setAcknowledged(e.target.checked)}
          />
          By signing, I confirm I have reviewed these applications and the information is accurate and
          complete to the best of my knowledge.
        </label>
        <div className="sign-off-actions">
          {confirmed ? (
            <button type="button" className="button-back" onClick={resign}>
              Resign
            </button>
          ) : (
            <button
              type="button"
              className="button-next"
              disabled={!filled || !acknowledged}
              onClick={() => setConfirmed(true)}
            >
              Sign
            </button>
          )}
        </div>
      </section>

      <section className="card">
        <div className="download-header">
          <h2 className="card-title">Download Applications</h2>
          {/* TODO: generate and download every court's filled PDFs (MR-17) */}
          <button type="button" className="button-back" disabled={!confirmed}>
            <DownloadIcon />
            Download all
          </button>
        </div>
        {courts.map((court) => (
          <div key={court.courtForm} className="download-court">
            <h3 className="download-court-title">{FORM_TITLES[court.courtForm]}</h3>
            <ul className="download-list">
              {cases
                .filter((c) => c.courtForm === court.courtForm)
                .map((c) => {
                  const caseNumber = forms[c.id]?.caseNumber || c.caseNumber
                  const label = `Download PDF for ${caseNumber}`
                  return (
                    <li key={c.id}>
                      <span className="download-case-number">{caseNumber}</span>
                      {/* TODO: generate and download the filled court PDF (MR-17) */}
                      <button
                        type="button"
                        className="button-icon"
                        aria-label={label}
                        title={label}
                        disabled={!confirmed}
                      >
                        <DownloadIcon />
                      </button>
                    </li>
                  )
                })}
            </ul>
          </div>
        ))}
        {!confirmed && <p className="hint">Sign to confirm and download the application packets</p>}
      </section>

      <div className="page-nav">
        <button type="button" className="button-back" onClick={goToApplications}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M19 12H5m0 0 6-6m-6 6 6 6" />
          </svg>
          Back
        </button>
      </div>
    </main>
    </>
  )
}
