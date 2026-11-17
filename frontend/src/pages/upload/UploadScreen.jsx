import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { uploadSpreadsheet } from '../../api/upload.js'
import AppNav from '../../shared/AppNav.jsx'
import FileDropzone from './FileDropzone.jsx'
import ExtractedInfo from './ExtractedInfo.jsx'
import ApplicationSummary from './ApplicationSummary.jsx'
import { clientFromSpreadsheet } from '../client-info/clientInfo.js'
import { useWorkflow } from '../../state/WorkflowContext.jsx'
import { useAuth } from '../auth/AuthContext.jsx'
import { sessionVersion, createSessionObjectUrl, revokeSessionObjectUrl } from '../../state/sessionData.js'
import './UploadScreen.css'

export default function UploadScreen() {
  const navigate = useNavigate()
  const { workflow, setWorkflow } = useWorkflow()
  const { mode, client: authClient } = useAuth()
  const { fileName, data, selectedCaseIds } = workflow.upload
  const [error, setError] = useState(null)
  const [sampleBusy, setSampleBusy] = useState(false)

  async function downloadSample() {
    const version = sessionVersion()
    setSampleBusy(true)
    setError(null)
    try {
      const response = await authClient.request('submission', '/api/auth/dev/sample')
      if (!response.ok) throw new Error('The synthetic spreadsheet could not be downloaded. Try again.')
      const url = createSessionObjectUrl(await response.blob(), version)
      const link = document.createElement('a')
      link.href = url
      link.download = 'synthetic-CHS.xlsx'
      document.body.append(link)
      link.click()
      link.remove()
      revokeSessionObjectUrl(url)
    } catch (err) {
      setError(err.message || 'The synthetic spreadsheet could not be downloaded.')
    } finally { setSampleBusy(false) }
  }

  function clearUpload() {
    setError(null)
    setWorkflow((current) => ({
      ...current,
      upload: { fileName: null, data: null, selectedCaseIds: [] },
      client: null,
      cases: [],
      forms: null,
      signature: null,
    }))
  }

  async function handleFileSelected(file) {
    clearUpload()
    try {
      const result = await uploadSpreadsheet(file)
      // Eligible cases start checked, but allow users to uncheck any the client isn't filing
      const selected = result.cases.filter((c) => c.eligible).map((c) => c.id)
      setWorkflow((current) => ({
        ...current,
        upload: { fileName: file.name, data: result, selectedCaseIds: selected },
        client: clientFromSpreadsheet(result.client),
      }))
    } catch (err) {
      setError(err.message || 'Upload failed. Please try again.')
    }
  }

  function handleInvalidFile(message) {
    clearUpload()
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
        {mode === 'dev' && <div className="banner">
          <p>Download the synthetic CHS spreadsheet, then upload that file below. Local development accepts only signed synthetic workbooks or synthetic Processing exports. Do not upload real client data.</p>
          <button type="button" className="button-secondary" disabled={sampleBusy} onClick={downloadSample}>
            {sampleBusy ? 'Downloading synthetic spreadsheet…' : 'Download synthetic CHS spreadsheet'}
          </button>
        </div>}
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
