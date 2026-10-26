export default function EligibilityModal({ open, charge, onClose }) {
  if (!open || !charge) return null

  const assessment = charge.eligibility || {
    label: 'Unknown',
    summary: 'No decision details are available yet.',
    steps: [],
    engine: 'none',
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="eligibility-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header-row">
          <h2 id="eligibility-title" className="card-title" style={{ margin: 0 }}>
            Eligibility decision details
          </h2>
          <button type="button" className="icon-close" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="client-info" style={{ marginTop: 16 }}>
          <div>
            <p className="field-label">Charge</p>
            <p className="field-value">{charge.raw_offense_text || '—'}</p>
          </div>
          <div>
            <p className="field-label">Degree</p>
            <p className="field-value">{charge.degree || '—'}</p>
          </div>
          <div>
            <p className="field-label">Disposition</p>
            <p className="field-value">{charge.disposition_raw || charge.outcome || '—'}</p>
          </div>
          <div>
            <p className="field-label">Result</p>
            <p className="field-value">{assessment.label}</p>
          </div>
        </div>

        <p className="hint" style={{ marginTop: 16 }}>
          {assessment.summary}
        </p>

        <div className="case-group">
          <h3 className="case-group-title">Rules / conditions evaluated</h3>
          {assessment.steps?.length ? (
            <table className="case-table">
              <thead>
                <tr>
                  <th>Condition</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {assessment.steps.map((step, index) => (
                  <tr key={`${step.condition}-${index}`}>
                    <td>{step.condition}</td>
                    <td>{step.result}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="hint">
              Decision detail will appear here when the eligibility engine
              provides structured reasoning.
            </p>
          )}
        </div>

        <p className="hint">
          Engine: {assessment.engine || 'n/a'} — prototype output; attorney
          judgment controls the filing decision.
        </p>

        <div className="action-row modal-actions">
          <button type="button" className="button-primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}
