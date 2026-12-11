import Breadcrumb from '../../shared/Breadcrumb.jsx'

function display(value) {
  if (value === null || value === undefined || value === '') return '—'
  return String(value)
}

function Field({ label, value }) {
  return (
    <div>
      <p className="field-label">{label}</p>
      <p className="field-value">{display(value)}</p>
    </div>
  )
}

export default function ResultStep({
  caseRecord,
  notice,
  anomalies = [],
  error,
  source,
  busy = false,
  onBack,
  onValidate,
  onRefresh,
}) {
  const charges = caseRecord?.charges || []
  const isCivil = caseRecord?.case_category === 'civil' || !caseRecord?.charges_applicable
  const fromDatabase = source === 'database'

  return (
    <main className="processing-page">
      <Breadcrumb trail={['Case search']} current="Result" />
      <h1>Clerk search result</h1>
      <p className="page-intro">
        Review the information retrieved for this case before validating it
        against the court documents.
      </p>

      {notice && (
        <p className="banner banner--success" role="status">
          {notice}
        </p>
      )}

      {anomalies.length > 0 && (
        <div className="banner banner--caution" role="alert">
          <strong>This record may be incomplete.</strong>
          <ul className="banner-list">
            {anomalies.map((anomaly) => (
              <li key={anomaly}>{anomaly}</li>
            ))}
          </ul>
          <p>
            It was still saved, so nothing is lost. Check the case on the
            Clerk&rsquo;s own site before relying on what is shown here.
          </p>
        </div>
      )}

      {error && (
        <p className="banner banner--error" role="alert">
          {error}
        </p>
      )}

      <section className="card">
        <h2 className="card-title">Case information</h2>
        <div className="client-info">
          <Field label="Case number" value={caseRecord?.case_number} />
          <Field label="Court" value={caseRecord?.court} />
          <Field label="Judge" value={caseRecord?.judge} />
          <Field label="Case type" value={caseRecord?.case_type} />
          <Field label="Category" value={caseRecord?.case_category} />
          <Field label="Status" value={caseRecord?.status} />
          <Field label="Filed date" value={caseRecord?.filed_date} />
          <Field label="Source" value={source === 'database' ? 'Stored record' : 'Clerk of Courts'} />
        </div>
        {caseRecord?.case_caption && (
          <div className="case-group">
            <Field label="Case caption" value={caseRecord.case_caption} />
          </div>
        )}
        {fromDatabase && (
          <p className="hint">
            This came from the stored record, not a fresh Clerk request. If the
            docket has changed since it was saved, or it was stored from an
            incomplete scrape, re-pull it from the Clerk.
          </p>
        )}
      </section>

      <section className="card">
        <h2 className="card-title">Charges / counts</h2>
        {isCivil ? (
          <p className="hint">
            Civil case — no charge or conviction rows. Civil matters are not
            treated as criminal convictions.
          </p>
        ) : charges.length === 0 ? (
          <p className="hint">No charges were parsed for this case.</p>
        ) : (
          <table className="case-table">
            <thead>
              <tr>
                <th>Count</th>
                <th>Charge</th>
                <th>Degree</th>
                <th>Disposition</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              {charges.map((row, index) => (
                <tr key={`${row.id || index}-${row.raw_offense_text}`}>
                  <td>{display(row.count_number)}</td>
                  <td>{display(row.raw_offense_text)}</td>
                  <td>{display(row.degree)}</td>
                  <td>{display(row.disposition_raw || row.outcome)}</td>
                  <td>{display(row.disposition_date)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <div className="action-row result-actions">
        <button
          type="button"
          className="button-secondary"
          onClick={onBack}
          disabled={busy}
        >
          Back
        </button>
        {onRefresh && (
          <button
            type="button"
            className="button-secondary"
            onClick={onRefresh}
            disabled={busy}
          >
            {busy ? 'Refreshing…' : 'Refresh from Clerk'}
          </button>
        )}
        <button
          type="button"
          className="button-primary"
          onClick={onValidate}
          disabled={busy}
        >
          Validate
        </button>
      </div>
    </main>
  )
}
