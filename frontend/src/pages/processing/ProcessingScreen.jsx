import { useState } from 'react'
import { saveValidation, searchAndStoreCase } from '../../api/processing.js'
import AppNav from '../../shared/AppNav.jsx'
import { clearDocumentCache } from './documentCache.js'
import ResultStep from './ResultStep.jsx'
import SearchStep from './SearchStep.jsx'
import SummaryStep from './SummaryStep.jsx'
import ValidationStep from './ValidationStep.jsx'
import './ProcessingScreen.css'

const STEP_SEARCH = 'search'
const STEP_RESULT = 'result'
const STEP_VALIDATE = 'validate'
const STEP_SUMMARY = 'summary'

export default function ProcessingScreen() {
  const [step, setStep] = useState(STEP_SEARCH)
  const [caseNumber, setCaseNumber] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [source, setSource] = useState(null)
  const [caseRecord, setCaseRecord] = useState(null)
  const [signature, setSignature] = useState(null)

  function resetToSearch() {
    clearDocumentCache()
    setStep(STEP_SEARCH)
    setCaseNumber('')
    setBusy(false)
    setError(null)
    setNotice(null)
    setSource(null)
    setCaseRecord(null)
    setSignature(null)
  }

  async function handleSearch(e) {
    e.preventDefault()
    const trimmed = caseNumber.trim()
    if (!trimmed) {
      setError('Enter a case number to search.')
      return
    }

    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      const result = await searchAndStoreCase(trimmed)
      const status = result.search?.status

      if (status === 'not_found') {
        setError(`No case found on the Clerk site for ${trimmed}.`)
        return
      }
      if (status && status !== 'found') {
        setError(
          result.search?.message ||
            `Search returned status “${status}”.`,
        )
        return
      }

      const record = result.case || result.stored_cases?.[0]
      if (!record) {
        setError('Search completed but no case information was returned.')
        return
      }

      setCaseRecord(record)
      setSource(result.source || (result.was_already_stored ? 'database' : 'clerk'))
      setNotice(
        result.notice ||
          (result.was_already_stored
            ? `Loaded stored case ${trimmed}.`
            : `${trimmed} was retrieved from the Clerk and stored.`),
      )
      setStep(STEP_RESULT)
    } catch (err) {
      setError(err.message || 'Search failed. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function handleConfirmed({ client, case: caseFields, charges, signature: sig }) {
    setBusy(true)
    setError(null)
    try {
      const saved = await saveValidation({
        case_id: caseRecord.id,
        client,
        case: caseFields,
        charges,
        signed_by: sig?.signedBy,
      })
      setCaseRecord(saved.case || caseRecord)
      setSignature(sig)
      setStep(STEP_SUMMARY)
    } catch (err) {
      setError(err.message || 'Could not save validation.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <AppNav />
      {step === STEP_SEARCH && (
        <SearchStep
          caseNumber={caseNumber}
          setCaseNumber={setCaseNumber}
          busy={busy}
          error={error}
          onSearch={handleSearch}
        />
      )}
      {step === STEP_RESULT && (
        <ResultStep
          caseRecord={caseRecord}
          notice={notice}
          source={source}
          onBack={resetToSearch}
          onValidate={() => {
            setError(null)
            setStep(STEP_VALIDATE)
          }}
        />
      )}
      {step === STEP_VALIDATE && (
        <ValidationStep
          caseRecord={caseRecord}
          busy={busy}
          error={error}
          onBack={() => {
            setError(null)
            setStep(STEP_RESULT)
          }}
          onConfirmed={handleConfirmed}
        />
      )}
      {step === STEP_SUMMARY && (
        <SummaryStep
          caseRecord={caseRecord}
          signature={signature}
          onHome={resetToSearch}
        />
      )}
    </>
  )
}
