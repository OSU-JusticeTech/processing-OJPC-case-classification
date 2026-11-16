import { useRef, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import JSZip from 'jszip'
import { COURTS, FORM_TITLES } from '../applications/ApplicationsScreen.jsx'
import { commonPleasFormFromCase } from '../applications/CommonPleasForm.jsx'
import { municipalFormFromCase } from '../applications/MunicipalForm.jsx'
import { formatDate } from '../upload/ExtractedInfo.jsx'
import { generatePdf } from '../../api/forms.js'
import { useWorkflow } from '../../state/WorkflowContext.jsx'
import './DownloadScreen.css'

// Today as YYYY-MM-DD in local time, for the date input
function today() {
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

const ZIP_FOLDERS = {
  COMMON_PLEAS: 'hamilton-county-court-of-common-pleas',
  MUNICIPAL: 'hamilton-county-municipal-court',
}

function toFilenamePart(text) {
  return text.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'client'
}

function saveFile(blob, filename) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// Two cases can share a court and case number; keep both files in the ZIP
function uniqueFilename(filename, used) {
  let name = filename
  for (let n = 2; used.has(name); n++) {
    name = filename.replace(/\.pdf$/, `-${n}.pdf`)
  }
  used.add(name)
  return name
}

function DownloadIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 4v11m0 0-5-5m5 5 5-5M5 20h14" />
    </svg>
  )
}

// Final page: the reviewer (OJPC staff) signs off, then downloads each court's application PDFs.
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
  const [downloadingId, setDownloadingId] = useState(null)
  const [downloadErrors, setDownloadErrors] = useState([])
  const downloadInProgress = useRef(false)

  if (!client || cases.length === 0) {
    return <Navigate to="/upload" replace />
  }

  // Only courts with a Hamilton County form have PDFs to download
  const courts = COURTS.filter(
    (court) => FORM_TITLES[court.courtForm] && cases.some((c) => c.courtForm === court.courtForm),
  )
  const filled = attorneyName.trim() !== '' && signedDate !== ''

  // Pass the data back so Review & Edit keeps the edits. The forms can change there, so
  // only the name and date are kept and the reviewer signs again on returning.
  function goToApplications() {
    saveSignature({ signedOff: false })
    navigate('/applications')
  }

  function goToDashboard() {
    saveSignature()
    navigate('/dashboard')
  }

  // signedOff marks the application Done on the Dashboard
  function saveSignature(patch = {}) {
    const signature = { attorneyName, signedDate, signedOff: confirmed, ...patch }
    setWorkflow((current) => ({ ...current, signature }))
    if (patch.attorneyName !== undefined) setAttorneyName(patch.attorneyName)
    if (patch.signedDate !== undefined) setSignedDate(patch.signedDate)
  }

  // Signing again needs the acknowledgement again
  function resign() {
    setConfirmed(false)
    setAcknowledged(false)
    saveSignature({ signedOff: false })
  }

  function sign() {
    setConfirmed(true)
    saveSignature({ signedOff: true })
  }

  // Returns { pdf, filename }, or null after recording the case's error
  async function generateCase(caseInfo) {
    const isCommonPleas = caseInfo.courtForm === 'COMMON_PLEAS'
    const form = forms[caseInfo.id] ?? (isCommonPleas
      ? {
          ...commonPleasFormFromCase(caseInfo),
          reasons: [...(client.reasons ?? [])],
          otherReason: client.otherReasonExplanation ?? '',
        }
      : municipalFormFromCase(caseInfo))
    const caseNumber = form.caseNumber || caseInfo.caseNumber
    setDownloadingId(caseInfo.id)
    try {
      const pdf = await generatePdf(caseInfo.courtForm, client, form)
      const filename = `${isCommonPleas ? 'common-pleas' : 'municipal'}-${caseNumber.replace(/[^a-zA-Z0-9_-]/g, '-')}.pdf`
      return { pdf, filename }
    } catch (error) {
      const courtName = isCommonPleas ? 'Common Pleas' : 'Municipal Court'
      setDownloadErrors((errors) => [...errors,
        `Case ${caseNumber}: ${error.message || `Could not generate the ${courtName} PDF.`}`,
      ])
      return null
    }
  }

  // One download at a time, so a second click cannot start overlapping requests
  async function runDownload(task) {
    if (downloadInProgress.current) return
    downloadInProgress.current = true
    setDownloadErrors([])
    try {
      await task()
    } finally {
      downloadInProgress.current = false
      setDownloadingId(null)
    }
  }

  function downloadCase(caseInfo) {
    return runDownload(async () => {
      const result = await generateCase(caseInfo)
      if (result) saveFile(result.pdf, result.filename)
    })
  }

  // One ZIP of every case's PDF, a folder per court; browsers block or drop many separate downloads in a row
  function downloadAll(selectedCases) {
    return runDownload(async () => {
      const zip = new JSZip()
      const used = new Set()
      for (const caseInfo of selectedCases) {
        const result = await generateCase(caseInfo)
        if (result) {
          const path = `${ZIP_FOLDERS[caseInfo.courtForm]}/${result.filename}`
          zip.file(uniqueFilename(path, used), result.pdf)
        }
      }
      if (used.size === 0) return
      const content = await zip.generateAsync({ type: 'uint8array' })
      saveFile(new Blob([content], { type: 'application/zip' }),
        `sealing-expungement-applications-${toFilenamePart(client.fullName ?? '')}.zip`)
    })
  }

  return (
    <>
    <main className="page">
      <p className="breadcrumb">Dashboard / {client.fullName} / Sign &amp; Download</p>
      <h1>Sign &amp; Download</h1>

      <section className="card">
        <h2 className="card-title">Sign-off</h2>
        {confirmed ? (
          <div className="client-info sign-off">
            <div>
              <p className="field-label">Reviewer name</p>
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
                <label htmlFor="attorney-name">Reviewer name</label>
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
        {/*
          TODO(disclaimer): Before this box can be checked, open a popup with the full disclaimer
          language (the law student team is providing the text). The reviewer must read it and
          click Confirm; only then is the box checked. Closing the popup without confirming leaves
          it unchecked. Unchecking needs no popup.
        */}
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
              onClick={sign}
            >
              Sign
            </button>
          )}
        </div>
      </section>

      <section className="card">
        <div className="download-header">
          <h2 className="card-title">Download Applications</h2>
          <button
            type="button"
            className="button-back"
            disabled={!confirmed || downloadingId !== null}
            aria-busy={downloadingId !== null}
            onClick={() => downloadAll(cases.filter((item) =>
              item.courtForm === 'COMMON_PLEAS' || item.courtForm === 'MUNICIPAL'))}
          >
            <DownloadIcon />
            Download all
          </button>
        </div>
        {downloadErrors.length > 0 && (
          <div className="required-missing" role="alert">
            {downloadErrors.map((error, index) => <p key={index}>{error}</p>)}
          </div>
        )}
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
                      <button
                        type="button"
                        className="button-icon"
                        aria-label={label}
                        aria-busy={downloadingId === c.id}
                        title={label}
                        disabled={!confirmed || downloadingId !== null}
                        onClick={() => downloadCase(c)}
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
        <button type="button" className="button-next" onClick={goToDashboard}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 11.5 12 4l9 7.5M5.5 9.5V20h5v-5h3v5h5V9.5" />
          </svg>
          Dashboard
        </button>
      </div>
    </main>
    </>
  )
}
