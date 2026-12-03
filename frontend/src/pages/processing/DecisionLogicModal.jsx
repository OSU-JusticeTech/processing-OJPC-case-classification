import { useCallback, useEffect, useState } from 'react'
import {
  clearEligibilityOverride,
  saveEligibilityOverride,
} from '../../api/processing.js'
import { OUTCOME_LABEL, outcomeLabel } from './eligibilityLabels.js'

const STATUS_LABEL = {
  passed: 'Passed',
  failed: 'Not satisfied',
  unknown: 'Could not evaluate',
  not_applicable: 'Does not apply',
}

const REMEDY_TITLE = {
  seal: 'Sealing',
  expunge: 'Expungement',
}

const OVERRIDE_OUTCOMES = [
  { value: 'likely_eligible', label: OUTCOME_LABEL.likely_eligible },
  { value: 'likely_ineligible', label: OUTCOME_LABEL.likely_ineligible },
  { value: 'needs_review', label: OUTCOME_LABEL.needs_review },
]

// An override is a record of a human disagreeing with the engine, so it is
// worth nothing if it cannot say who. Rather than write a placeholder, refuse
// the edit and say what is missing.
const NO_AUTHOR_MESSAGE =
  'Sign in before overriding: the override is recorded against your account.'

/** Engine evaluation order — matches `_evaluate_remedy` / `evaluate`. */
const PHASE_ORDER = [
  'scope',
  'exclusion',
  'sealing_only',
  'waiting_period',
  'grant_condition',
]

const PHASE_LABEL = {
  scope: 'Scope of R.C. 2953.32',
  exclusion: 'Statutory exclusions',
  sealing_only: 'Sealing-only category',
  waiting_period: 'Waiting period',
  grant_condition: 'Grant conditions',
}

function groupByPhase(conditions) {
  const groups = new Map()
  for (const phase of PHASE_ORDER) groups.set(phase, [])
  for (const condition of conditions) {
    const phase = PHASE_ORDER.includes(condition.phase)
      ? condition.phase
      : 'exclusion'
    if (!groups.has(phase)) groups.set(phase, [])
    groups.get(phase).push(condition)
  }
  return PHASE_ORDER.map((phase) => ({
    phase,
    label: PHASE_LABEL[phase] || phase,
    conditions: groups.get(phase) || [],
  })).filter((group) => group.conditions.length > 0)
}

function annotatePath(groups, result) {
  const failed = groups.flatMap((g) =>
    g.conditions.filter((c) => c.status === 'failed'),
  )
  const unknown = groups.flatMap((g) =>
    g.conditions.filter((c) => c.status === 'unknown'),
  )

  let settledPhase = null
  if (result.outcome === 'likely_ineligible') {
    settledPhase =
      failed.find((c) => c.phase === 'exclusion' || c.phase === 'sealing_only')
        ?.phase ||
      failed.find((c) => c.phase === 'waiting_period' || c.phase === 'grant_condition')
        ?.phase ||
      groups[groups.length - 1]?.phase
  } else if (result.outcome === 'needs_review') {
    settledPhase =
      groups.find((g) => g.phase === 'scope')?.phase ||
      unknown[0]?.phase ||
      groups[groups.length - 1]?.phase
  } else {
    settledPhase = groups[groups.length - 1]?.phase || null
  }

  return groups.map((group, index) => {
    const hasFailed = group.conditions.some((c) => c.status === 'failed')
    const hasUnknown = group.conditions.some((c) => c.status === 'unknown')
    const allPassed = group.conditions.every(
      (c) => c.status === 'passed' || c.status === 'not_applicable',
    )
    const isSettling = group.phase === settledPhase
    let role = 'cleared'
    if (hasFailed) role = 'stopped'
    else if (hasUnknown) role = 'blocked'
    else if (group.conditions.every((c) => c.status === 'not_applicable')) {
      role = 'skipped'
    } else if (allPassed) role = 'cleared'

    return {
      ...group,
      index: index + 1,
      role,
      isSettling,
      // Attorneys read the path for what went wrong. A step that cleared is
      // confirmed by its summary line alone, so its per-rule checks start
      // folded; a step that stopped or is missing information starts open,
      // because that is the part being double-checked.
      startOpen: role === 'stopped' || role === 'blocked',
      summary: phaseSummary(group, role),
    }
  })
}

