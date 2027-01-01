import { useState } from 'react'
import { recordFact } from '../../api/processing.js'
import { useAuth } from '../auth/AuthContext.jsx'
import DecisionLogicModal from './DecisionLogicModal.jsx'
import { SUMMARY_LABEL, outcomeLabel } from './eligibilityLabels.js'
import './EligibilityPanel.css'

export { outcomeLabel } from './eligibilityLabels.js'

// Prompts for the facts a reviewer can resolve from this screen. Anything not
// listed here is a data-collection or statute-mapping task, not a yes/no.
const FACT_PROMPTS = {
  victim_under_13: {
    question: 'Did the offence circumstances involve a victim under 13?',
    scope: 'charge',
  },
  registry_subject: {
    question: 'Is the applicant subject to Chapter 2950 registration?',
    scope: 'charge',
  },
  pending_charges_elsewhere: {
    question: 'Does the applicant have pending criminal charges?',
    scope: 'client',
  },
  registry_end_date: {
    question: 'When do the Chapter 2950 requirements end?',
    scope: 'charge',
    type: 'date',
  },
  // Asked only where the ruleset says the statute alone does not settle
  // classification under R.C. 2950.01. The question is what the court record
  // says, not what the reviewer concludes about the conduct.
  sexual_motivation: {
    question:
      'Do the court records expressly establish sexual motivation or a qualifying victim age?',
    scope: 'charge',
  },
  // The degree the judgment of conviction fixes. A select rather than free
  // text so an answer cannot arrive in a form the rules cannot read.
  degree: {
    question: 'What offence degree do the court records state?',
    scope: 'charge',
    type: 'select',
    options: ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'MM'],
  },
  // The three the law team added when they reviewed the decision diagram. All
  // of them are attorney findings rather than paralegal data entry, so the
  // wording asks for the conclusion the attorney reached, not for the reviewer
  // to make the call themselves. Without an entry here the engine would raise
  // a gap the screen renders as a data task nobody can close.
  traffic_exception: {
    question:
      'Has the R.C. 2953.16(B) traffic exception been ruled out for this charge?',
    scope: 'charge',
  },
  municipal_dv_similarity: {
    question:
      'Is this municipal ordinance substantially similar to R.C. 2919.25 (domestic violence)?',
    scope: 'charge',
  },
  no_bill_report_date: {
    question: 'When did the grand jury report the no bill to the court?',
    scope: 'charge',
    type: 'date',
  },
  same_act_other_disposition: {
    question:
      'Did the same act also produce a different disposition on another charge?',
    scope: 'charge',
  },
}

// Who clears a gap that is not a question on this screen.
const GAP_NOTES = {
  outcome: 'Set on the validation form',
  outcome_review: 'Attorney review',
  same_act_disposition_review: 'Attorney review',
  same_case_disposition_review: 'Attorney review',
  prior_convictions_review: 'Attorney review',
}

function Outcome({ result }) {
  const override = result.override
  const displayOutcome = override?.overridden_outcome || result.outcome
  const label = outcomeLabel(
    displayOutcome,
    override ? null : result.earliest_date,
  )
  return (
    <span className={`verdict verdict--${String(displayOutcome || '').replace(/_/g, '-')}`}>
      {label}
      {override ? ' · Manual' : ''}
    </span>
  )
}

function Reasons({ result }) {
  if (!result.reasons?.length) return null
  return (
    <ul className="reason-list">
      {result.reasons.map((reason) => (
        <li key={reason.code} className="reason">
          <span className="reason-text">{reason.text}</span>
          <span className="reason-citation">{reason.citation}</span>
        </li>
      ))}
    </ul>
  )
}

