import Breadcrumb from '../../shared/Breadcrumb.jsx'

export default function SearchStep({
  caseNumber,
  setCaseNumber,
  busy,
  error,
  onSearch,
}) {
  return (
    <main className="processing-page">
      <Breadcrumb current="Case search" />
      <h1>Case search</h1>
      <p className="page-intro">
        Enter a Hamilton County case number. If the case is already stored it
        will be loaded; otherwise it will be retrieved from the Clerk of Courts,
        processed, and saved.
      </p>

      <section className="card">
        <h2 className="card-title">Search for a case</h2>
        <form className="search-form" onSubmit={onSearch}>
          <label htmlFor="case-number" className="field-label">
            Case number
          </label>
          <div className="search-row">
            <input
              id="case-number"
              type="text"
              value={caseNumber}
              onChange={(e) => setCaseNumber(e.target.value)}
              placeholder="e.g. B 1700608"
              autoComplete="off"
              disabled={busy}
            />
            <button type="submit" className="button-primary" disabled={busy}>
              {busy ? 'Searching…' : 'Search'}
            </button>
          </div>
        </form>
        <p className="hint">
          One search handles both stored cases and new Clerk retrievals.
        </p>
        {error && (
          <p className="banner banner--error" role="alert">
            {error}
          </p>
        )}
      </section>
    </main>
  )
}
