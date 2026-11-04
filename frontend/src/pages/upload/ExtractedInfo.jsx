const COURT_LABELS = {
  COMMON_PLEAS: 'Common Pleas',
  MUNICIPAL: 'Municipal Court',
}

const ACTION_LABELS = {
  SEAL: 'Seal',
  EXPUNGE: 'Expunge',
}

// Display Date as MM/DD/YYYY
// Currently assumes YYYY-MM-DD format, format should match the spreadsheet's
// Splits the string instead of using Date so the timezone can't shift the day
export function formatDate(iso) {
function formatDate(iso) {
  if (!iso) return '—'
  if (!iso.includes('-')) return iso
  const [year, month, day] = iso.split('-')
  return `${month}/${day}/${year}`
}

// Pairs each charge with its degree, e.g. "Theft (M1); Trespass (M4)"
export function formatCharges(charges, degrees) {
  return charges
    .map((charge, i) => (degrees[i] ? `${charge} (${degrees[i]})` : charge))
    .join('; ')
}

function formatEligible(eligible) {
  if (eligible === true) return 'Yes'
  if (eligible === false) return 'No'
  return '—'
}

export default function ExtractedInfo({ data, selectedCaseIds, onToggleCase }) {
  if (!data) {
    return (
      <>
        <p className="hint empty-state">
          Upload an eligibility spreadsheet to see the client's cases.
        </p>
        <div className="client-info">
          <Field label="Full name" value="—" />
          <Field label="Date of birth" value="—" />
          <Field label="Aliases" value="—" />
        </div>
      </>
    )
  }

  const { client, cases, warnings } = data
  const convictions = cases.filter((c) => c.category === 'CONVICTION')
  const nonConvictions = cases.filter((c) => c.category === 'NON_CONVICTION')

  return (
    <>
      <div className="client-info">
        <Field label="Full name" value={client.fullName} />
        <Field label="Date of birth" value={formatDate(client.dateOfBirth)} />
        <Field
          label="Aliases"
          value={client.aliases.length ? client.aliases.join('; ') : 'None'}
          value={client.aliases.length ? client.aliases.join(', ') : 'None'}
        />
      </div>

      {warnings.length > 0 && (
        <ul className="banner banner--warning">
          {warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}

      <CaseTable
        title="Convictions"
        cases={convictions}
        selectedCaseIds={selectedCaseIds}
        onToggleCase={onToggleCase}
      />
      <CaseTable
        title="Non-Convictions"
        cases={nonConvictions}
        selectedCaseIds={selectedCaseIds}
        onToggleCase={onToggleCase}
      />
    </>
  )
}

function Field({ label, value }) {
  return (
    <div>
      <p className="field-label">{label}</p>
      <p className="field-value">{value}</p>
    </div>
  )
}

function CaseTable({ title, cases, selectedCaseIds, onToggleCase }) {
  return (
    <div className="case-group">
      <h3 className="case-group-title">{title}</h3>
      {cases.length === 0 ? (
        <p className="hint">None in this spreadsheet.</p>
      ) : (
        <table className="case-table">
          <thead>
            <tr>
              <th aria-label="Select" />
              <th>Case number</th>
              <th>Court</th>
              <th>Charge</th>
              <th>Result date</th>
              <th>Judge</th>
              <th>Eligible</th>
              <th>Seal/Expunge</th>
            </tr>
          </thead>
          <tbody>
            {cases.map((c) => (
              <tr
                key={c.id}
                className={selectedCaseIds.includes(c.id) ? 'is-selected' : undefined}
              >
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Select case ${c.caseNumber}`}
                    checked={selectedCaseIds.includes(c.id)}
                    onChange={() => onToggleCase(c.id)}
                  />
                </td>
                <td>{c.caseNumber}</td>
                <td>{c.courtDivision ? COURT_LABELS[c.courtDivision] : c.court || '—'}</td>
                <td>
                  {c.charge} ({c.degree})
                </td>
                <td>{formatDate(c.resultDate)}</td>
                <td>{c.judgeName || '—'}</td>
                <td>{formatEligible(c.eligible)}</td>
                <td>{ACTION_LABELS[c.action] || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
