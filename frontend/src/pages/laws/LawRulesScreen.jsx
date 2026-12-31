import { sessionVersion, createSessionObjectUrl, revokeSessionObjectUrl } from '../../state/sessionData.js'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  createDraft,
  discardDraft,
  fetchRuleset,
  listRulesets,
  downloadSeedFile,
  listRuleRequests,
  requestRuleChange,
  reviewRuleRequest,
  setOffenseDegree,
  setOffenseFlag,
  setWaitingPeriod,
} from '../../api/laws.js'
import AppNav from '../../shared/AppNav.jsx'
import { useAuth } from '../auth/AuthContext.jsx'
// Shared page chrome (.card, .case-table, .button-*, .banner, ...) comes from
// ProcessingScreen.css, same as the Stored page, so this screen matches the
// rest of the app by construction rather than by restating its rules.
import '../processing/ProcessingScreen.css'
import './LawRulesScreen.css'
import OffenseEditor from './OffenseEditor.jsx'
import RuleRequests from './RuleRequests.jsx'
import WaitingPeriodTable from './WaitingPeriodTable.jsx'
import { FLAG_LABEL, STATUS_NOTE, degreeLabel, statuteLabel } from './labels.js'
import Breadcrumb from '../../shared/Breadcrumb.jsx'

function matches(offense, query) {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return [
    offense.section,
    offense.subsection,
    offense.name,
    offense.degree,
    offense.degree_note,
    ...Object.keys(offense.flags),
  ].some((field) => String(field ?? '').toLowerCase().includes(needle))
}

