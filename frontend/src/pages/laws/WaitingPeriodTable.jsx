import { useEffect, useState } from 'react'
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
  busy,
}) {
  return (
    <section className="card">
      <h2 className="card-title">Waiting periods</h2>
      <p className="hint">
        How long after final discharge each level has to wait. R.C.
        2953.32(B)(1)(a) for sealing, (B)(1)(b) for expungement.
      </p>
      <div className="laws-scroll">
        <table className="case-table">
          <thead>
            <tr>
              <th>Remedy</th>
              <th>Level</th>
              <th>Months</th>
              <th>Measured from</th>
              <th>Citation</th>
              {editable && <th aria-label="Save" />}
            </tr>
          </thead>
          <tbody>
            {periods.map((period) => (
              <PeriodRow
                key={`${period.remedy}-${period.level}`}
                period={period}
                editable={editable}
                measuredFromOptions={measuredFromOptions}
                onSave={onSave}
                busy={busy}
              />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function PeriodRow({ period, editable, measuredFromOptions, onSave, busy }) {
  const [months, setMonths] = useState(String(period.months))
  const [measuredFrom, setMeasuredFrom] = useState(period.measured_from)
  const [citation, setCitation] = useState(period.citation ?? '')

  // A save returns the whole ruleset, so the row has to re-sync or it would
  // keep showing the value typed into it even after a failed save.
  useEffect(() => {
    setMonths(String(period.months))
    setMeasuredFrom(period.measured_from)
    setCitation(period.citation ?? '')
  }, [period.months, period.measured_from, period.citation])

  const dirty =
    months !== String(period.months) ||
    measuredFrom !== period.measured_from ||
    citation !== (period.citation ?? '')

  if (!editable) {
    return (
      <tr>
        <td>{REMEDY_LABEL[period.remedy] ?? period.remedy}</td>
        <td>{LEVEL_LABEL[period.level] ?? period.level}</td>
        <td>{monthsLabel(period.months)}</td>
        <td>
          {MEASURED_FROM_LABEL[period.measured_from] ?? period.measured_from}
        </td>
        <td>{period.citation || '—'}</td>
      </tr>
    )
  }

  const label = `${REMEDY_LABEL[period.remedy] ?? period.remedy}, ${
    LEVEL_LABEL[period.level] ?? period.level
  }`

  return (
    <tr className={dirty ? 'laws-row is-dirty' : 'laws-row'}>
      <td>{REMEDY_LABEL[period.remedy] ?? period.remedy}</td>
      <td>{LEVEL_LABEL[period.level] ?? period.level}</td>
      <td>
        <input
          type="number"
          min="0"
          className="laws-months"
          aria-label={`Months, ${label}`}
          value={months}
          onChange={(e) => setMonths(e.target.value)}
        />
      </td>
      <td>
        <select
          aria-label={`Measured from, ${label}`}
          value={measuredFrom}
          onChange={(e) => setMeasuredFrom(e.target.value)}
        >
          {measuredFromOptions.map((option) => (
            <option key={option} value={option}>
              {MEASURED_FROM_LABEL[option] ?? option}
            </option>
          ))}
        </select>
      </td>
      <td>
        <input
          type="text"
          aria-label={`Citation, ${label}`}
          value={citation}
          onChange={(e) => setCitation(e.target.value)}
          placeholder="R.C. 2953.32(B)(1)(a)"
        />
      </td>
      <td>
        <button
          type="button"
          className="button-secondary"
          // Every row's button reads "Save", so the name has to carry the row
          // it belongs to or the table is unusable from a screen reader.
          aria-label={`Save ${label}`}
          disabled={!dirty || busy}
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
      </td>
    </tr>
  )
}
