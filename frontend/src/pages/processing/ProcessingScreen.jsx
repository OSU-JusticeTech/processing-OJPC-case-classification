import { useEffect, useState } from 'react'
import {
  fetchEligibility,
  listStoredCases,
  lookupStoredCase,
  searchAndStoreCase,
} from '../../api/processing.js'
import AppNav from '../../shared/AppNav.jsx'
import EligibilityPanel from './EligibilityPanel.jsx'
import './ProcessingScreen.css'

function display(value) {
  if (value === null || value === undefined || value === '') return '—'
  return String(value)
}

export default function ProcessingScreen() {
  const [caseNumber, setCaseNumber] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [searchPayload, setSearchPayload] = useState(null)
  const [storedCases, setStoredCases] = useState([])
  const [caseList, setCaseList] = useState([])
  const [eligibility, setEligibility] = useState(null)

  async function refreshCaseList() {
    try {
      const result = await listStoredCases()
      setCaseList(result.cases || [])
    } catch {
      // Listing is secondary; search/view still work if this fails.
    }
  }

  useEffect(() => {
    refreshCaseList()
  }, [])

  function clearResults() {
    setError(null)
    setNotice(null)
    setSearchPayload(null)
    setStoredCases([])
    setEligibility(null)
  }

  /**
   * Load the assessment for a stored case. Failures are reported as a notice
   * rather than an error: a case can be stored and viewable while its
   * eligibility is still unavailable, and losing the case view to an
   * assessment problem would be the wrong trade.
   */
  async function loadEligibility(number) {
    try {
      setEligibility(await fetchEligibility(number))
    } catch (err) {
      setEligibility(null)
      setNotice(
        `Case loaded, but the eligibility assessment is unavailable: ${
          err.message || 'unknown error'
        }`,
      )
    }
  }

  async function handleSearch(e) {
    e.preventDefault()
    const trimmed = caseNumber.trim()
    if (!trimmed) {
      setError('Enter a case number to search.')
      return
    }

    clearResults()
    setBusy(true)
    try {
      const result = await searchAndStoreCase(trimmed)
      setSearchPayload(result.search)
      setStoredCases(result.stored_cases || [])

      if (result.search?.status === 'not_found') {
        setError(`No case found on the Clerk site for ${trimmed}.`)
      } else if (result.search?.status && result.search.status !== 'found') {
        setError(
          result.search.message ||
            `Search returned status “${result.search.status}”.`,
        )
      } else if (result.was_already_stored && !result.created_case) {
        setNotice(
          `${trimmed} was already in the database. The case row was updated and a new snapshot was appended (no duplicate case record).`,
        )
      } else if (result.created_case) {
        setNotice(`${trimmed} was retrieved and stored.`)
      } else {
        setNotice(result.search?.ingest?.message || 'Search completed.')
      }
      await refreshCaseList()
      if (result.search?.case_category !== 'civil') {
        await loadEligibility(trimmed)
      }
    } catch (err) {
      setError(err.message || 'Search failed. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function handleViewStored(e) {
    e.preventDefault()
    const trimmed = caseNumber.trim()
    if (!trimmed) {
      setError('Enter a case number to view.')
      return
    }

    clearResults()
    setBusy(true)
    try {
      const result = await lookupStoredCase(trimmed)
      setStoredCases(result.stored_cases || [])
      setNotice(`Loaded ${trimmed} from the database.`)
      const anyCriminal = (result.stored_cases || []).some(
        (record) => record.case_category !== 'civil',
      )
      if (anyCriminal) {
        await loadEligibility(trimmed)
      }
    } catch (err) {
      setError(err.message || 'Could not load that case from the database.')
    } finally {
      setBusy(false)
    }
  }

  function handleSelectListed(number) {
    setCaseNumber(number)
    clearResults()
  }

  async function handleSearchAnother() {
    setCaseNumber('')
    clearResults()
    await refreshCaseList()
  }

  return (
    <>
      <AppNav />
      <main className="processing-page">
        <p className="breadcrumb">Dashboard / Case Search</p>
        <h1>Case Search &amp; Classification</h1>
        <p className="page-intro">
          Search the Hamilton County Clerk site, store results in the Processing
          database, and review case details. Civil cases are stored as case
          records only — they are never treated as criminal convictions.
        </p>

        <section className="card">
          <h2 className="card-title">Search or Retrieve a Case</h2>
          <form className="search-form" onSubmit={handleSearch}>
            <label htmlFor="case-number" className="field-label">
              Case number
            </label>
            <div className="search-row">
              <input
                id="case-number"
                type="text"
                value={caseNumber}
                onChange={(e) => setCaseNumber(e.target.value)}
                placeholder="e.g. B 1700608"
                autoComplete="off"
                disabled={busy}
              />
              <button type="submit" className="button-primary" disabled={busy}>
                {busy ? 'Working…' : 'Search Clerk & Store'}
              </button>
              <button
                type="button"
                className="button-secondary"
                disabled={busy}
                onClick={handleViewStored}
              >
                View Stored
              </button>
            </div>
          </form>
          <p className="hint">
            Searching again updates the existing case row and replaces charge
            rows; snapshots are append-only evidence and are not duplicated as
            case records.
          </p>
          {error && (
            <p className="banner banner--error" role="alert">
              {error}
            </p>
          )}
          {notice && !error && (
            <p className="banner banner--success" role="status">
              {notice}
            </p>
          )}
          <div className="action-row">
            <button
              type="button"
              className="button-secondary"
              onClick={handleSearchAnother}
              disabled={busy}
            >
              Search another case
            </button>
          </div>
        </section>

        {searchPayload && (
          <section className="card">
            <h2 className="card-title">Clerk Search Result</h2>
            <div className="client-info">
              <Field label="Case number" value={searchPayload.case_number} />
              <Field label="Status" value={searchPayload.status} />
              <Field label="Court" value={searchPayload.court} />
              <Field label="Category" value={searchPayload.case_category} />
              <Field label="Case status" value={searchPayload.case_status} />
              <Field
                label="DB action"
                value={
                  searchPayload.ingest?.created_case
                    ? 'Created new case'
                    : 'Updated existing case'
                }
              />
            </div>
            {searchPayload.message && (
              <p className="hint">{searchPayload.message}</p>
            )}
            {searchPayload.fields?.length > 0 && (
              <div className="case-group">
                <h3 className="case-group-title">Summary fields</h3>
                <table className="case-table">
                  <thead>
                    <tr>
                      <th>Field</th>
                      <th>Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {searchPayload.fields.map((field) => (
                      <tr key={`${field.label}-${field.value}`}>
                        <td>{field.label}</td>
                        <td>{field.value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <ChargesBlock
              applicable={searchPayload.charges_applicable}
              category={searchPayload.case_category}
              charges={searchPayload.convictions}
              fromSearch
            />
          </section>
        )}

        {storedCases.map((caseRecord) => (
          <section className="card" key={caseRecord.id}>
            <h2 className="card-title">Stored Case</h2>
            <div className="client-info">
              <Field label="Case id" value={caseRecord.id} />
              <Field label="Case number" value={caseRecord.case_number} />
              <Field label="Court" value={caseRecord.court} />
              <Field label="Category" value={caseRecord.case_category} />
              <Field label="Status" value={caseRecord.status} />
              <Field label="Judge" value={caseRecord.judge} />
            </div>
            {caseRecord.snapshot && (
              <div className="case-group">
                <h3 className="case-group-title">Latest linked snapshot</h3>
                <div className="client-info">
                  <Field label="Snapshot id" value={caseRecord.snapshot.id} />
                  <Field
                    label="Retrieved at"
                    value={caseRecord.snapshot.retrieved_at}
                  />
                  <Field label="Parser" value={caseRecord.snapshot.parser_version} />
                  <Field label="Source" value={caseRecord.snapshot.source} />
                </div>
              </div>
            )}
            <ChargesBlock
              applicable={caseRecord.charges_applicable}
              category={caseRecord.case_category}
              charges={caseRecord.charges}
            />
          </section>
        ))}

        <EligibilityPanel
          payload={eligibility}
          busy={busy}
          onRefresh={setEligibility}
        />

        <section className="card">
          <h2 className="card-title">Cases in Database</h2>
          {caseList.length === 0 ? (
            <p className="hint empty-state">No cases stored yet.</p>
          ) : (
            <table className="case-table">
              <thead>
                <tr>
                  <th>Case number</th>
                  <th>Court</th>
                  <th>Category</th>
                  <th>Status</th>
                  <th aria-label="Open" />
                </tr>
              </thead>
              <tbody>
                {caseList.map((row) => (
                  <tr key={row.id}>
                    <td>{row.case_number}</td>
                    <td>{display(row.court)}</td>
                    <td>{display(row.case_category)}</td>
                    <td>{display(row.status)}</td>
                    <td>
                      <button
                        type="button"
                        className="link-button"
                        onClick={() => handleSelectListed(row.case_number)}
                      >
                        Use
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </main>
    </>
  )
}

function Field({ label, value }) {
  return (
    <div>
      <p className="field-label">{label}</p>
      <p className="field-value">{display(value)}</p>
    </div>
  )
}

function ChargesBlock({ applicable, category, charges, fromSearch = false }) {
  if (category === 'civil' || applicable === false) {
    return (
      <div className="case-group">
        <h3 className="case-group-title">Charges / counts</h3>
        <p className="hint">
          Civil case — no charge or conviction rows (by design).
        </p>
      </div>
    )
  }

  const rows = charges || []
  return (
    <div className="case-group">
      <h3 className="case-group-title">
        {fromSearch ? 'Charges / counts (parsed)' : 'Charges / counts'}
      </h3>
      {rows.length === 0 ? (
        <p className="hint">None parsed.</p>
      ) : (
        <table className="case-table">
          <thead>
            <tr>
              <th>Count</th>
              <th>Offense</th>
              <th>Statute</th>
              <th>Degree</th>
              <th>Disposition</th>
              {!fromSearch && <th>Disp. date</th>}
              {!fromSearch && <th>Outcome</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={`${row.count_number ?? 'x'}-${row.raw_offense_text}-${index}`}>
                <td>{display(row.count_number)}</td>
                <td>{display(row.raw_offense_text)}</td>
                <td>{display(row.raw_statute_code)}</td>
                <td>{display(row.degree)}</td>
                <td>{display(row.disposition_raw)}</td>
                {!fromSearch && <td>{display(row.disposition_date)}</td>}
                {!fromSearch && <td>{display(row.outcome)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