export default function LawRulesScreen() {
  const { user } = useAuth()
  const canEdit = Boolean(user?.permissions?.includes('rules:write'))
  const canRequest = Boolean(user?.permissions?.includes('rules:request'))
  const [requests, setRequests] = useState([])
  const [vocab, setVocab] = useState(null)
  const [rulesets, setRulesets] = useState([])
  const [version, setVersion] = useState('')
  const [detail, setDetail] = useState(null)
  const [query, setQuery] = useState('')
  const [openStatute, setOpenStatute] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [draftForm, setDraftForm] = useState(null)

  async function loadList(preferred) {
    setLoading(true)
    setError(null)
    try {
      const body = await listRulesets()
      setVocab(body)
      setRequests(await listRuleRequests())
      setRulesets(body.rulesets || [])
      const pick =
        preferred ||
        version ||
        body.rulesets?.find((r) => r.editable)?.version ||
        body.rulesets?.[0]?.version
      if (pick) {
        setVersion(pick)
        setDetail(await fetchRuleset(pick))
      }
    } catch (err) {
      setError(err.message || 'Could not load the rulesets.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadList()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleSelect(next) {
    setVersion(next)
    setOpenStatute(null)
    setNotice(null)
    setError(null)
    setBusy(true)
    try {
      setDetail(await fetchRuleset(next))
    } catch (err) {
      setError(err.message || 'Could not load that ruleset.')
    } finally {
      setBusy(false)
    }
  }

  /**
   * Run one edit. Every edit endpoint returns the whole ruleset back, so the
   * screen replaces its state rather than merging a row into it: a merge bug
   * here would look exactly like a wrong legal answer.
   */
  async function run(action, successMessage) {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      setDetail(await action())
      if (successMessage) setNotice(successMessage)
    } catch (err) {
      setError(err.message || 'That change could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  /** Resolves to whether it was saved, so a refused form keeps its text. */
  async function runRequest(action, successMessage) {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      setRequests(await action())
      setNotice(successMessage)
      return true
    } catch (err) {
      setError(err.message || 'That could not be saved.')
      return false
    } finally {
      setBusy(false)
    }
  }

  const onRequest = canRequest
    ? (target, description) =>
        runRequest(
          () => requestRuleChange(target, description),
          'Request sent. Results that use this rule are on hold until it is reviewed.',
        )
    : null
  const underReview = (kind, a, b) =>
    requests.some(
      ({ holding, target }) =>
        holding &&
        target.kind === kind &&
        (kind === 'offense'
          ? target.section === a && (target.subsection || '') === (b || '')
          : target.remedy === a && target.level === b),
    )

  const ruleset = detail?.ruleset
  const editable = canEdit && Boolean(ruleset?.editable)
  const offenses = detail?.offenses ?? []
  const visible = useMemo(
    () => offenses.filter((offense) => matches(offense, query)),
    [offenses, query],
  )
  const openOffense = openStatute
    ? offenses.find((o) => o.id === openStatute) ?? null
    : null

  async function handleCreateDraft(form) {
    setBusy(true)
    setError(null)
    try {
      const created = await createDraft({
        sourceVersion: version,
        newVersion: form.newVersion,
        effectiveFrom: form.effectiveFrom,
        notes: form.notes || null,
      })
      setDraftForm(null)
      setVersion(created.ruleset.version)
      setDetail(created)
      setRulesets((await listRulesets()).rulesets || [])
      setNotice(
        `Draft ${created.ruleset.version} created. Edits here cannot change ` +
          'any answer until the exported seed file is committed and reviewed.',
      )
    } catch (err) {
      setError(err.message || 'Could not start a draft.')
    } finally {
      setBusy(false)
    }
  }

  async function handleExport() {
    const session = sessionVersion()
    setBusy(true)
    setError(null)
    try {
      const blob = await downloadSeedFile(version)
      const url = createSessionObjectUrl(blob, session)
      const link = document.createElement('a')
      link.href = url
      link.download = `ruleset-${version.replace(/[^a-zA-Z0-9_-]/g, '-')}.json`
      document.body.append(link)
      link.click()
      link.remove()
      revokeSessionObjectUrl(url)
    } catch (err) {
      setError(err.message || 'Could not export the seed file.')
    } finally {
      setBusy(false)
    }
  }

  async function handleDiscard() {
    setBusy(true)
    setError(null)
    try {
      await discardDraft(version)
      setVersion('')
      setDetail(null)
      setOpenStatute(null)
      setNotice(`Draft ${version} discarded.`)
      await loadList(
        rulesets.find((r) => r.version !== version && !r.editable)?.version,
      )
    } catch (err) {
      setError(err.message || 'Could not discard that draft.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <AppNav />
      <main className="processing-page">
        <Breadcrumb current="Law rules" />
        <h1>Law rules</h1>
        <p className="page-intro laws-intro">
          The encoded version of R.C. 2953.32: which statutes each exclusion
          catches, the degree each one carries, and the waiting periods. Ohio
          has changed this law roughly four times in recent years, so it is
          data rather than code.
        </p>

        <section className="card">
          <h2 className="card-title">Ruleset</h2>
          {!canEdit && <p className="hint">Your role can read these rules and request a change. Only a rule editor or an admin can edit a draft.</p>}

          {loading && <p className="hint">Loading rulesets…</p>}

          {!loading && (
            <>
              <label htmlFor="ruleset-version" className="field-label">
                Ruleset version
              </label>
              <div className="search-row">
                <select
                  id="ruleset-version"
                  value={version}
                  onChange={(e) => handleSelect(e.target.value)}
                  disabled={busy}
                >
                  {rulesets.map((row) => (
                    <option key={row.version} value={row.version}>
                      {row.version} — {row.status}
                      {row.editable ? ' (editable)' : ''}
                    </option>
                  ))}
                </select>
                {version && (
                  <Link
                    className="button-secondary laws-download"
                    to={`/laws/flowchart?version=${encodeURIComponent(version)}`}
                  >
                    View decision flowchart
                  </Link>
                )}
                {canEdit && <button
                  type="button"
                  className="button-secondary"
                  disabled={busy || !version}
                  onClick={() =>
                    setDraftForm({
                      newVersion: '',
                      effectiveFrom: new Date().toISOString().slice(0, 10),
                      notes: '',
                    })
                  }
                >
                  Start a draft from this
                </button>}
                {editable && (
                  <>
                    <button
                      type="button"
                      className="button-secondary laws-download"
                      onClick={handleExport}
                      disabled={busy}
                    >
                      Export seed file
                    </button>
                    <button
                      type="button"
                      className="button-secondary"
                      disabled={busy}
                      onClick={handleDiscard}
                    >
                      Discard draft
                    </button>
                  </>
                )}
              </div>
            </>
          )}

          {error && (
            <p className="banner banner--error" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="banner" role="status">
              {notice}
            </p>
          )}

          {draftForm && (
            <DraftForm
              form={draftForm}
              sourceVersion={version}
              busy={busy}
              onChange={setDraftForm}
              onSubmit={handleCreateDraft}
              onCancel={() => setDraftForm(null)}
            />
          )}

          {ruleset && (
            <>
              <div className="client-info laws-meta">
                <Field label="Status" value={ruleset.status} />
                <Field label="In force from" value={ruleset.effective_from} />
                <Field
                  label="In force until"
                  value={ruleset.effective_to || 'still in force'}
                />
                <Field
                  label="Approved by"
                  value={ruleset.approved_by || 'not approved'}
                />
                <Field label="Evaluations run" value={ruleset.evaluations} />
              </div>
              <p className="hint">
                <strong>{ruleset.status}.</strong>{' '}
                {STATUS_NOTE[ruleset.status] ?? ''}
              </p>
              <p className="field-label">Source</p>
              <p className="hint">{ruleset.source_citation}</p>
              {ruleset.notes && (
                <details className="laws-notes">
                  <summary>Notes on how this ruleset was built</summary>
                  <p className="hint">{ruleset.notes}</p>
                </details>
              )}
              {editable && (
                <p className="hint laws-export-note">
                  Edits here are not the record. Export the seed file, commit
                  it to <code>src/eligibility/seed/</code>, and the golden
                  suite reports which cases the change moved. That diff is what
                  the law students and OJPC review.
                </p>
              )}
            </>
          )}
        </section>

        {detail && (
          <RuleRequests
            requests={requests}
            busy={busy}
            onReview={(request, review) =>
              runRequest(
                () => reviewRuleRequest(request.id, review),
                review.decision === 'accept'
                  ? `Accepted. Results that use ${request.rule} stay on hold until the corrected rule is in use.`
                  : `Declined. The hold on ${request.rule} is lifted.`,
              )
            }
          />
        )}

        {detail && (
          <WaitingPeriodTable
            onRequest={onRequest}
            underReview={underReview}
            periods={detail.waiting_periods}
            editable={editable}
            measuredFromOptions={vocab?.measured_from ?? ['discharge']}
            busy={busy}
            onSave={(payload) =>
              run(
                () => setWaitingPeriod(version, payload),
                `Saved the ${payload.remedy} waiting period for ${payload.level}.`,
              )
            }
          />
        )}

        {detail && (
          <section className="card">
            <h2 className="card-title">Offences</h2>
            <p className="hint">
              Every statute in the ruleset, including the ones no exclusion
              catches. A statute absent from this list is reported as
              needs_review rather than assumed clear, so “caught by nothing” is
              itself a classification.
            </p>
            <label htmlFor="offense-filter" className="field-label">
              Filter by section, name, degree, note or flag
            </label>
            <div className="search-row">
              <input
                id="offense-filter"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="e.g. 2913.02, theft, varies, offense_of_violence"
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
            </div>
            <p className="hint">
              Showing {visible.length} of {offenses.length} statutes.
            </p>

            <div className="laws-scroll">
              <table className="case-table">
                <thead>
                  <tr>
                    <th>Statute</th>
                    <th>Offence</th>
                    <th>Degree</th>
                    <th>Exclusions</th>
                    <th aria-label="Open" />
                  </tr>
                </thead>
                <tbody>
                  {visible.length === 0 ? (
                    <tr>
                      <td colSpan={5}>
                        <span className="hint">
                          No statute matches “{query}”.
                        </span>
                      </td>
                    </tr>
                  ) : (
                    visible.map((offense) => (
                      <tr
                        key={offense.id}
                        className={
                          offense.id === openStatute
                            ? 'laws-row is-selected'
                            : 'laws-row'
                        }
                      >
                        <td>
                          {statuteLabel(offense.section, offense.subsection)}
                        </td>
                        <td>
                          {offense.name}
                          {underReview('offense', offense.section, offense.subsection) && (
                            <span className="laws-badge">under review</span>
                          )}
                        </td>
                        <td>
                          {degreeLabel(offense.degree)}
                          {offense.degree_overridden && (
                            <span className="laws-badge">this ruleset</span>
                          )}
                        </td>
                        <td>
                          {Object.keys(offense.flags).length === 0 ? (
                            <span className="hint">none</span>
                          ) : (
                            Object.entries(offense.flags).map(
                              ([flag, meta]) => (
                                <span className="laws-chip" key={flag}>
                                  {FLAG_LABEL[flag] ?? flag}
                                  {meta.needs_fact_check ? '*' : ''}
                                </span>
                              ),
                            )
                          )}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="link-button"
                            onClick={() => setOpenStatute(offense.id)}
                          >
                            {editable ? 'Edit' : 'View'}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <p className="hint">
              An asterisk means the flag only applies on the case facts, so the
              tool asks a question rather than barring the charge outright.
            </p>
          </section>
        )}

        {openOffense && (
          <OffenseEditor
            key={openOffense.id}
            offense={openOffense}
            onRequest={onRequest}
            editable={editable}
            degrees={vocab?.degrees ?? []}
            flags={vocab?.flags ?? []}
            busy={busy}
            onClose={() => setOpenStatute(null)}
            onSaveDegree={(payload) =>
              run(
                () => setOffenseDegree(version, payload),
                `Saved the degree for ${statuteLabel(
                  payload.section,
                  payload.subsection,
                )}.`,
              )
            }
            onSaveFlag={(payload) =>
              run(
                () => setOffenseFlag(version, payload),
                `${payload.present ? 'Applied' : 'Removed'} ${
                  FLAG_LABEL[payload.flag] ?? payload.flag
                } on ${statuteLabel(payload.section, payload.subsection)}.`,
              )
            }
          />
        )}
      </main>
    </>
  )
}

function DraftForm({ form, sourceVersion, busy, onChange, onSubmit, onCancel }) {
  return (
    <form
      className="laws-draft-form"
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit(form)
      }}
    >
      <h3 className="case-group-title">Start a draft from {sourceVersion}</h3>
      <p className="hint">
        The draft copies every flag and waiting period from {sourceVersion} and
        can then diverge. {sourceVersion} stays in force and keeps answering
        questions; closing its effective window is part of publishing the new
        rules, not of drafting them.
      </p>
      <div className="laws-field-grid">
        <label className="laws-field">
          <span className="field-label">New version</span>
          <input
            type="text"
            required
            value={form.newVersion}
            onChange={(e) => onChange({ ...form, newVersion: e.target.value })}
            placeholder="e.g. 2026-01"
          />
        </label>
        <label className="laws-field">
          <span className="field-label">In force from</span>
          <input
            type="date"
            required
            value={form.effectiveFrom}
            onChange={(e) =>
              onChange({ ...form, effectiveFrom: e.target.value })
            }
          />
        </label>
      </div>
      <label className="laws-field laws-field--wide">
        <span className="field-label">Why this draft exists</span>
        <textarea
          rows={2}
          value={form.notes}
          onChange={(e) => onChange({ ...form, notes: e.target.value })}
          placeholder="e.g. HB 96 changed the F4/F5 expungement period"
        />
      </label>
      <div className="laws-actions">
        <button type="submit" className="button-primary" disabled={busy}>
          Create draft
        </button>
        <button
          type="button"
          className="button-secondary"
          onClick={onCancel}
          disabled={busy}
        >
          Cancel
        </button>
      </div>
    </form>
  )
}

function Field({ label, value }) {
  return (
    <div>
      <p className="field-label">{label}</p>
      <p className="field-value">
        {value === null || value === undefined || value === '' ? '—' : value}
      </p>
    </div>
  )
}
