import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { uploadSpreadsheet } from '../../api/upload.js'
import FileDropzone from './FileDropzone.jsx'
import ExtractedInfo from './ExtractedInfo.jsx'
import ApplicationSummary from './ApplicationSummary.jsx'
import { clientFromSpreadsheet } from '../client-info/clientInfo.js'
import { createInitialWorkflow, useWorkflow } from '../../state/WorkflowContext.jsx'
import SaveDialog from './SaveDialog.jsx'
import './UploadScreen.css'
import Breadcrumb from '../../shared/Breadcrumb.jsx'

export default function UploadScreen() {
  const navigate = useNavigate()
  const {
    workflow,
    activeSessionId,
    setWorkflow,
    createSession,
    updateSession,
    isActiveSession,
  } = useWorkflow()
  const { fileName, data, selectedCaseIds } = workflow.upload
  const [error, setError] = useState(null)
  // File waiting on the Replace / Start new / Cancel choice
  const [pendingFile, setPendingFile] = useState(null)
  // A saved application has been past this page, so its work is kept unless the user
  // chooses to replace it. A draft (new, not yet past Upload) is simply replaced.
  const isSavedWithData = Boolean(activeSessionId && !workflow.draft && data)

  function handleFileSelected(file) {
    setError(null)
    if (isSavedWithData) {
      setPendingFile(file)
    } else {
      uploadFile(file, { asNewApplication: false })
    }
  }

  function choose(asNewApplication) {
    const file = pendingFile
    setPendingFile(null)
    uploadFile(file, { asNewApplication })
  }

  async function uploadFile(file, { asNewApplication }) {
    const targetSessionId = activeSessionId
    try {
      const result = await uploadSpreadsheet(file)
      // Eligible cases start checked, but allow users to uncheck any the client isn't filing
      const selected = result.cases.filter((c) => c.eligible).map((c) => c.id)
      const uploaded = {
        upload: { fileName: file.name, data: result, selectedCaseIds: selected },
        client: clientFromSpreadsheet(result.client),
        cases: [],
        forms: null,
        signature: null,
      }
      if (asNewApplication || !targetSessionId) {
        createSession(
          { ...createInitialWorkflow(), ...uploaded, draft: true },
          { activate: isActiveSession(targetSessionId) },
        )
      } else if (!updateSession(targetSessionId, { ...workflow, ...uploaded })) {
        setError('This application was removed before the upload finished.')
      }
    } catch (err) {
      setError(err.message || 'Upload failed. Please try again.')
    }
  }

  function handleInvalidFile(message) {
    setError(message)
  }

  function toggleCase(id) {
    setWorkflow((current) => {
      const ids = current.upload.selectedCaseIds
      return {
        ...current,
        upload: {
          ...current.upload,
          selectedCaseIds: ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id],
        },
      }
    })
  }

  function goToClientInfo() {
    const cases = data.cases
      .filter((c) => selectedCaseIds.includes(c.id))
      .map((caseInfo) => ({
        ...caseInfo,
        category: caseInfo.category ?? (caseInfo.resultType === 'CONVICTION' ? 'CONVICTION' : 'NON_CONVICTION'),
        courtForm: caseInfo.courtForm ?? (
          caseInfo.court === 'HamCo CP' ? 'COMMON_PLEAS' :
            caseInfo.court === 'HamCo Muni' ? 'MUNICIPAL' : null
        ),
        resultDate: caseInfo.resultDate ?? caseInfo.convictionDate ?? caseInfo.decisionDate ?? '',
        action: caseInfo.action ?? (
          caseInfo.eligibility?.toLowerCase().includes('expunge') ? 'EXPUNGE' :
            caseInfo.eligibility?.toLowerCase().includes('seal') ? 'SEAL' : ''
        ),
      }))
    // Moving past Upload saves the application to the Dashboard
    setWorkflow((current) => ({ ...current, cases, forms: null, signature: null, draft: false }))
    navigate('/client-info')
  }

  return (
    <>
    <main className="page upload-page">
      <Breadcrumb current="New application" />
      <h1>New application</h1>

      <section className="card">
        <h2 className="card-title">Upload eligibility spreadsheet</h2>
        <FileDropzone
          onFileSelected={handleFileSelected}
          onInvalidFile={handleInvalidFile}
        />
        {error && (
          <p className="banner banner--error" role="alert">
            {error}
          </p>
        )}
        {fileName && (
          <p className="banner banner--success">{fileName} uploaded</p>
        )}
      </section>

      <section className="card">
        <h2 className="card-title">Extracted information</h2>
        <ExtractedInfo
          data={data}
          selectedCaseIds={selectedCaseIds}
          onToggleCase={toggleCase}
        />
      </section>

      <section className="card">
        <h2 className="card-title">Application preparation summary</h2>
        <div className="application-prep">
          <ApplicationSummary
            cases={data?.cases ?? []}
            selectedCaseIds={selectedCaseIds}
          />
          <button
            type="button"
            className="button-next"
            disabled={selectedCaseIds.length === 0}
            onClick={goToClientInfo}
          >
            Next
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 12h14m0 0-6-6m6 6-6 6" />
            </svg>
          </button>
        </div>
      </section>
    </main>
    {pendingFile && (
      <SaveDialog
        title="Replace this spreadsheet?"
        message={`Replacing the spreadsheet for ${workflow.client?.fullName || 'this application'} discards its client information and review edits. You can also open ${pendingFile.name} as a new application instead.`}
        onCancel={() => setPendingFile(null)}
        choices={[
          { label: 'Cancel', variant: 'plain', onClick: () => setPendingFile(null) },
          { label: 'Start new application', variant: 'secondary', onClick: () => choose(true) },
          { label: 'Replace', variant: 'danger', onClick: () => choose(false) },
        ]}
      />
    )}
    </>
  )
}
