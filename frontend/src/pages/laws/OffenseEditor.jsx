import { useEffect, useState } from 'react'
import { RequestChange } from './RuleRequests.jsx'
import {
  FLAG_CITATION,
  FLAG_LABEL,
  degreeLabel,
  statuteLabel,
} from './labels.js'

/**
 * One statute's classification: the degree, and which exclusions catch it.
 *
 * Degree and flags save separately because they are different writes with
 * different scopes. The degree goes to this ruleset's own override row, and
 * the flags go to offense_flags, which is already per-ruleset.
 */
export default function OffenseEditor({
  offense,
  editable,
  degrees,
  flags,
  onSaveDegree,
  onSaveFlag,
  onRequest = null,
  onClose,
  busy,
}) {
  const [degree, setDegree] = useState(offense.degree ?? '')
  const [citation, setCitation] = useState(offense.degree_citation ?? '')
  const [note, setNote] = useState(offense.degree_note ?? '')

  useEffect(() => {
    setDegree(offense.degree ?? '')
    setCitation(offense.degree_citation ?? '')
    setNote(offense.degree_note ?? '')
  }, [offense.id, offense.degree, offense.degree_citation, offense.degree_note])

  const dirty =
    degree !== (offense.degree ?? '') ||
    citation !== (offense.degree_citation ?? '') ||
    note !== (offense.degree_note ?? '')

  return (
    <section className="card">
      <div className="laws-detail-head">
        <h2 className="card-title">
          {statuteLabel(offense.section, offense.subsection)} — {offense.name}
        </h2>
        <button type="button" className="button-secondary" onClick={onClose}>
          Close
        </button>
      </div>

      {onRequest && (
        <RequestChange
          label={statuteLabel(offense.section, offense.subsection)}
          busy={busy}
          onSubmit={(description) =>
            onRequest(
              { kind: 'offense', section: offense.section, subsection: offense.subsection },
              description,
            )
          }
        />
      )}

      <h3 className="case-group-title">Degree</h3>
      <p className="hint">
        Degree sets both the R.C. 2953.32(A)(1) exclusions and the (B)(1)
        waiting period. “Varies by case facts” is the honest answer for most of
        Title 29, and the note is where a reviewer records which fact decides
        it.
      </p>

      {offense.degree_overridden && (
        <p className="hint laws-override-note">
          This ruleset assigns a degree of its own here, departing from the
          shared statute row.
        </p>
      )}

      <div className="laws-field-grid">
        <label className="laws-field">
          <span className="field-label">Degree</span>
          {editable ? (
            <select
              value={degree}
              onChange={(e) => setDegree(e.target.value)}
            >
              <option value="">Not yet read</option>
              {degrees.map((option) => (
                <option key={option} value={option}>
                  {degreeLabel(option)}
                </option>
              ))}
            </select>
          ) : (
            <span className="field-value">{degreeLabel(offense.degree)}</span>
          )}
        </label>

        <label className="laws-field">
          <span className="field-label">Division that sets it</span>
          {editable ? (
            <input
              type="text"
              value={citation}
              onChange={(e) => setCitation(e.target.value)}
              placeholder={`R.C. ${offense.section}(B)`}
            />
          ) : (
            <span className="field-value">
              {offense.degree_citation || '—'}
            </span>
          )}
        </label>
      </div>

      <label className="laws-field laws-field--wide">
        <span className="field-label">
          {degree === 'varies'
            ? 'Which fact decides the degree'
            : 'Note'}
        </span>
        {editable ? (
          <textarea
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. value of the property, or a prior conviction under this section"
          />
        ) : (
          <span className="field-value">{offense.degree_note || '—'}</span>
        )}
      </label>

      {editable && (
        <div className="laws-actions">
          <button
            type="button"
            className="button-primary"
            disabled={!dirty || busy}
            onClick={() =>
              onSaveDegree({
                section: offense.section,
                subsection: offense.subsection,
                degree,
                degreeCitation: citation.trim() || null,
                degreeNote: note.trim() || null,
              })
            }
          >
            Save degree
          </button>
        </div>
      )}

      <h3 className="case-group-title">Statute-identity exclusions</h3>
      <p className="hint">
        Removing a flag asserts the opposite of adding one: that the statute is
        not caught by that exclusion. Both directions change a client’s answer.
      </p>
      <div className="laws-flags">
        {flags.map((flag) => (
          <FlagRow
            key={flag}
            flag={flag}
            value={offense.flags[flag]}
            editable={editable}
            busy={busy}
            onSave={(payload) =>
              onSaveFlag({
                section: offense.section,
                subsection: offense.subsection,
                flag,
                ...payload,
              })
            }
          />
        ))}
      </div>
    </section>
  )
}

function FlagRow({ flag, value, editable, busy, onSave }) {
  const present = Boolean(value)
  const [note, setNote] = useState(value?.note ?? '')
  const [needsFactCheck, setNeedsFactCheck] = useState(
    Boolean(value?.needs_fact_check),
  )

  useEffect(() => {
    setNote(value?.note ?? '')
    setNeedsFactCheck(Boolean(value?.needs_fact_check))
  }, [value?.note, value?.needs_fact_check])

  const dirty =
    present &&
    (note !== (value?.note ?? '') ||
      needsFactCheck !== Boolean(value?.needs_fact_check))

  return (
    <div className={present ? 'laws-flag is-on' : 'laws-flag'}>
      <div className="laws-flag-head">
        <label className="laws-checkbox">
          <input
            type="checkbox"
            checked={present}
            disabled={!editable || busy}
            onChange={(e) =>
              onSave({
                present: e.target.checked,
                needsFactCheck,
                note: note.trim() || null,
              })
            }
          />
          <span>{FLAG_LABEL[flag] ?? flag}</span>
        </label>
        <span className="laws-flag-citation">{FLAG_CITATION[flag]}</span>
      </div>

      {present && (
        <div className="laws-flag-body">
          <label className="laws-checkbox">
            <input
              type="checkbox"
              checked={needsFactCheck}
              disabled={!editable || busy}
              onChange={(e) => setNeedsFactCheck(e.target.checked)}
            />
            <span>
              Only on the case facts (asks a question instead of barring)
            </span>
          </label>
          {editable ? (
            <>
              <textarea
                rows={2}
                aria-label={`Note, ${FLAG_LABEL[flag] ?? flag}`}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Why this statute is caught, and any condition"
              />
              <button
                type="button"
                className="button-secondary"
                disabled={!dirty || busy}
                onClick={() =>
                  onSave({
                    present: true,
                    needsFactCheck,
                    note: note.trim() || null,
                  })
                }
              >
                Save flag
              </button>
            </>
          ) : (
            value?.note && <p className="hint">{value.note}</p>
          )}
        </div>
      )}
    </div>
  )
}
