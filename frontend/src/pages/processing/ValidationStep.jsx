import { sessionVersion, assertSessionVersion } from '../../state/sessionData.js'
import { useEffect, useLayoutEffect, useState } from 'react'
import {
  fetchCourtDocumentBlob,
  listCourtDocuments,
} from '../../api/processing.js'
import {
  getCachedDocumentUrl,
  putCachedDocument,
} from './documentCache.js'
import ConfirmSignModal from './ConfirmSignModal.jsx'
import Breadcrumb from '../../shared/Breadcrumb.jsx'
import ParseWarning from '../../shared/ParseWarning.jsx'

const DEGREE_OPTIONS = ['', 'F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'MM', 'unknown']
const OUTCOME_OPTIONS = [
  'unknown',
  'convicted',
  'dismissed',
  'acquitted',
  'ignored',
  'other',
]

/**
 * Facts the docket cannot supply, which the rules engine lists as missing
 * until a human answers them. Collected here, at the moment the reviewer
 * signs, so the determination on the next screen is an evaluation of exactly
 * what was signed rather than a wall of "review required".
 *
 * Unanswered stays unanswered: a blank is never submitted as "no". The engine
 * treats an unknown fact as a reason to defer to a person, and coercing it to
 * false would manufacture a legal conclusion.
 */
const CHARGE_FACTS = [
  {
    name: 'victim_under_13',
    question: 'Did the offence circumstances involve a victim under 13?',
    citation: 'R.C. 2953.32(A)(1)(d)',
  },
  {
    name: 'registry_subject',
    question: 'Is the applicant subject to Chapter 2950 registration?',
    citation: 'R.C. 2953.32(A)(1)(c), (B)(1)(a)(iv)',
  },
]

const CLIENT_FACTS = [
  {
    name: 'pending_charges_elsewhere',
    question: 'Does the applicant have pending criminal charges?',
    citation: 'R.C. 2953.32',
  },
]

function emptyChargeFacts(caseRecord) {
  const init = {}
  for (const charge of caseRecord?.charges || []) {
    init[charge.id] = {
      victim_under_13: '',
      registry_subject: '',
      registry_end_date: '',
    }
  }
  return init
}

/** Restore previously saved facts from the case lookup payload. */
function hydrateChargeFacts(caseRecord) {
  const init = emptyChargeFacts(caseRecord)
  const saved = caseRecord?.confirmed_facts?.charges || {}
  for (const [chargeId, facts] of Object.entries(saved)) {
    init[chargeId] = {
      ...(init[chargeId] || {
        victim_under_13: '',
        registry_subject: '',
        registry_end_date: '',
      }),
      ...facts,
    }
  }
  return init
}

function hydrateClientFacts(caseRecord) {
  const saved = caseRecord?.confirmed_facts?.client || {}
  return {
    pending_charges_elsewhere: saved.pending_charges_elsewhere ?? '',
  }
}

function emptyClient(caseRecord) {
  const client = caseRecord?.client || {}
  return {
    full_name: client.full_name_hint || (client.full_name === 'UI Test Client' ? '' : client.full_name) || '',
    date_of_birth: client.date_of_birth || '',
    aliases: client.aliases || '',
    notes: client.notes || '',
  }
}

function emptyCase(caseRecord) {
  return {
    case_number: caseRecord?.case_number || '',
    court: caseRecord?.court || '',
    judge: caseRecord?.judge || '',
    status: caseRecord?.status || 'unknown',
    case_category: caseRecord?.case_category || 'unknown',
    filed_date: caseRecord?.filed_date || '',
    case_type: caseRecord?.case_type || '',
    case_caption: caseRecord?.case_caption || '',
  }
}

export default function ValidationStep({
  caseRecord,
  busy,
  error,
  onBack,
  onConfirmed,
  // Set when this is one of several cases for a person found by name.
  queue = null,
}) {
  const [client, setClient] = useState(() => emptyClient(caseRecord))
  const [caseFields, setCaseFields] = useState(() => emptyCase(caseRecord))
  const [charges, setCharges] = useState(() =>
    (caseRecord?.charges || []).map((c) => ({ ...c })),
  )
  const [chargeFacts, setChargeFacts] = useState(() =>
    hydrateChargeFacts(caseRecord),
  )
  const [clientFacts, setClientFacts] = useState(() =>
    hydrateClientFacts(caseRecord),
  )
  const [documents, setDocuments] = useState([])
  // Reasons the documents list may be short. An empty list for a bad
  // reason must not read like a case with no filings.
  const [docAnomalies, setDocAnomalies] = useState([])
  const [docsLoading, setDocsLoading] = useState(true)
  const [docsError, setDocsError] = useState(null)
  const [activeDoc, setActiveDoc] = useState(null)
  const [docUrl, setDocUrl] = useState(null)
  const [docLoading, setDocLoading] = useState(false)
  const [docError, setDocError] = useState(null)
  const [confirmOpen, setConfirmOpen] = useState(false)

  // Re-bind the form when a different stored case is opened so edits from the
  // previous case cannot leak into this one, and saved facts reload.
  useEffect(() => {
    setClient(emptyClient(caseRecord))
    setCaseFields(emptyCase(caseRecord))
    setCharges((caseRecord?.charges || []).map((c) => ({ ...c })))
    setChargeFacts(hydrateChargeFacts(caseRecord))
    setClientFacts(hydrateClientFacts(caseRecord))
    setConfirmOpen(false)
  }, [caseRecord?.id])

  useEffect(() => {
    let cancelled = false
    async function loadDocs() {
      setDocsLoading(true)
      setDocsError(null)
      try {
        const result = await listCourtDocuments(caseRecord.case_number)
        if (!cancelled) {
          setDocuments(result.documents || [])
          setDocAnomalies(result.anomalies || [])
        }
      } catch (err) {
        if (!cancelled) {
          setDocsError(err.message || 'Could not load court documents.')
        }
      } finally {
        if (!cancelled) setDocsLoading(false)
      }
    }
    loadDocs()
    return () => {
      cancelled = true
    }
  }, [caseRecord.case_number])

  // Measure the app nav so the document workspace sits flush beneath it.
  useLayoutEffect(() => {
    function syncNavOffset() {
      const nav = document.querySelector('.app-nav')
      const height = nav ? Math.ceil(nav.getBoundingClientRect().height) : 56
      document.documentElement.style.setProperty(
        '--ojpc-app-nav-height',
        `${height}px`,
      )
    }
    syncNavOffset()
    window.addEventListener('resize', syncNavOffset)
    return () => {
      window.removeEventListener('resize', syncNavOffset)
    }
  }, [activeDoc])

  useEffect(() => {
    if (!activeDoc) return undefined
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [activeDoc])

  function updateCharge(index, patch) {
    setCharges((rows) =>
      rows.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    )
  }

  function updateChargeFact(chargeId, name, value) {
    setChargeFacts((prev) => {
      const next = { ...(prev[chargeId] || {}), [name]: value }
      // Answering "not subject to registration" makes the end date moot;
      // clearing it stops a stale date going in with the signature.
      if (name === 'registry_subject' && value !== 'true') {
        next.registry_end_date = ''
      }
      return { ...prev, [chargeId]: next }
    })
  }

  /** Answered facts only, shaped for POST /cases/validate. */
  function collectFacts() {
    const out = []
    for (const fact of CLIENT_FACTS) {
      const value = clientFacts[fact.name]
      if (value !== '') {
        out.push({
          fact_name: fact.name,
          value,
          charge_id: null,
          status: 'staff_confirmed',
        })
      }
    }
    for (const charge of charges) {
      // R.C. 2953.32 facts only matter for convictions; skip the rest so a
      // leftover answer from before the disposition changed does not go in.
      if (charge.outcome !== 'convicted') continue
      const answers = chargeFacts[charge.id] || {}
      for (const fact of CHARGE_FACTS) {
        const value = answers[fact.name]
        if (value !== '' && value !== undefined) {
          out.push({
            fact_name: fact.name,
            value,
            charge_id: charge.id,
            status: 'staff_confirmed',
          })
        }
      }
      if (answers.registry_subject === 'true' && answers.registry_end_date) {
        out.push({
          fact_name: 'registry_end_date',
          value: answers.registry_end_date,
          charge_id: charge.id,
          status: 'staff_confirmed',
        })
      }
    }
    return out
  }

  async function openDocument(doc) {
    const version = sessionVersion()
    if (!doc.available) {
      setDocError(doc.unavailable_reason || 'Document is not available.')
      return
    }
    setDocError(null)
    setActiveDoc(doc)

    const cached = getCachedDocumentUrl(doc.doc_id)
    if (cached) {
      setDocUrl(cached)
      return
    }

    setDocLoading(true)
    try {
      const { blob, contentType } = await fetchCourtDocumentBlob(doc.doc_id)
      const url = putCachedDocument(doc.doc_id, blob, contentType, version)
      setDocUrl(url)
    } catch (err) {
      setDocError(err.message || 'Could not open that document.')
      setActiveDoc(null)
      setDocUrl(null)
    } finally {
      setDocLoading(false)
    }
  }

  function closeDocument() {
    setActiveDoc(null)
    setDocUrl(null)
    setDocError(null)
  }

  const [documentSession] = useState(sessionVersion)

  function openDocumentInNewTab() {
    if (!docUrl) return
    assertSessionVersion(documentSession)
    window.open(docUrl, '_blank', 'noopener,noreferrer')
  }

  const docOpen = Boolean(activeDoc)

  return (
    <>
      <main
        className={`processing-page processing-page--validate${
          docOpen ? ' processing-page--doc-open' : ''
        }`}
      >
        <div className="validate-layout validate-layout--split">
          <div className="validate-left">
            <header className="validate-topbar">
              <div>
                <Breadcrumb trail={['Case search']} current="Validate" />
                <h1>Validate case information</h1>
                {queue && (
                  <p>
                    Case {queue.position} of {queue.total} for {queue.name}
                  </p>
                )}
                {queue?.message && (
                  <p className="banner banner--caution" role="note">
                    {queue.message}
                  </p>
                )}
                <ParseWarning anomalies={caseRecord?.anomalies} />
              </div>
              <div className="action-row result-actions validate-top-actions">
                <button
                  type="button"
                  className="button-secondary"
                  onClick={onBack}
                  disabled={busy}
                >
                  Back
                </button>
                {queue?.onNext && (
                  <button
                    type="button"
                    className="button-secondary"
                    onClick={queue.onNext}
                    disabled={busy}
                  >
                    Skip this case
                  </button>
                )}
                <button
                  type="button"
                  className="button-primary"
                  disabled={busy}
                  onClick={() => setConfirmOpen(true)}
                >
                  Confirm
                </button>
              </div>
            </header>

            {(error || docsError || docError) && (
              <p className="banner banner--error" role="alert">
                {error || docsError || docError}
              </p>
            )}

            <section className="card">
              <h2 className="card-title">Client</h2>
              <div className="form-grid">
                <LabeledInput
                  label="Client name"
                  value={client.full_name}
                  onChange={(v) => setClient({ ...client, full_name: v })}
                />
                <LabeledInput
                  label="Date of birth"
                  value={client.date_of_birth}
                  onChange={(v) => setClient({ ...client, date_of_birth: v })}
                  placeholder="YYYY-MM-DD"
                />
                <LabeledInput
                  label="Aliases"
                  value={client.aliases}
                  onChange={(v) => setClient({ ...client, aliases: v })}
                />
                <LabeledTextarea
                  label="Notes"
                  value={client.notes}
                  onChange={(v) => setClient({ ...client, notes: v })}
                />
              </div>

              <div className="charge-facts">
                {CLIENT_FACTS.map((fact) => (
                  <TriStateField
                    key={fact.name}
                    label={fact.question}
                    citation={fact.citation}
                    value={clientFacts[fact.name]}
                    onChange={(v) =>
                      setClientFacts((prev) => ({ ...prev, [fact.name]: v }))
                    }
                  />
                ))}
              </div>
            </section>

            <section className="card">
              <h2 className="card-title">Case</h2>
              <div className="form-grid">
                <LabeledInput label="Case number" value={caseFields.case_number} readOnly />
                <LabeledInput
                  label="Court"
                  value={caseFields.court}
                  onChange={(v) => setCaseFields({ ...caseFields, court: v })}
                />
                <LabeledInput
                  label="Judge"
                  value={caseFields.judge}
                  onChange={(v) => setCaseFields({ ...caseFields, judge: v })}
                />
                <LabeledInput
                  label="Filed date"
                  value={caseFields.filed_date}
                  onChange={(v) => setCaseFields({ ...caseFields, filed_date: v })}
                />
                <LabeledInput
                  label="Case type"
                  value={caseFields.case_type}
                  onChange={(v) => setCaseFields({ ...caseFields, case_type: v })}
                />
                <label className="stack-field">
                  <span className="field-label">Category</span>
                  <select
                    className="text-input text-input--compact"
                    value={caseFields.case_category}
                    onChange={(e) =>
                      setCaseFields({ ...caseFields, case_category: e.target.value })
                    }
                  >
                    {['criminal', 'civil', 'traffic', 'unknown'].map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="stack-field">
                  <span className="field-label">Status</span>
                  <select
                    className="text-input text-input--compact"
                    value={caseFields.status}
                    onChange={(e) =>
                      setCaseFields({ ...caseFields, status: e.target.value })
                    }
                  >
                    {['closed', 'pending', 'unknown'].map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </label>
                <LabeledInput
                  label="Case caption"
                  value={caseFields.case_caption}
                  onChange={(v) => setCaseFields({ ...caseFields, case_caption: v })}
                />
              </div>
            </section>

            {caseFields.case_category !== 'civil' && (
              <section className="card">
                <h2 className="card-title">Charges / counts</h2>
                {charges.length === 0 ? (
                  <p className="hint">No charge rows for this case.</p>
                ) : (
                  charges.map((charge, index) => (
                    <div className="charge-editor" key={charge.id || index}>
                      <h3 className="case-group-title">
                        Count {charge.count_number ?? index + 1}
                      </h3>
                      <div className="form-grid">
                        <LabeledInput
                          label="Charge"
                          value={charge.raw_offense_text || ''}
                          onChange={(v) =>
                            updateCharge(index, { raw_offense_text: v })
                          }
                        />
                        <label className="stack-field">
                          <span className="field-label">Degree</span>
                          <select
                            className="text-input text-input--compact"
                            value={charge.degree || ''}
                            onChange={(e) =>
                              updateCharge(index, {
                                degree: e.target.value || null,
                              })
                            }
                          >
                            {DEGREE_OPTIONS.map((opt) => (
                              <option key={opt || 'blank'} value={opt}>
                                {opt || '—'}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="stack-field">
                          <span className="field-label">Outcome</span>
                          <select
                            className="text-input text-input--compact"
                            value={charge.outcome || 'unknown'}
                            onChange={(e) =>
                              updateCharge(index, { outcome: e.target.value })
                            }
                          >
                            {OUTCOME_OPTIONS.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </label>
                        <LabeledInput
                          label="Disposition"
                          value={charge.disposition_raw || ''}
                          onChange={(v) =>
                            updateCharge(index, { disposition_raw: v })
                          }
                        />
                        <LabeledInput
                          label="Disposition date"
                          value={charge.disposition_date || ''}
                          onChange={(v) =>
                            updateCharge(index, { disposition_date: v })
                          }
                          placeholder="YYYY-MM-DD"
                        />
                        <LabeledInput
                          label="Sentence"
                          value={charge.sentence || ''}
                          onChange={(v) => updateCharge(index, { sentence: v })}
                        />
                        <LabeledInput
                          label="Final discharge date"
                          value={charge.final_discharge_date || ''}
                          onChange={(v) =>
                            updateCharge(index, { final_discharge_date: v })
                          }
                          placeholder="YYYY-MM-DD"
                        />
                        <LabeledInput
                          label="Statute code"
                          value={charge.raw_statute_code || ''}
                          onChange={(v) =>
                            updateCharge(index, { raw_statute_code: v })
                          }
                          placeholder="e.g. 2911-01A1"
                        />
                        <LabeledTextarea
                          label="Notes"
                          value={charge.notes || ''}
                          onChange={(v) => updateCharge(index, { notes: v })}
                        />
                      </div>

                      {/*
                        Same gate as the engine / EligibilityPanel: R.C. 2953.32
                        inputs do not bear on a non-conviction, so asking them
                        here only creates busywork that cannot change a verdict.
                      */}
                      {charge.outcome === 'convicted' && (
                        <div className="charge-facts">
                          <p className="hint">
                            Required by the eligibility rules. Leave blank if
                            unknown — an unanswered question is reported as
                            needing review, never assumed.
                          </p>
                          <TriStateField
                            label="Fine or fee from the sentence still outstanding?"
                            citation="R.C. 2953.32(B)(1) — court costs are not part of a sentence"
                            value={boolToTri(charge.money_owed)}
                            onChange={(v) =>
                              updateCharge(index, { money_owed: triToBool(v) })
                            }
                          />
                          {CHARGE_FACTS.map((fact) => (
                            <TriStateField
                              key={fact.name}
                              label={fact.question}
                              citation={fact.citation}
                              value={chargeFacts[charge.id]?.[fact.name] ?? ''}
                              onChange={(v) =>
                                updateChargeFact(charge.id, fact.name, v)
                              }
                            />
                          ))}
                          {chargeFacts[charge.id]?.registry_subject ===
                            'true' && (
                            <LabeledInput
                              label="Date Chapter 2950 requirements end"
                              value={
                                chargeFacts[charge.id]?.registry_end_date || ''
                              }
                              onChange={(v) =>
                                updateChargeFact(
                                  charge.id,
                                  'registry_end_date',
                                  v,
                                )
                              }
                              placeholder="YYYY-MM-DD"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </section>
            )}
          </div>

          <aside
            className={`validate-right${docOpen ? ' validate-right--viewer' : ' card'}`}
          >
            {activeDoc ? (
              <div className="doc-viewer-panel">
                <div className="doc-viewer-toolbar" role="toolbar" aria-label="Document actions">
                  <button
                    type="button"
                    className="button-secondary doc-toolbar-btn"
                    onClick={closeDocument}
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    className="button-secondary doc-toolbar-btn"
                    onClick={openDocumentInNewTab}
                    disabled={!docUrl || docLoading}
                  >
                    Open in New Tab
                  </button>
                </div>
                {docLoading ? (
                  <div className="doc-loading">
                    <p className="hint">Retrieving document…</p>
                  </div>
                ) : docUrl ? (
                  <iframe
                    title={
                      activeDoc.document_type
                        ? `${activeDoc.document_type}${
                            activeDoc.date_filed ? ` — ${activeDoc.date_filed}` : ''
                          }`
                        : 'Court document'
                    }
                    className="doc-frame"
                    src={docUrl}
                  />
                ) : (
                  <div className="doc-loading">
                    <p className="hint">Document could not be displayed.</p>
                  </div>
                )}
              </div>
            ) : (
              <div className="doc-list-panel">
                <h2 className="card-title">Court documents</h2>
                <ParseWarning anomalies={docAnomalies} />
                <p className="hint doc-list-intro">
                  Select a document to review it beside the case fields.
                </p>
                {docsLoading ? (
                  <p className="hint">Loading documents from the Clerk site…</p>
                ) : documents.length === 0 ? (
                  <p className="hint">No documents were listed for this case.</p>
                ) : (
                  <table className="case-table doc-select-table">
                    <thead>
                      <tr>
                        <th>Date filed</th>
                        <th>Document type</th>
                        <th>Notes</th>
                        <th>Pages</th>
                      </tr>
                    </thead>
                    <tbody>
                      {documents.map((doc) => (
                        <tr
                          key={doc.doc_id}
                          className={
                            doc.available ? 'doc-row--selectable' : 'doc-row--disabled'
                          }
                          onClick={() => {
                            if (doc.available) openDocument(doc)
                          }}
                          onKeyDown={(e) => {
                            if (!doc.available) return
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              openDocument(doc)
                            }
                          }}
                          tabIndex={doc.available ? 0 : -1}
                          role={doc.available ? 'button' : undefined}
                          aria-label={
                            doc.available
                              ? `Open ${doc.document_type || 'document'}`
                              : undefined
                          }
                        >
                          <td>{doc.date_filed || '—'}</td>
                          <td>{doc.document_type || '—'}</td>
                          <td>{doc.notes || '—'}</td>
                          <td>
                            {doc.available ? (
                              doc.pages || '—'
                            ) : (
                              <span className="hint">Unavailable</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </aside>
        </div>
      </main>

      <ConfirmSignModal
        open={confirmOpen}
        onCancel={() => setConfirmOpen(false)}
        onSigned={(signature) => {
          setConfirmOpen(false)
          onConfirmed({
            client,
            case: caseFields,
            charges,
            facts: collectFacts(),
            signature,
          })
        }}
      />
    </>
  )
}

function LabeledInput({
  label,
  value,
  onChange,
  placeholder,
  readOnly = false,
}) {
  return (
    <label className="stack-field">
      <span className="field-label">{label}</span>
      <input
        className="text-input text-input--compact"
        value={value}
        readOnly={readOnly}
        placeholder={placeholder}
        onChange={onChange ? (e) => onChange(e.target.value) : undefined}
      />
    </label>
  )
}

/** '' (unanswered) | 'true' | 'false' <-> the API's nullable boolean. */
function boolToTri(value) {
  if (value === true) return 'true'
  if (value === false) return 'false'
  return ''
}

function triToBool(value) {
  if (value === 'true') return true
  if (value === 'false') return false
  return null
}

/**
 * Yes / No / Unknown, with the statute the question comes from.
 *
 * Unknown is a real answer here, not an empty default: it is what the engine
 * reports as needing review, which is the honest outcome when nobody has
 * established the fact.
 */
function TriStateField({ label, citation, value, onChange }) {
  return (
    <label className="stack-field stack-field--wide">
      <span className="field-label">{label}</span>
      <select
        className="text-input text-input--compact"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Unknown</option>
        <option value="true">Yes</option>
        <option value="false">No</option>
      </select>
      {citation && <span className="reason-citation">{citation}</span>}
    </label>
  )
}

function LabeledTextarea({ label, value, onChange }) {
  return (
    <label className="stack-field stack-field--wide">
      <span className="field-label">{label}</span>
      <textarea
        className="text-input text-input--multiline"
        rows={3}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  )
}
