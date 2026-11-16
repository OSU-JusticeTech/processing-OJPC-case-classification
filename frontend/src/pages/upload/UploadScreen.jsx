import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { uploadSpreadsheet } from '../../api/upload.js'
import AppNav from '../../shared/AppNav.jsx'
import FileDropzone from './FileDropzone.jsx'
import ExtractedInfo from './ExtractedInfo.jsx'
import ApplicationSummary from './ApplicationSummary.jsx'
import { clientFromSpreadsheet } from '../client-info/clientInfo.js'
import { useWorkflow } from '../../state/WorkflowContext.jsx'
import './UploadScreen.css'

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

  async function handleFileSelected(file) {
    setError(null)
    const targetSessionId = activeSessionId
    const targetIsDraft = Boolean(
      targetSessionId && !workflow.upload.data && !workflow.client && workflow.cases.length === 0,
    )
    try {
      const result = await uploadSpreadsheet(file)
      // Eligible cases start checked, but allow users to uncheck any the client isn't filing
      const selected = result.cases.filter((c) => c.eligible).map((c) => c.id)
      const nextWorkflow = {
        ...workflow,
        upload: { fileName: file.name, data: result, selectedCaseIds: selected },
        client: clientFromSpreadsheet(result.client),
        cases: [],
        forms: null,
        signature: null,
      }
      if (targetIsDraft) {
        if (!updateSession(targetSessionId, nextWorkflow)) {
          setError('This client session was removed before the upload finished.')
        }
      } else {
        createSession(nextWorkflow, { activate: isActiveSession(targetSessionId) })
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
    setWorkflow((current) => ({ ...current, cases, forms: null, signature: null }))
    navigate('/client-info')
  }

  return (
    <>
      <AppNav />
    <main className="page upload-page">
      <p className="breadcrumb">Dashboard / New Case</p>
      <h1>Start a New Application</h1>

      <section className="card">
        <h2 className="card-title">Upload Eligibility Spreadsheet</h2>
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
        <h2 className="card-title">Extracted Information</h2>
        <ExtractedInfo
          data={data}
          selectedCaseIds={selectedCaseIds}
          onToggleCase={toggleCase}
        />
      </section>

      <section className="card">
        <h2 className="card-title">Application Preparation Summary</h2>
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
    </>
  )
}
