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
  // Reasons the scrape did not pass its own checks. Non-empty means the case
  // is shown with a warning instead of being presented as reliable.
  const [anomalies, setAnomalies] = useState([])
  const [source, setSource] = useState(null)
  const [caseRecord, setCaseRecord] = useState(null)
  const [signature, setSignature] = useState(null)
  // Determination returned by the validate call. Held here rather than fetched
  // by the summary screen so what is displayed is the evaluation of exactly
  // what the reviewer signed.
  const [eligibility, setEligibility] = useState(null)
  const [eligibilityError, setEligibilityError] = useState(null)

  function resetToSearch() {
    clearDocumentCache()
    setStep(STEP_SEARCH)
    setCaseNumber('')
    setBusy(false)
    setError(null)
    setNotice(null)
    setAnomalies([])
    setSource(null)
    setCaseRecord(null)
    setSignature(null)
    setEligibility(null)
    setEligibilityError(null)
  }

  /**
   * Resolve a case number and show the result.
   *
   * forceRefresh skips the stored record and re-queries the Clerk, which is
   * the only way to correct a case saved from a stale or incomplete scrape.
   */
  async function runSearch(trimmed, { forceRefresh = false } = {}) {
    setError(null)
    setNotice(null)
    setAnomalies([])
    setBusy(true)
    try {
      const result = await searchAndStoreCase(trimmed, { forceRefresh })
      const status = result.search?.status

      if (status === 'not_found') {
        setError(`No case found on the Clerk site for ${trimmed}.`)
        return
      }
      // 'suspect' is not a failure: the case was retrieved and stored, but it
      // failed one of the scraper's checks. Showing it is right; presenting it
      // as reliable is not, so it falls through to the warning below.
      if (status && status !== 'found' && status !== 'suspect') {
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

      // The record carries its own anomalies, recomputed from the page it
      // was stored from, so a case loaded out of the database is flagged
      // just as a fresh scrape is.
      const warnings = result.search?.anomalies?.length
        ? result.search.anomalies
        : record.anomalies || []
      setAnomalies(warnings)

      setCaseRecord(record)
      setSource(result.source || (result.was_already_stored ? 'database' : 'clerk'))
      // No green banner next to a warning: a reviewer reading "retrieved and
      // stored" above "no charges could be read" takes the reassuring one.
      setNotice(
        warnings.length
          ? null
          : forceRefresh
            ? `${trimmed} was re-retrieved from the Clerk.`
            : result.notice ||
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

  async function handleSearch(e) {
    e.preventDefault()
    const trimmed = caseNumber.trim()
    if (!trimmed) {
      setError('Enter a case number to search.')
      return
    }
    await runSearch(trimmed)
  }

  async function handleConfirmed({
    client,
    case: caseFields,
    charges,
    facts,
    signature: sig,
  }) {
    setBusy(true)
    setError(null)
    try {
      // One request: save the validated fields and the reviewer-supplied facts,
      // then run the rules engine against that saved state. The summary screen
      // opens with the determination already in hand.
      const saved = await saveValidation({
        case_id: caseRecord.id,
        client,
        case: caseFields,
        charges,
        facts,
        signed_by: sig?.signedBy,
      })
      setCaseRecord(saved.case || caseRecord)
      setSignature(sig)
      setEligibility(saved.eligibility || null)
      setEligibilityError(saved.eligibility_error || null)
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
          anomalies={anomalies}
          error={error}
          source={source}
          busy={busy}
          onBack={resetToSearch}
          onRefresh={() =>
            runSearch(caseRecord?.case_number || caseNumber.trim(), {
              forceRefresh: true,
            })
          }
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
          eligibility={eligibility}
          eligibilityError={eligibilityError}
          onEligibilityRefresh={(payload) => {
            setEligibility(payload)
            setEligibilityError(null)
          }}
          onHome={resetToSearch}
        />
      )}
    </>
  )
}