function phaseSummary(group, role) {
  const { conditions, phase } = group
  if (phase === 'scope') {
    return conditions[0]?.description || 'Charge is outside R.C. 2953.32.'
  }
  if (role === 'stopped') {
    const failed = conditions.filter((c) => c.status === 'failed')
    return failed.map((c) => c.description).join(' ')
  }
  if (role === 'blocked') {
    const unknown = conditions.filter((c) => c.status === 'unknown')
    return `Could not finish this step: ${unknown.map((c) => c.description).join('; ')}`
  }
  if (role === 'skipped') {
    return conditions[0]?.detail || 'This step does not apply to this remedy.'
  }
  if (phase === 'exclusion') {
    const checked = conditions.filter((c) => c.status !== 'not_applicable').length
    return `All ${checked} modeled exclusion checks cleared.`
  }
  if (phase === 'waiting_period') {
    const wp = conditions.find((c) => c.phase === 'waiting_period')
    return wp?.detail || wp?.description || 'Waiting-period checks cleared.'
  }
  if (phase === 'grant_condition') {
    return 'No pending-charge bar was found.'
  }
  if (phase === 'sealing_only') {
    return conditions[0]?.detail || conditions[0]?.description || 'Step cleared.'
  }
  return 'Step cleared.'
}

function DecisionPath({ conditions, result, outcomeLabelText }) {
  const steps = annotatePath(groupByPhase(conditions), result)
  if (!steps.length) {
    return (
      <p className="hint">
        No structured conditions were included with this evaluation.
      </p>
    )
  }

  return (
    <ol className="decision-path" aria-label="Decision path in evaluation order">
      {steps.map((step, index) => (
        <li
          key={step.phase}
          className={`path-step path-step--${step.role}${
            step.isSettling ? ' path-step--settling' : ''
          }`}
        >
          <div className="path-step-rail" aria-hidden="true">
            <span className="path-step-number">{step.index}</span>
            {index < steps.length - 1 && <span className="path-step-line" />}
          </div>
          <div className="path-step-body">
            {/*
              The whole step folds, not just its rule checks. Collapsed, it is
              one line carrying the three things worth scanning -- which phase,
              how it came out, and the one-sentence reason -- so a cleared step
              costs a line instead of a block. Expanding adds the rule checks
              underneath; nothing is dropped from the screen.
            */}
            <details className="path-step-fold" open={step.startOpen}>
              <summary className="path-step-toggle">
                <span className="path-step-head">
                  <h4 className="path-step-title">{step.label}</h4>
                  <span className={`path-step-badge path-step-badge--${step.role}`}>
                    {step.role === 'stopped' && 'Stopped here'}
                    {step.role === 'blocked' && 'Needs information'}
                    {step.role === 'cleared' && 'Cleared'}
                    {step.role === 'skipped' && 'Does not apply'}
                  </span>
                </span>
                <span className="path-step-summary">{step.summary}</span>
              </summary>
              <ul className="path-condition-list">
                {step.conditions.map((condition) => (
                  <li
                    key={`${condition.phase}-${condition.code}`}
                    className={`path-condition path-condition--${condition.status}${
                      condition.status === 'failed' || condition.status === 'unknown'
                        ? ' path-condition--decisive'
                        : ''
                    }`}
                  >
                    <span
                      className={`condition-status condition-status--${condition.status}`}
                    >
                      {STATUS_LABEL[condition.status] || condition.status}
                    </span>
                    <div className="path-condition-copy">
                      {/*
                        Citation first: a reviewer scanning a rule wants the
                        section of the revised code before the prose, and the
                        engine's longer detail line last.
                      */}
                      {condition.citation && (
                        <span className="reason-citation">{condition.citation}</span>
                      )}
                      <p className="condition-description">{condition.description}</p>
                      {condition.detail && (
                        <p className="condition-detail">{condition.detail}</p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        </li>
      ))}
      <li className="path-step path-step--outcome">
        <div className="path-step-rail" aria-hidden="true">
          <span className="path-step-number path-step-number--outcome">✓</span>
        </div>
        <div className="path-step-body">
          <div className="path-step-head">
            <h4 className="path-step-title">Automatic determination</h4>
            <span
              className={`verdict verdict--${String(result.outcome || '').replace(/_/g, '-')}`}
            >
              {outcomeLabelText}
            </span>
          </div>
          {result.earliest_date && (
            <p className="path-step-summary">
              Earliest date: <strong>{result.earliest_date}</strong>
            </p>
          )}
          {result.explanation && (
            <p className="path-step-summary">{result.explanation}</p>
          )}
        </div>
      </li>
    </ol>
  )
}

function OverridePanel({
  entry,
  remedyKey,
  result,
  scenarioKey,
  allowOverride,
  overriddenBy,
  onSaved,
  onDirtyChange,
}) {
  const override = result.override
  const author = (overriddenBy || '').trim()
  const [editing, setEditing] = useState(false)
  const [outcome, setOutcome] = useState(
    override?.overridden_outcome || result.outcome || 'needs_review',
  )
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)

  useEffect(() => {
    setEditing(false)
    setReason('')
    setError(null)
    setNotice(null)
    setOutcome(override?.overridden_outcome || result.outcome || 'needs_review')
  }, [entry?.charge_id, remedyKey, scenarioKey, override?.id, result.outcome, override?.overridden_outcome])

  useEffect(() => {
    onDirtyChange?.(editing)
    return () => onDirtyChange?.(false)
  }, [editing, onDirtyChange])

  if (!allowOverride && !override) return null

  async function handleSave() {
    const cleaned = reason.trim()
    if (cleaned.length < 3) {
      setError('Enter a short explanation (at least 3 characters) for the override.')
      return
    }
    if (!author) {
      setError(NO_AUTHOR_MESSAGE)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const payload = await saveEligibilityOverride({
        chargeId: entry.charge_id,
        remedy: remedyKey,
        scenario: scenarioKey,
        overriddenOutcome: outcome,
        reason: cleaned,
        overriddenBy: author,
      })
      setNotice('Override saved.')
      setEditing(false)
      setReason('')
      onSaved?.(payload)
    } catch (err) {
      setError(err.message || 'Could not save the override.')
    } finally {
      setBusy(false)
    }
  }

  async function handleClear() {
    if (
      !window.confirm(
        'Remove this manual override and return to the automatic engine result?',
      )
    ) {
      return
    }
    if (!author) {
      setError(NO_AUTHOR_MESSAGE)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const payload = await clearEligibilityOverride({
        chargeId: entry.charge_id,
        remedy: remedyKey,
        scenario: scenarioKey,
        reason: 'Override removed; return to automatic result.',
        overriddenBy: author,
      })
      setNotice('Override removed. Showing the automatic result again.')
      setEditing(false)
      setReason('')
      onSaved?.(payload)
    } catch (err) {
      setError(err.message || 'Could not remove the override.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="decision-section" aria-labelledby="decision-override-heading">
      <h3 id="decision-override-heading" className="decision-section-title">
        Lawyer override
      </h3>
      <p className="hint">
        This changes the recorded outcome for this charge and remedy only. It
        does not edit the statutory rules or the automatic decision path above.
      </p>

      {override ? (
        <div className="override-current">
          <p className="override-badge-row">
            <span className="override-badge">Manually overridden</span>
            <span
              className={`verdict verdict--${String(override.overridden_outcome || '').replace(/_/g, '-')}`}
            >
              {outcomeLabel(override.overridden_outcome, null)}
            </span>
          </p>
          <p className="override-meta">
            Automatic result at override:{' '}
            <strong>
              {outcomeLabel(override.engine_outcome_at_override, null)}
            </strong>
          </p>
          <p className="override-meta">
            By {override.overridden_by} · {override.overridden_at}
          </p>
          <p className="override-reason">{override.reason}</p>
          {override.stale && (
            <p className="banner banner--warning" role="alert">
              {override.stale_reason ||
                'Underlying case information changed since this override. Review before relying on it.'}
            </p>
          )}
        </div>
      ) : (
        <p className="hint">No manual override is saved for this remedy.</p>
      )}

      {notice && (
        <p className="banner banner--success" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="banner banner--error" role="alert">
          {error}
        </p>
      )}

      {allowOverride && !author && (
        <p className="hint">{NO_AUTHOR_MESSAGE}</p>
      )}

      {allowOverride && !editing && (
        <div className="override-actions">
          <button
            type="button"
            className="button-secondary"
            disabled={busy || !author}
            onClick={() => setEditing(true)}
          >
            {override ? 'Change override' : 'Override automatic result'}
          </button>
          {override && (
            <button
              type="button"
              className="button-secondary"
              disabled={busy || !author}
              onClick={handleClear}
            >
              Remove override
            </button>
          )}
        </div>
      )}

      {allowOverride && editing && (
        <div className="override-form">
          <label className="field-label" htmlFor="override-outcome">
            Manual outcome
          </label>
          <select
            id="override-outcome"
            className="text-input"
            value={outcome}
            disabled={busy}
            onChange={(e) => setOutcome(e.target.value)}
          >
            {OVERRIDE_OUTCOMES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>

          <label className="field-label" htmlFor="override-reason">
            Explanation
          </label>
          <textarea
            id="override-reason"
            className="text-input override-reason-input"
            rows={3}
            value={reason}
            disabled={busy}
            placeholder="Why is the automatic result being overridden?"
            onChange={(e) => setReason(e.target.value)}
          />

          <div className="override-actions">
            <button
              type="button"
              className="button-secondary"
              disabled={busy}
              onClick={() => {
                setEditing(false)
                setReason('')
                setError(null)
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="button-primary"
              disabled={busy || reason.trim().length < 3}
              onClick={handleSave}
            >
              Save override
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

/**
 * Decision-logic transparency dialog.
 *
 * Renders structured evaluation details already produced by the eligibility
 * engine. Does not recalculate eligibility in the browser.
 */
export default function DecisionLogicModal({
  open,
  onClose,
  entry,
  remedyKey,
  result,
  scenarioTitle = null,
  scenarioKey = 'default',
  allowOverride = false,
  overriddenBy = '',
  onOverrideSaved = null,
}) {
  const [overrideDirty, setOverrideDirty] = useState(false)

  const requestClose = useCallback(() => {
    if (
      overrideDirty &&
      !window.confirm('Discard unsaved override changes and close?')
    ) {
      return
    }
    onClose()
  }, [onClose, overrideDirty])

  useEffect(() => {
    if (!open) return undefined
    function onKey(e) {
      if (e.key === 'Escape') requestClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, requestClose])

  if (!open || !entry || !result) return null

  const conditions = Array.isArray(result.conditions) ? result.conditions : []
  // The overview an attorney asked for: everything the engine did not clear,
  // in evaluation order, without walking the whole path. 'unknown' is included
  // deliberately — a rule nobody could evaluate is not a rule that passed.
  const stepCount = groupByPhase(conditions).length
  const unresolved = PHASE_ORDER.flatMap((phase) =>
    conditions.filter(
      (c) =>
        (PHASE_ORDER.includes(c.phase) ? c.phase : 'exclusion') === phase &&
        (c.status === 'failed' || c.status === 'unknown'),
    ),
  )
  const factsUsed = Array.isArray(entry.facts_used) ? entry.facts_used : []
  const missingFacts = Array.isArray(entry.missing_facts) ? entry.missing_facts : []
  const decisiveReasons = (result.reasons || []).filter((r) => r.decisive !== false)
  const primaryCitation =
    decisiveReasons[0]?.citation ||
    result.waiting_period_citation ||
    result.reasons?.[0]?.citation ||
    null
  const automaticLabel = outcomeLabel(result.outcome, result.earliest_date)
  const override = result.override
  const effectiveOutcome = result.effective_outcome || result.outcome
  const titleId = 'decision-logic-title'

  return (
    <div className="modal-backdrop" role="presentation" onClick={requestClose}>
      <div
        className="modal-card modal-card--decision"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header-row">
          <h2 id={titleId} className="card-title">
            Decision logic
          </h2>
          <button
            type="button"
            className="icon-close"
            aria-label="Close decision logic"
            onClick={requestClose}
          >
            ×
          </button>
        </div>

        <p className="decision-identity">
          Charge {entry.charge_id}
          {entry.statute ? ` · R.C. ${entry.statute}` : ''}
          {entry.degree ? ` · ${entry.degree}` : ''}
          {entry.outcome ? ` · Disposition: ${entry.outcome}` : ''}
        </p>
        <p className="decision-identity">
          Remedy: <strong>{REMEDY_TITLE[remedyKey] || remedyKey}</strong>
          {scenarioTitle ? ` · ${scenarioTitle}` : ''}
        </p>

        <div className="decision-outcome-row">
          <span className="decision-source-label">
            {override ? 'Current (manual)' : 'Automatic'}
          </span>
          <span
            className={`verdict verdict--${String(effectiveOutcome || '').replace(/_/g, '-')}`}
          >
            {outcomeLabel(
              effectiveOutcome,
              override ? null : result.earliest_date,
            )}
          </span>
          {override && (
            <span className="decision-source-label">
              Automatic was:{' '}
              <strong>{automaticLabel}</strong>
            </span>
          )}
          {!override && result.earliest_date && (
            <span className="decision-earliest">
              Earliest date: <strong>{result.earliest_date}</strong>
            </span>
          )}
        </div>

        {result.explanation && (
          <p className="decision-explanation">{result.explanation}</p>
        )}

        {primaryCitation && (
          <p className="decision-rule-ref">
            Applicable rule reference:{' '}
            <span className="reason-citation">{primaryCitation}</span>
          </p>
        )}

        {unresolved.length > 0 && (
          <section
            className="decision-section"
            aria-labelledby="decision-unresolved-heading"
          >
            <h3
              id="decision-unresolved-heading"
              className="decision-section-title"
            >
              Did not pass ({unresolved.length})
            </h3>
            <p className="hint path-intro">
              Every check the engine did not clear, in the order it ran them.
              Each one is shown in context further down.
            </p>
            <ul className="unresolved-list">
              {unresolved.map((condition) => (
                <li
                  key={`unresolved-${condition.phase}-${condition.code}`}
                  className={`path-condition path-condition--${condition.status} path-condition--decisive`}
                >
                  <span
                    className={`condition-status condition-status--${condition.status}`}
                  >
                    {STATUS_LABEL[condition.status] || condition.status}
                  </span>
                  <div className="path-condition-copy">
                    {condition.citation && (
                      <span className="reason-citation">{condition.citation}</span>
                    )}
                    <p className="condition-description">{condition.description}</p>
                    <p className="condition-phase-tag">
                      {PHASE_LABEL[condition.phase] || condition.phase}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/*
          The full path is the audit trail, not the headline. It opens by
          default only when something did not pass, which is the case a
          reviewer is actually checking; otherwise the verdict and the summary
          above already answer the question and this stays out of the way.
        */}
        <section className="decision-section" aria-labelledby="decision-path-heading">
          <details className="decision-fold" open={unresolved.length > 0}>
            <summary className="decision-fold-toggle">
              <h3 id="decision-path-heading" className="decision-section-title">
                Decision path
              </h3>
              <span className="decision-fold-count">
                {stepCount === 1 ? '1 step' : `${stepCount} steps`}
              </span>
            </summary>
            <p className="hint path-intro">
              Steps follow the order the engine ran them. A &ldquo;Stopped
              here&rdquo; step settled the determination; later phases are
              omitted once an earlier bar decides the remedy.
            </p>
            <DecisionPath
              conditions={conditions}
              result={result}
              outcomeLabelText={automaticLabel}
            />
          </details>
        </section>

        <OverridePanel
          entry={entry}
          remedyKey={remedyKey}
          result={result}
          scenarioKey={scenarioKey}
          allowOverride={allowOverride}
          overriddenBy={overriddenBy}
          onSaved={onOverrideSaved}
          onDirtyChange={setOverrideDirty}
        />

        {/* The input snapshot: needed to audit a determination, not to read one. */}
        <section className="decision-section" aria-labelledby="decision-facts-heading">
          <details className="decision-fold">
            <summary className="decision-fold-toggle">
              <h3 id="decision-facts-heading" className="decision-section-title">
                Facts used
              </h3>
              <span className="decision-fold-count">
                {factsUsed.length === 1 ? '1 fact' : `${factsUsed.length} facts`}
              </span>
            </summary>
            {factsUsed.length === 0 ? (
              <p className="hint">No fact snapshot was included with this evaluation.</p>
            ) : (
              <ul className="facts-used-list">
                {factsUsed.map((fact) => (
                  <li key={fact.label} className="fact-used">
                    <span className="fact-used-label">{fact.label}</span>
                    <span className="fact-used-value">{fact.value}</span>
                    {fact.citation && (
                      <span className="reason-citation">{fact.citation}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </details>
        </section>

        {missingFacts.length > 0 && (
          <section className="decision-section" aria-labelledby="decision-missing-heading">
            <h3 id="decision-missing-heading" className="decision-section-title">
              Unresolved information
            </h3>
            <p className="hint">
              These items are outstanding inputs, not failed statutory conditions,
              unless a step above already marks them as unresolved.
            </p>
            <ul className="missing-logic-list">
              {missingFacts.map((gap) => (
                <li key={gap.field} className="missing-logic-item">
                  <p className="condition-description">{gap.prompt}</p>
                  {gap.citation && (
                    <span className="reason-citation">{gap.citation}</span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="action-row modal-actions">
          <button type="button" className="button-primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}
