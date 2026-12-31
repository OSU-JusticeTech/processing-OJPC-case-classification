import { useEffect, useRef, useState } from 'react'
import {
  attachCasesFromName,
  saveValidation,
  searchAndStoreCase,
  searchByName,
} from '../../api/processing.js'
import AppNav from '../../shared/AppNav.jsx'
import { useAuth } from '../auth/AuthContext.jsx'
import { clearDocumentCache } from './documentCache.js'
import ResultStep from './ResultStep.jsx'
import NameResultsStep from './NameResultsStep.jsx'
import SearchStep from './SearchStep.jsx'
import SummaryStep from './SummaryStep.jsx'
import ValidationStep from './ValidationStep.jsx'
import './ProcessingScreen.css'

const STEP_SEARCH = 'search'
// The candidates page: who the Clerk has under a name, for a paralegal to
// choose between. The tool never chooses.
const STEP_NAME = 'name'
const STEP_RESULT = 'result'
const STEP_VALIDATE = 'validate'
const STEP_SUMMARY = 'summary'

/** What is missing after a pull that did not finish, and how to resume it. */
function unfinished(left, total) {
  return `${left} of ${total} cases are not on the record yet, so it is incomplete. Pull the same listings again to continue; cases already pulled are not requested again.`
}

export default function ProcessingScreen() {
  const { mode } = useAuth()
  const [step, setStep] = useState(STEP_SEARCH)
  const [caseNumber, setCaseNumber] = useState('')
  const [nameQuery, setNameQuery] = useState({
    last_name: '',
    first_name: '',
    date_of_birth: '',
  })
  const [nameResults, setNameResults] = useState(null)
  // The person confirmed from a name search, and the cases to validate for
  // them in turn. Null when the reviewer started from a case number.
  const [person, setPerson] = useState(null)
  const [busy, setBusy] = useState(false)
  // Progress of a pull that takes several requests, and the way to end it.
  const [pull, setPull] = useState(null)
  const stopPull = useRef(false)
  // Leaving the page ends it too, or it would keep asking the Clerk unseen.
  useEffect(
    () => () => {
      stopPull.current = true
    },
    [],
  )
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
    setPerson(null)
    setNameResults(null)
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
  async function runSearch(
    trimmed,
    { forceRefresh = false, nextStep = STEP_RESULT } = {},
  ) {
    setError(null)
    setNotice(null)
    setAnomalies([])
    setBusy(true)
    try {
      const result = await searchAndStoreCase(trimmed, { forceRefresh })
      const status = result.search?.status

      if (status === 'not_found') {
        setError(mode === 'dev' ? `No synthetic case found for ${trimmed}. Try SYN-1001 through SYN-1012.` : `No case found on the Clerk site for ${trimmed}.`)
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
          : mode === 'dev'
          ? result.notice || `Loaded synthetic case ${trimmed}.`
          : forceRefresh
            ? `${trimmed} was re-retrieved from the Clerk.`
            : result.notice ||
              (result.was_already_stored
                ? `Loaded stored case ${trimmed}.`
                : `${trimmed} was retrieved from the Clerk and stored.`),
      )
      setStep(nextStep)
    } catch (err) {
      setError(err.message || 'Search failed. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function handleNameSearch(e) {
    e?.preventDefault?.()
    if (!(nameQuery.last_name || '').trim()) return
    setBusy(true)
    setError(null)
    try {
      const result = await searchByName(nameQuery)
      // A search that could not be answered is not a search that found nobody.
      if (result.status !== 'found' && result.status !== 'not_found') {
        setError(result.message || 'Name search failed. Please try again.')
        return
      }
      setNameResults(result)
      setStep(STEP_NAME)
    } catch (err) {
      setError(err.message || 'Name search failed. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  /**
   * The reviewer has confirmed who this is.
   *
   * Every case they confirmed is pulled onto one record, because the
   * felony tally in R.C. 2953.32(A)(1)(i) is counted across a person's
   * whole record and cases split across records assess as several lighter
   * histories. Then validation opens on the first case.
   */
  async function handleChooseCandidate(selection) {
    const total = selection.case_numbers.length
    let remaining = selection.case_numbers
    let clientId = null
    const pulled = new Set()
    let failed = 0
    const messages = []

    stopPull.current = false
    setBusy(true)
    setError(null)
    setPull({ done: 0, total, stopping: false })
    try {
      // A few cases per request, so the reviewer can see it moving and stop
      // it. The API spaces its own requests to the Clerk.
      while (remaining.length > 0 && !stopPull.current) {
        const outcome = await attachCasesFromName(
          selection.name,
          selection.date_of_birth,
          remaining,
          clientId,
        )
        const next = outcome.deferred || []
        clientId = outcome.client_id ?? clientId
        for (const number of outcome.pulled || []) pulled.add(number)
        failed += outcome.failed?.length || 0
        for (const record of outcome.left_behind || []) {
          messages.push(
            `The record “${record.name}” keeps ${record.case_count} other ${
              record.case_count === 1 ? 'case' : 'cases'
            } you did not tick. If they are this client’s too, merge the two records in Stored cases.`,
          )
        }
        const stuck = next.length >= remaining.length
        remaining = next
        setPull((current) => ({ ...current, done: total - remaining.length }))
        if (outcome.stopped || stuck) {
          setError(
            `${outcome.stopped || 'The pull stopped.'} ${unfinished(remaining.length, total)}`,
          )
          return
        }
      }

      if (remaining.length > 0) {
        setError(`Stopped. ${unfinished(remaining.length, total)}`)
        return
      }
      // In the order they were confirmed, not the order they arrived.
      const cases = selection.case_numbers.filter((n) => pulled.has(n))
      if (cases.length === 0) {
        setError('None of those cases could be retrieved.')
        return
      }
      if (failed) {
        messages.unshift(
          `${failed} of ${total} cases could not be retrieved, so this record is incomplete.`,
        )
      }
      setPerson({ name: selection.name, cases, message: messages.join(' ') })
      setCaseNumber(cases[0])
      await runSearch(cases[0], { nextStep: STEP_VALIDATE })
    } catch (err) {
      setError(
        `${err.message || 'Could not pull those cases.'} ${unfinished(remaining.length, total)}`,
      )
    } finally {
      setBusy(false)
      setPull(null)
    }
  }

  // Where this case sits among the confirmed person's, and how to move on.
  const position = person ? person.cases.indexOf(caseRecord?.case_number) : -1
  const nextCase = position >= 0 ? person.cases[position + 1] : undefined
  const queue =
    position >= 0
      ? {
          name: person.name,
          message: person.message,
          position: position + 1,
          total: person.cases.length,
          onNext: nextCase
            ? () => {
                setCaseNumber(nextCase)
                return runSearch(nextCase, { nextStep: STEP_VALIDATE })
              }
            : null,
        }
      : null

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
      {mode === 'dev' && <p className="banner">Try synthetic case <strong>SYN-1001</strong> (available: SYN-1001 through SYN-1012). Local development uses synthetic cases and does not query live court records.</p>}
      {step === STEP_SEARCH && (
        <SearchStep
          development={mode === 'dev'}
          caseNumber={caseNumber}
          setCaseNumber={setCaseNumber}
          busy={busy}
          error={error}
          onSearch={handleSearch}
          nameQuery={nameQuery}
          setNameQuery={setNameQuery}
          onNameSearch={handleNameSearch}
        />
      )}
      {step === STEP_NAME && (
        <NameResultsStep
          query={nameResults?.query}
          groups={nameResults?.groups || []}
          busy={busy}
          error={error}
          pull={pull}
          onStop={() => {
            stopPull.current = true
            setPull((current) => current && { ...current, stopping: true })
          }}
          onChoose={handleChooseCandidate}
          onBack={() => {
            setNameResults(null)
            setError(null)
            setStep(STEP_SEARCH)
          }}
        />
      )}
      {step === STEP_RESULT && (
        <ResultStep
          development={mode === 'dev'}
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
          key={caseRecord?.id}
          queue={queue}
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
          queue={queue}
          busy={busy}
          error={error}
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
