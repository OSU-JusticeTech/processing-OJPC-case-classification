export default function SearchStep({
  development = false,
  caseNumber,
  setCaseNumber,
  busy,
  error,
  onSearch,
}) {
  return (
    <main className="processing-page">
      <p className="breadcrumb">Dashboard / Case Search</p>
      <h1>Case Search</h1>
      <p className="page-intro">
        {development ? 'Enter a synthetic case number from SYN-1001 through SYN-1012 to load local test data.' : <>Enter a Hamilton County case number. If the case is already stored it
        will be loaded; otherwise it will be retrieved from the Clerk of Courts,
        processed, and saved.</>}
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
              placeholder={development ? 'e.g. SYN-1001' : 'e.g. B 1700608'}
              autoComplete="off"
              disabled={busy}
            />
            <button type="submit" className="button-primary" disabled={busy}>
              {busy ? 'Searching…' : 'Search'}
            </button>
          </div>
        </form>
        <p className="hint">
          {development ? 'These records are fictional. This local mode does not retrieve live court records.' : 'One search handles both stored cases and new Clerk retrievals.'}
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