function RemedyBlock({ title, result, onViewLogic }) {
  const override = result.override
  return (
    <div className={`remedy${override ? ' remedy--overridden' : ''}`}>
      <div className="remedy-head">
        <h4 className="remedy-title">{title}</h4>
        <Outcome result={result} />
      </div>
      {override && (
        <p className="remedy-override-note">
          Manual override · automatic was{' '}
          <strong>
            {outcomeLabel(result.outcome, result.earliest_date)}
          </strong>
          {override.stale ? ' · needs review (case changed)' : ''}
        </p>
      )}
      {!override && result.earliest_date && (
        <p className="remedy-date">
          Earliest date: <strong>{result.earliest_date}</strong>
        </p>
      )}
      <Reasons result={result} />
      {onViewLogic && (
        <button
          type="button"
          className="eligibility-chip decision-logic-trigger"
          onClick={onViewLogic}
        >
          View decision logic
        </button>
      )}
    </div>
  )
}

function MissingFacts({ chargeId, gaps, onResolved, disabled, readOnly }) {
  const [busyField, setBusyField] = useState(null)
  const [error, setError] = useState(null)
  const [dateDrafts, setDateDrafts] = useState({})
  const [choiceDrafts, setChoiceDrafts] = useState({})

  async function submit(factName, value) {
    const prompt = FACT_PROMPTS[factName]
    setBusyField(factName)
    setError(null)
    try {
      const payload = await recordFact({
        factName,
        value,
        chargeId: prompt.scope === 'client' ? null : chargeId,
      })
      onResolved(payload)
    } catch (err) {
      setError(err.message || 'Could not record that answer.')
    } finally {
      setBusyField(null)
    }
  }

  if (!gaps?.length) return null

  return (
    <div className="gaps">
      <h4 className="gaps-title">Outstanding questions ({gaps.length})</h4>
      {readOnly && (
        <p className="hint">
          Locked to what was signed. Unanswered items stay needs review on
          export — go back through Validate to change them.
        </p>
      )}
      {error && (
        <p className="banner banner--error" role="alert">
          {error}
        </p>
      )}
      <ul className="gap-list">
        {gaps.map((gap) => {
          const prompt = FACT_PROMPTS[gap.field]
          const busy = busyField === gap.field
          return (
            <li key={gap.field} className="gap">
              <div className="gap-copy">
                <p className="gap-prompt">{prompt?.question || gap.prompt}</p>
                {gap.citation && (
                  <span className="reason-citation">{gap.citation}</span>
                )}
              </div>
              {readOnly ? (
                <span className="gap-note">
                  {prompt
                    ? 'Unanswered at signing'
                    : GAP_NOTES[gap.field] || 'Data task'}
                </span>
              ) : prompt?.type === 'date' ? (
                <div className="gap-actions">
                  <input
                    type="date"
                    aria-label={prompt.question}
                    value={dateDrafts[gap.field] || ''}
                    disabled={disabled || busy}
                    onChange={(e) =>
                      setDateDrafts((prev) => ({
                        ...prev,
                        [gap.field]: e.target.value,
                      }))
                    }
                  />
                  <button
                    type="button"
                    className="button-secondary"
                    disabled={disabled || busy || !dateDrafts[gap.field]}
                    onClick={() => submit(gap.field, dateDrafts[gap.field])}
                  >
                    Save
                  </button>
                </div>
              ) : prompt?.type === 'select' ? (
                <div className="gap-actions">
                  <select
                    aria-label={prompt.question}
                    value={choiceDrafts[gap.field] || ''}
                    disabled={disabled || busy}
                    onChange={(e) =>
                      setChoiceDrafts((prev) => ({
                        ...prev,
                        [gap.field]: e.target.value,
                      }))
                    }
                  >
                    <option value="">Select…</option>
                    {prompt.options.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="button-secondary"
                    disabled={disabled || busy || !choiceDrafts[gap.field]}
                    onClick={() => submit(gap.field, choiceDrafts[gap.field])}
                  >
                    Save
                  </button>
                </div>
              ) : prompt ? (
                <div className="gap-actions">
                  <button
                    type="button"
                    className="button-secondary"
                    disabled={disabled || busy}
                    onClick={() => submit(gap.field, 'true')}
                  >
                    Yes
                  </button>
                  <button
                    type="button"
                    className="button-secondary"
                    disabled={disabled || busy}
                    onClick={() => submit(gap.field, 'false')}
                  >
                    No
                  </button>
                </div>
              ) : (
                /*
                  Not everything outstanding is a question for the reviewer.
                  A data task is ours to go and collect. The rest say who
                  settles it, so nobody looks for something to type here.
                */
                <span className="gap-note">
                  {GAP_NOTES[gap.field] || 'Data task'}
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function ChargeCard({ entry, onResolved, disabled, readOnly, onViewLogic }) {
  const scenarios = entry.scenarios
  return (
    <div className="charge-card">
      <div className="charge-head">
        <div>
          <p className="charge-statute">
            R.C. {entry.statute || '—'}
            {entry.degree ? ` · ${entry.degree}` : ''}
            {entry.degree && entry.degree_source !== 'docket' && (
              <span className="degree-source">
                {entry.degree_source === 'reviewer'
                  ? ' (entered from the judgment)'
                  : ' (from statute)'}
              </span>
            )}
          </p>
          <p className="charge-meta">
            Charge {entry.charge_id} · Disposition: {entry.outcome}
          </p>
          {/*
            Where the docket printed no degree, say what the statute does about
            it rather than leaving the reviewer with a bare blank. 'varies'
            carries the fact that decides the degree, which is the research
            that makes the gap actionable.
          */}
          {entry.degree_note && (
            <p className="degree-note">
              {entry.degree_source === 'ruleset_varies'
                ? 'The statute derives the degree: '
                : ''}
              {entry.degree_note}
              {entry.degree_citation && (
                <span className="reason-citation"> {entry.degree_citation}</span>
              )}
            </p>
          )}
        </div>
      </div>

      {scenarios ? (
        <>
          <p className="scenario-note">{entry.scenario_note}</p>
          <div className="scenario-grid">
            <div className="scenario">
              <h4 className="scenario-title">If grouped as one conviction</h4>
              <RemedyBlock
                title="Sealing"
                result={scenarios.clumped.seal}
                onViewLogic={() =>
                  onViewLogic({
                    entry,
                    remedyKey: 'seal',
                    result: scenarios.clumped.seal,
                    scenarioTitle: 'If grouped as one conviction',
                    scenarioKey: 'clumped',
                  })
                }
              />
              <RemedyBlock
                title="Expungement"
                result={scenarios.clumped.expunge}
                onViewLogic={() =>
                  onViewLogic({
                    entry,
                    remedyKey: 'expunge',
                    result: scenarios.clumped.expunge,
                    scenarioTitle: 'If grouped as one conviction',
                    scenarioKey: 'clumped',
                  })
                }
              />
            </div>
            <div className="scenario">
              <h4 className="scenario-title">If counted separately</h4>
              <RemedyBlock
                title="Sealing"
                result={scenarios.not_clumped.seal}
                onViewLogic={() =>
                  onViewLogic({
                    entry,
                    remedyKey: 'seal',
                    result: scenarios.not_clumped.seal,
                    scenarioTitle: 'If counted separately',
                    scenarioKey: 'not_clumped',
                  })
                }
              />
              <RemedyBlock
                title="Expungement"
                result={scenarios.not_clumped.expunge}
                onViewLogic={() =>
                  onViewLogic({
                    entry,
                    remedyKey: 'expunge',
                    result: scenarios.not_clumped.expunge,
                    scenarioTitle: 'If counted separately',
                    scenarioKey: 'not_clumped',
                  })
                }
              />
            </div>
          </div>
        </>
      ) : (
        <div className="remedy-grid">
          <RemedyBlock
            title="Sealing"
            result={entry.default.seal}
            onViewLogic={() =>
              onViewLogic({
                entry,
                remedyKey: 'seal',
                result: entry.default.seal,
                scenarioTitle: null,
                scenarioKey: 'default',
              })
            }
          />
          <RemedyBlock
            title="Expungement"
            result={entry.default.expunge}
            onViewLogic={() =>
              onViewLogic({
                entry,
                remedyKey: 'expunge',
                result: entry.default.expunge,
                scenarioTitle: null,
                scenarioKey: 'default',
              })
            }
          />
        </div>
      )}

      <MissingFacts
        chargeId={entry.charge_id}
        gaps={entry.missing_facts}
        onResolved={onResolved}
        disabled={disabled}
        readOnly={readOnly}
      />
    </div>
  )
}

export default function EligibilityPanel({
  payload,
  onRefresh,
  busy = false,
  readOnly = false,
  // Fallback only, for before the assessment has loaded. The payload is the
  // authority: it knows which cases it counted, and this prop does not.
  anomalies = [],
}) {
  const [decisionView, setDecisionView] = useState(null)
  const { user } = useAuth()
  // An assessment is a record-level answer -- the felony count in
  // R.C. 2953.32(A)(1)(i) is counted across every case a client has -- so
  // its warning has to be record-level too. Reading it off the one case a
  // reviewer is looking at misses the dangerous shape: a client with one
  // readable case and one that failed to parse gets a full set of charge
  // cards, and charge cards read as the whole picture.
  const flagged = payload?.case_anomalies || []
  const caseWarnings = flagged.flatMap((entry) =>
    (entry.anomalies || []).map((text) =>
      // Named only when more than one case is in play, where "this case" is
      // ambiguous and the reviewer has to know which one to go and check.
      flagged.length > 1 && entry.case_number
        ? `${entry.case_number}: ${text}`
        : text,
    ),
  )
  // The payload wins when it has something to say; the prop covers the
  // moment before the assessment has loaded, and any caller still passing
  // a case's own anomalies.
  const warnings = caseWarnings.length > 0 ? caseWarnings : anomalies

  // Only an attorney or an admin. The API checks it again, and records the
  // override against the signed-in account.
  const canOverride =
    !readOnly && Boolean(user?.permissions?.includes('results:override'))
  const holds = payload?.holds || []

  // Render only a well-formed assessment. A partial or unexpected payload must
  // not take the case view down with it — the case details are useful on their
  // own, and a broken assessment is not worth losing them for.
  if (
    !payload ||
    !payload.summary ||
    !payload.ruleset ||
    !Array.isArray(payload.charges)
  ) {
    return null
  }

  const { summary, ruleset, charges } = payload

  function handleOverrideSaved(nextPayload) {
    onRefresh?.(nextPayload)
    if (!decisionView || !nextPayload?.charges) {
      setDecisionView(null)
      return
    }
    const entry = nextPayload.charges.find(
      (c) => c.charge_id === decisionView.entry.charge_id,
    )
    if (!entry) {
      setDecisionView(null)
      return
    }
    const scenarioKey = decisionView.scenarioKey || 'default'
    let result
    if (scenarioKey === 'default') {
      result = entry.default?.[decisionView.remedyKey]
    } else {
      result = entry.scenarios?.[scenarioKey]?.[decisionView.remedyKey]
    }
    if (!result) {
      setDecisionView(null)
      return
    }
    setDecisionView({
      ...decisionView,
      entry,
      result,
    })
  }

  return (
    <section className="card">
      <h2 className="card-title">Sealing &amp; expungement assessment</h2>

      <p className="banner banner--warning" role="note">
        {payload.advisory}
      </p>

      {payload.legal_validation_pending && (
        <p className="banner banner--warning" role="alert">
          Ruleset <strong>{ruleset.version}</strong> is{' '}
          <strong>{ruleset.status}</strong> and has no recorded attorney
          approval. Outcomes below are provisional and must not be relied on
          until the ruleset is reviewed and published.
        </p>
      )}

      {/*
        * An assessment is only as complete as the charges under it. If any
        * case here failed to parse, the verdicts shown are a partial answer
        * whether or not the list is empty -- a client with one good case
        * and one unreadable one still gets charge cards, and they read as
        * the whole picture.
        */}
      {warnings.length > 0 && (
        <div className="banner banner--caution" role="alert">
          <strong>
            {charges.length === 0
              ? 'There is nothing to assess, and that is the problem.'
              : 'This assessment may be missing charges.'}
          </strong>
          <p>
            {charges.length === 0
              ? 'No charges could be read, so this assessment is empty rather than clear. It is not a finding that there is nothing to seal.'
              : 'At least one case here did not parse cleanly, so charges may be missing from what is shown below.'}{' '}
            Check the case on the Clerk&rsquo;s own site.
          </p>
        </div>
      )}

      {holds.length > 0 && (
        <div className="banner banner--warning" role="alert">
          <strong>Some results are on hold because a rule is under review.</strong>
          <ul className="banner-list">
            {holds.map((hold) => (
              <li key={hold.request_id}>{hold.rule}</li>
            ))}
          </ul>
          <p>
            Results that do not use {holds.length === 1 ? 'this rule' : 'these rules'}{' '}
            are unaffected. Law rules shows each request and its review.
          </p>
        </div>
      )}

      {payload.name_conflicts?.length > 0 && (
        <div className="banner banner--caution" role="alert">
          <strong>This record may hold another person&rsquo;s cases.</strong>
          <ul className="banner-list">
            {payload.name_conflicts.map((conflict) => (
              <li key={conflict.case_number}>
                {conflict.case_number} names {conflict.docket_name}
              </li>
            ))}
          </ul>
          <p>
            Felonies are counted across the whole record, so somebody
            else&rsquo;s case can change the outcomes below. Open the case in
            Stored cases to move it to its own record.
          </p>
        </div>
      )}

      {payload.counted_once?.map((pair) => (
        <p
          className="banner banner--caution"
          role="note"
          key={`${pair.case_number}|${pair.same_as}`}
        >
          {pair.case_number} and {pair.same_as} are the same prosecution
          according to the docket, so convictions that appear in both are
          counted once.
        </p>
      ))}

      <div className="summary-row">
        <Stat
          label={SUMMARY_LABEL.likely_eligible}
          value={summary.likely_eligible}
          tone="ok"
        />
        <Stat
          label={SUMMARY_LABEL.likely_ineligible}
          value={summary.likely_ineligible}
          tone="no"
        />
        <Stat
          label={SUMMARY_LABEL.needs_review}
          value={summary.needs_review}
          tone="review"
        />
        {summary.on_hold > 0 && (
          <Stat
            label={SUMMARY_LABEL.on_hold}
            value={summary.on_hold}
            tone="hold"
          />
        )}
      </div>
      <p className="hint summary-note">
        Counted per remedy, so each charge contributes two determinations
        {payload.summary_includes_overrides
          ? ' (includes manual overrides where present)'
          : ''}
        .
      </p>

      {payload.law_basis && <p className="hint">{payload.law_basis}</p>}

      <p className="hint">
        Ruleset {ruleset.version} ({ruleset.source_citation}) · engine{' '}
        {payload.engine_version} · assessed as of {payload.as_of_date} · inputs{' '}
        <code>{payload.input_sha256?.slice(0, 12)}</code>
        {payload.evaluation_id ? ` · evaluation #${payload.evaluation_id}` : ''}
      </p>

      {charges.length === 0 ? (
        warnings.length === 0 && (
          <p className="hint empty-state">
            No charges stored for this client yet.
          </p>
        )
      ) : (
        charges.map((entry) => (
          <ChargeCard
            key={entry.charge_id}
            entry={entry}
            onResolved={readOnly ? () => {} : onRefresh}
            disabled={busy || readOnly}
            readOnly={readOnly}
            onViewLogic={setDecisionView}
          />
        ))
      )}

      <DecisionLogicModal
        open={Boolean(decisionView)}
        onClose={() => setDecisionView(null)}
        entry={decisionView?.entry}
        remedyKey={decisionView?.remedyKey}
        result={decisionView?.result}
        scenarioTitle={decisionView?.scenarioTitle}
        scenarioKey={decisionView?.scenarioKey || 'default'}
        allowOverride={canOverride}
        onOverrideSaved={handleOverrideSaved}
      />
    </section>
  )
}

function Stat({ label, value, tone }) {
  return (
    <div className={`stat stat--${tone}`}>
      <p className="stat-value">{value}</p>
      <p className="stat-label">{label}</p>
    </div>
  )
}
