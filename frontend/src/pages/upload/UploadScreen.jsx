import { useState } from 'react'
import { uploadSpreadsheet } from '../../api/upload.js'
import AppNav from '../../shared/AppNav.jsx'
import FileDropzone from './FileDropzone.jsx'
import ExtractedInfo from './ExtractedInfo.jsx'
import ApplicationSummary from './ApplicationSummary.jsx'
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
    setSelectedCaseIds((ids) =>
      ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id],
    )
  }

  return (
    <>
      <AppNav />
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
