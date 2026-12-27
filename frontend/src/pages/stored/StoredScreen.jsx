import { useEffect, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import {
  checkStoredIntegrity,
  fetchEligibility,
  listPeople,
  listStoredCases,
  lookupStoredCase,
  mergePeople,
  separateCase,
} from '../../api/processing.js'
import AppNav from '../../shared/AppNav.jsx'
import EligibilityPanel from '../processing/EligibilityPanel.jsx'
// Shared page chrome (.card, .case-table, .button-*, .banner, ...) is defined
// in ProcessingScreen.css. Importing it rather than restating the rules keeps
// this page visually identical to the search page by construction.
import '../processing/ProcessingScreen.css'
import './StoredScreen.css'
import Breadcrumb from '../../shared/Breadcrumb.jsx'
import ParseWarning from '../../shared/ParseWarning.jsx'

function display(value) {
  if (value === null || value === undefined || value === '') return '—'
  return String(value)
}

/** Match a row against the filter across every field a reviewer might type. */
function matches(row, query) {
  if (!query) return true
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return [
    row.id,
    row.case_number,
    row.court,
    row.case_category,
    row.status,
    row.judge,
    row.client_name,
  ].some((field) => String(field ?? '').toLowerCase().includes(needle))
}

export default function StoredScreen() {
  const [cases, setCases] = useState([])
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [selected, setSelected] = useState(null)
  const [detail, setDetail] = useState([])
  const [eligibility, setEligibility] = useState(null)
  const [detailBusy, setDetailBusy] = useState(false)
  // Stored records checked against the pages they came from. Runs on load
  // rather than on a button, because drift nobody goes looking for is
  // exactly the kind that reaches a reviewer.
  const [drift, setDrift] = useState(null)
  // Whether the assessment covers this case alone or the person's whole
  // record. The statute counts felonies across the record, so for anybody
  // with more than one case these are two different answers.
  const [wholeRecord, setWholeRecord] = useState(false)
  const [people, setPeople] = useState([])
  const [mergeInto, setMergeInto] = useState('')
  const [merging, setMerging] = useState(false)
  const location = useLocation()
  // Case Search hands the stored case number over on a successful search.
  const arrivedWith = location.state?.caseNumber

  async function refresh() {
    setLoading(true)
    setError(null)
    try {
      const result = await listStoredCases()
      setCases(result.cases || [])
      try {
        setPeople((await listPeople()).clients || [])
      } catch {
        // The merge control is the only thing that needs this; the page
        // works without it.
        setPeople([])
      }
    } catch (err) {
      setError(err.message || 'Could not load stored cases.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    refresh()
  }, [])

  // Deliberately quiet about its own failures. This is a background check on
  // somebody else's task: if it cannot run, the page it is on still works,
  // and an error banner about a check nobody asked for would be noise.
  useEffect(() => {
    let cancelled = false
    checkStoredIntegrity()
      .then((result) => {
        if (!cancelled) setDrift(result)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  // Open the case the search handed over, and filter the list down to it so
  // the row it came from is visible alongside the detail.
  useEffect(() => {
    if (!arrivedWith) return
    setQuery(arrivedWith)
    handleOpen(arrivedWith)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrivedWith])

  const visible = useMemo(
    () => cases.filter((row) => matches(row, query)),
    [cases, query],
  )

  async function handleOpen(caseNumber) {
    setSelected(caseNumber)
    setDetail([])
    setEligibility(null)
    setNotice(null)
    setDetailBusy(true)
    try {
      const stored = await lookupStoredCase(caseNumber)
      setDetail(stored.stored_cases || [])

      const anyCriminal = (stored.stored_cases || []).some(
        (record) => record.case_category !== 'civil',
      )
      if (anyCriminal) {
        try {
          // Case-scoped on open. Widening to the whole record is the
          // reviewer's choice, because it changes what the numbers mean.
          setEligibility(await fetchEligibility(caseNumber))
        } catch (err) {
          // The case details are worth showing even when the assessment is not
          // available, so this is a notice rather than an error.
          setNotice(
            `Case loaded, but the eligibility assessment is unavailable: ${
              err.message || 'unknown error'
            }`,
          )
        }
      }
    } catch (err) {
      setError(err.message || 'Could not load that case.')
    } finally {
      setDetailBusy(false)
    }
  }

  /** Swap the assessment between this case and the person's whole record. */
  async function showWholeRecord(next, clientId, caseNumber) {
    setWholeRecord(next)
    setDetailBusy(true)
    try {
      setEligibility(
        next
          ? await fetchEligibility(null, undefined, clientId)
          : await fetchEligibility(caseNumber),
      )
    } catch (err) {
      setNotice(err.message || 'Could not load that assessment.')
    } finally {
      setDetailBusy(false)
    }
  }

  async function handleMerge(targetId) {
    const source = Number(mergeInto)
    if (!source || !targetId) return
    setMerging(true)
    try {
      await mergePeople(source, targetId)
      setMergeInto('')
      await refresh()
      if (selected) await handleOpen(selected)
    } catch (err) {
      setNotice(err.message || 'Could not merge those records.')
    } finally {
      setMerging(false)
    }
  }

  async function handleSeparate(record) {
    setMerging(true)
    try {
      await separateCase(record.id)
      setWholeRecord(false)
      await refresh()
      await handleOpen(record.case_number)
    } catch (err) {
      setNotice(err.message || 'Could not move that case.')
    } finally {
      setMerging(false)
    }
  }

  function handleClose() {
    setSelected(null)
    setDetail([])
    setEligibility(null)
    setWholeRecord(false)
    setMergeInto('')
    setNotice(null)
  }

  return (
    <>
      <AppNav />
      <main className="processing-page">
        <Breadcrumb current="Stored cases" />
        <h1>Stored cases</h1>

        {/*
          * Stored records against the pages they were read from. Shown here
          * because this is the list a reviewer is looking at when they pick
          * a case to work from, and a record that no longer matches its
          * source is one they should not start from.
          */}
        {drift && drift.findings?.length > 0 && (
          <div className="banner banner--caution" role="alert">
            <strong>
              {drift.findings.length === 1
                ? '1 stored case no longer matches the page it came from.'
                : `${drift.findings.length} stored cases no longer match the pages they came from.`}
            </strong>
            <ul className="banner-list">
              {drift.findings.map((finding) => (
                <li key={`${finding.case_number}-${finding.retrieved_at}`}>
                  <strong>{display(finding.case_number)}</strong>{' '}
                  {finding.findings.join(' ')}
                </li>
              ))}
            </ul>
            <p>
              Nothing has been changed. Check these against the Clerk&rsquo;s
              own site before relying on them.
            </p>
          </div>
        )}

        <section className="card">
          <h2 className="card-title">Find a stored case</h2>
          <form
            className="search-form"
            role="search"
            onSubmit={(e) => e.preventDefault()}
          >
            <label htmlFor="stored-filter" className="field-label">
              Filter by case number, person, id, court, status or judge
            </label>
            <div className="search-row">
              <input
                id="stored-filter"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="e.g. SYN-1001, John Smith, Hamilton, criminal"
                autoComplete="off"
              />
              <button
                type="button"
                className="button-secondary"
                onClick={() => setQuery('')}
                disabled={!query}
              >
                Clear
              </button>
              <button
                type="button"
                className="button-secondary"
                onClick={refresh}
                disabled={loading}
              >
                {loading ? 'Loading…' : 'Refresh'}
              </button>
            </div>
          </form>

          {error && (
            <p className="banner banner--error" role="alert">
              {error}
            </p>
          )}

          <p className="hint">
            {loading
              ? 'Loading stored cases…'
              : `Showing ${visible.length} of ${cases.length} stored ${
                  cases.length === 1 ? 'case' : 'cases'
                }.`}
          </p>

          {!loading && cases.length === 0 && (
            <p className="hint empty-state">
              No cases stored yet. Use Case Search to retrieve one.
            </p>
          )}

          {!loading && cases.length > 0 && (
            <div className="stored-scroll">
              <table className="case-table stored-table">
                <thead>
                  <tr>
                    <th>Id</th>
                    <th>Case number</th>
                    <th>Person</th>
                    <th>Court</th>
                    <th>Category</th>
                    <th>Status</th>
                    <th>Judge</th>
                    <th aria-label="Open" />
                  </tr>
                </thead>
                <tbody>
                  {visible.length === 0 ? (
                    <tr>
                      <td colSpan={8}>
                        <span className="hint">
                          No stored case matches “{query}”.
                        </span>
                      </td>
                    </tr>
                  ) : (
                    visible.map((row) => (
                      <tr
                        key={row.id}
                        className={
                          row.case_number === selected
                            ? 'stored-row is-selected'
                            : 'stored-row'
                        }
                      >
                        <td>{display(row.id)}</td>
                        <td>{display(row.case_number)}</td>
                        <td>
                          {display(row.client_name)}
                          {row.client_case_count > 1 && (
                            <span className="hint">
                              {' '}
                              · {row.client_case_count} cases
                            </span>
                          )}
                        </td>
                        <td>{display(row.court)}</td>
                        <td>{display(row.case_category)}</td>
                        <td>{display(row.status)}</td>
                        <td>{display(row.judge)}</td>
                        <td>
                          <button
                            type="button"
                            className="link-button"
                            onClick={() => handleOpen(row.case_number)}
                          >
                            View
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {notice && (
          <p className="banner banner--error" role="status">
            {notice}
          </p>
        )}

        {selected && (
          <section className="card">
            <div className="stored-detail-head">
              <h2 className="card-title">Case {selected}</h2>
              <button
                type="button"
                className="button-secondary"
                onClick={handleClose}
              >
                Close
              </button>
            </div>

            {!detailBusy && detail.length > 0 && (() => {
              const record = detail[0]
              const clientId = record.client_id
              const row = cases.find((c) => c.client_id === clientId)
              const caseCount = row?.client_case_count ?? 1
              const others = people.filter((p) => p.id !== clientId)
              return (
                <div className="person-panel">
                  <p>
                    <strong>{display(record.client?.full_name)}</strong>
                    {caseCount > 1 && (
                      <span className="hint"> · {caseCount} cases on this record</span>
                    )}
                    {record.client?.aliases && (
                      <span className="hint">
                        {' '}
                        · also recorded as {record.client.aliases}
                      </span>
                    )}
                  </p>

                  {caseCount > 1 && (
                    <>
                      {/*
                        * R.C. 2953.32(A)(1)(i) counts felonies across a
                        * person's whole record, so for anybody with more
                        * than one case these are two different answers and
                        * the reviewer has to know which one is on screen.
                        */}
                      <label className="person-scope">
                        <input
                          type="checkbox"
                          checked={wholeRecord}
                          disabled={detailBusy}
                          onChange={(e) =>
                            showWholeRecord(
                              e.target.checked,
                              clientId,
                              record.case_number,
                            )
                          }
                        />{' '}
                        Assess this person&rsquo;s whole record ({caseCount} cases)
                      </label>
                      {wholeRecord && (
                        <p className="hint">
                          Showing every case on this record. Felony counts are
                          counted across all of them, which is how the statute
                          reads.
                        </p>
                      )}
                      <p>
                        <button
                          type="button"
                          className="button-secondary"
                          disabled={merging}
                          onClick={() => handleSeparate(record)}
                        >
                          Not this person&rsquo;s case: move it to its own record
                        </button>
                      </p>
                    </>
                  )}

                  {others.length > 0 && (
                    <div className="person-merge">
                      <label htmlFor="merge-into">
                        Same person as another record?
                      </label>
                      <select
                        id="merge-into"
                        value={mergeInto}
                        onChange={(e) => setMergeInto(e.target.value)}
                      >
                        <option value="">Choose a record…</option>
                        {others.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.full_name} ({p.case_numbers.join(', ')})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="button-secondary"
                        disabled={!mergeInto || merging}
                        onClick={() => handleMerge(clientId)}
                      >
                        {merging ? 'Merging…' : 'Merge into this record'}
                      </button>
                      <p className="hint">
                        Their cases move onto this record and are assessed
                        together. Their name is kept as an alias.
                      </p>
                    </div>
                  )}
                </div>
              )
            })()}

            {detailBusy && <p className="hint">Loading case…</p>}

            {!detailBusy &&
              detail.map((record) => (
                <div className="case-group" key={record.id}>
                  <ParseWarning anomalies={record.anomalies} />
                  <div className="client-info">
                    <Field label="Case id" value={record.id} />
                    <Field label="Case number" value={record.case_number} />
                    <Field label="Court" value={record.court} />
                    <Field label="Category" value={record.case_category} />
                    <Field label="Status" value={record.status} />
                    <Field label="Judge" value={record.judge} />
                  </div>
                  <ChargesBlock
                    applicable={record.charges_applicable}
                    category={record.case_category}
                    charges={record.charges}
                  />
                </div>
              ))}
          </section>
        )}

        {selected && (
          <EligibilityPanel
            payload={eligibility}
            busy={detailBusy}
            onRefresh={setEligibility}
            anomalies={detail.flatMap((record) => record.anomalies || [])}
          />
        )}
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

function ChargesBlock({ applicable, category, charges }) {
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
      <h3 className="case-group-title">Charges / counts</h3>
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
              <th>Disp. date</th>
              <th>Outcome</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={`${row.count_number ?? 'x'}-${index}`}>
                <td>{display(row.count_number)}</td>
                <td>{display(row.raw_offense_text)}</td>
                <td>{display(row.raw_statute_code)}</td>
                <td>{display(row.degree)}</td>
                <td>{display(row.disposition_raw)}</td>
                <td>{display(row.disposition_date)}</td>
                <td>{display(row.outcome)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
