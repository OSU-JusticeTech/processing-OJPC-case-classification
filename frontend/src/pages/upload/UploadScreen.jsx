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
  const { workflow, setWorkflow } = useWorkflow()
  const { fileName, data, selectedCaseIds } = workflow.upload
  const [error, setError] = useState(null)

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
import './UploadScreen.css'

export default function UploadScreen() {
  const [fileName, setFileName] = useState(null)
  const [error, setError] = useState(null)
  const [data, setData] = useState(null)
  const [selectedCaseIds, setSelectedCaseIds] = useState([])

  function clearUpload() {
    setFileName(null)
    setError(null)
    setData(null)
    setSelectedCaseIds([])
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
      setData(result)
      // Eligible cases start checked, but allow users to uncheck any the client isn't filing
      setSelectedCaseIds(result.cases.filter((c) => c.eligible).map((c) => c.id))
      setFileName(file.name)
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
    setSelectedCaseIds((ids) =>
      ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id],
    )
  }

  return (
    <>
      <AppNav />
    <main className="page">
      <main className="upload-page">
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
          {/* TODO: navigate to the review & edit page once it exists */}
          <button
            type="button"
            className="button-next"
            disabled={selectedCaseIds.length === 0}
            onClick={goToClientInfo}
          >
            Next
          >
            Review and edit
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
