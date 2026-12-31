
import { useEffect, useRef, useState } from 'react'
import { RequestChange } from './RuleRequests.jsx'
import {
  LEVEL_LABEL,
  MEASURED_FROM_LABEL,
  REMEDY_LABEL,
  monthsLabel,
} from './labels.js'

/**
 * The R.C. 2953.32(B)(1) waiting periods for one ruleset.
 *
 * Months rather than years throughout, because (B)(1)(a) sets six months for a
 * minor misdemeanour and years cannot express it.
 */
export default function WaitingPeriodTable({
  periods,
  editable,
  measuredFromOptions,
  onSave,
  onRequest = null,
  underReview = () => false,
  busy,
}) {
  return (
    <section className="card">
      <h2 className="card-title">Waiting periods</h2>
      <p className="hint">
        How long after final discharge each level has to wait. R.C.
        2953.32(B)(1)(a) for sealing, (B)(1)(b) for expungement.
        {editable &&
          ' Type the length in months. The line under the box shows the same length in years.'}
      </p>
      <ul className="laws-periods">
        {periods.map((period) => (
          <PeriodRow
            key={`${period.remedy}-${period.level}`}
            period={period}
            editable={editable}
            measuredFromOptions={measuredFromOptions}
            onSave={onSave}
            onRequest={onRequest}
            held={underReview('waiting_period', period.remedy, period.level)}
            busy={busy}
          />
        ))}
      </ul>
    </section>
  )
}

/** Whole months, shown as years when that is easier to read. */
function monthsAside(value) {
  if (!/^\d+$/.test(value)) return 'Use a whole number, such as 12 or 36.'
  const months = Number(value)
  if (months === 0) return 'No waiting period'
  const years = Math.floor(months / 12)
  const rest = months % 12
  if (years === 0) return rest === 1 ? '1 month' : `${rest} months`
  if (rest === 0) return years === 1 ? '1 year' : `${years} years`
  const yearText = years === 1 ? '1 year' : `${years} years`
  const monthText = rest === 1 ? '1 month' : `${rest} months`
  return `${yearText} and ${monthText}`
}

function PeriodRow({ period, editable, measuredFromOptions, onSave, onRequest, held, busy }) {
  const [months, setMonths] = useState(String(period.months))
  const [measuredFrom, setMeasuredFrom] = useState(period.measured_from)
  const [citation, setCitation] = useState(period.citation ?? '')

  // Track the last server values. Unchanged values after a refused save
  // must not overwrite the user's edits.
  const lastServerValues = useRef({
    months: period.months,
    measuredFrom: period.measured_from,
    citation: period.citation ?? '',
  })

  useEffect(() => {
    const next = {
      months: period.months,
      measuredFrom: period.measured_from,
      citation: period.citation ?? '',
    }

    const previous = lastServerValues.current

    if (
      next.months !== previous.months ||
      next.measuredFrom !== previous.measuredFrom ||
      next.citation !== previous.citation
    ) {
      setMonths(String(next.months))
      setMeasuredFrom(next.measuredFrom)
      setCitation(next.citation)
      lastServerValues.current = next
    }
  }, [period.months, period.measured_from, period.citation])

  const monthsValue = /^\d+$/.test(months) ? Number(months) : null

  const dirty =
    months !== String(period.months) ||
    measuredFrom !== period.measured_from ||
    citation !== (period.citation ?? '')

  const label = `${REMEDY_LABEL[period.remedy] ?? period.remedy}, ${
    LEVEL_LABEL[period.level] ?? period.level
  }`

  const heading = (
    <h3 className="laws-period-title">
      {label}
      {held && <span className="laws-badge">under review</span>}
    </h3>
  )
  const request = onRequest && (
    <RequestChange
      label={label}
      busy={busy}
      onSubmit={(description) =>
        onRequest(
          { kind: 'waiting_period', remedy: period.remedy, level: period.level },
          description,
        )
      }
    />
  )

  if (!editable) {
    return (
      <li className="laws-period">
        {heading}
        <dl className="laws-period-fields">
          <div>
            <dt>Months</dt>
            <dd>{monthsLabel(period.months)}</dd>
          </div>
          <div>
            <dt>Measured from</dt>
            <dd>
              {MEASURED_FROM_LABEL[period.measured_from] ?? period.measured_from}
            </dd>
          </div>
          <div className="laws-period-citation">
            <dt>Citation</dt>
            <dd>{period.citation || '—'}</dd>
          </div>
        </dl>
        {request}
      </li>
    )
  }

  return (
    <li className={dirty ? 'laws-period is-dirty' : 'laws-period'}>
      <div className="laws-period-head">
        {heading}
        <button
          type="button"
          className="button-secondary"
          aria-label={`Save ${label}`}
          disabled={!dirty || busy || monthsValue === null}
          onClick={() =>
            onSave({
              remedy: period.remedy,
              level: period.level,
              months: Number(months),
              measuredFrom,
              citation: citation.trim() || null,
            })
          }
        >
          Save
        </button>
      </div>
      <div className="laws-period-fields">
        <label>
          Months
          <span className="visually-hidden">, {label}</span>
          <input
            type="number"
            min="0"
            className="laws-months"
            autoComplete="off"
            value={months}
            onChange={(e) => setMonths(e.target.value)}
          />
          <span className="laws-period-aside">{monthsAside(months)}</span>
        </label>
        <label>
          Measured from
          <span className="visually-hidden">, {label}</span>
          <select
            value={measuredFrom}
            onChange={(e) => setMeasuredFrom(e.target.value)}
          >
            {measuredFromOptions.map((option) => (
              <option key={option} value={option}>
                {MEASURED_FROM_LABEL[option] ?? option}
              </option>
            ))}
          </select>
        </label>
        <label className="laws-period-citation">
          Citation
          <span className="visually-hidden">, {label}</span>
          <input
            type="text"
            value={citation}
            onChange={(e) => setCitation(e.target.value)}
            placeholder="R.C. 2953.32(B)(1)(a)"
          />
        </label>
      </div>
      {request}
    </li>
  )
}
