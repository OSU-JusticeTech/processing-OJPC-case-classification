const COURT_ROWS = [
  { courtForm: 'COMMON_PLEAS', label: 'Hamilton County Common Pleas' },
  { courtForm: 'MUNICIPAL', label: 'Hamilton County Municipal Court' },
  { courtForm: null, label: 'Others' },
]

export default function ApplicationSummary({ cases, selectedCaseIds }) {
  const selected = cases.filter((c) => selectedCaseIds.includes(c.id))

  return (
    <table className="case-table application-summary">
      <thead>
        <tr>
          <th>Court</th>
          <th className="numeric">Applications</th>
        </tr>
      </thead>
      <tbody>
        {COURT_ROWS.map((row) => (
          <tr key={row.label}>
            <td>{row.label}</td>
            <td className="numeric">
              {selected.filter((c) => c.courtForm === row.courtForm).length}
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td>Total Applications</td>
          <td className="numeric">
            <span className="total-badge">{selected.length}</span>
          </td>
        </tr>
      </tfoot>
    </table>
  )
}
