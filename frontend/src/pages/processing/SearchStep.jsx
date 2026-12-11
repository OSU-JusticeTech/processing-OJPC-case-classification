import Breadcrumb from '../../shared/Breadcrumb.jsx'

export default function SearchStep({
  caseNumber,
  setCaseNumber,
  busy,
  error,
  onSearch,
  nameQuery,
  setNameQuery,
  onNameSearch,
}) {
  function field(key) {
    return {
      value: nameQuery?.[key] ?? '',
      onChange: (e) => setNameQuery({ ...nameQuery, [key]: e.target.value }),
      disabled: busy,
    }
  }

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

      <section className="card">
        <h2 className="card-title">Don&rsquo;t have the case number?</h2>
        <p className="hint">
          Search the Clerk by name and pick your client from what comes back.
          A date of birth narrows it a long way, but the Clerk does not print
          one for every case, so you will still have to confirm which listing
          is theirs.
        </p>

        <form className="search-form" onSubmit={onNameSearch}>
          <div className="name-search-grid">
            <div>
              <label htmlFor="last-name" className="field-label">
                Last name
              </label>
              <input id="last-name" type="text" autoComplete="off" {...field('last_name')} />
            </div>
            <div>
              <label htmlFor="first-name" className="field-label">
                First name
              </label>
              <input id="first-name" type="text" autoComplete="off" {...field('first_name')} />
            </div>
            <div>
              <label htmlFor="dob" className="field-label">
                Date of birth (optional)
              </label>
              <input
                id="dob"
                type="text"
                placeholder="mm/dd/yyyy"
                autoComplete="off"
                {...field('date_of_birth')}
              />
            </div>
          </div>
          <button
            type="submit"
            className="button-secondary"
            disabled={busy || !(nameQuery?.last_name || '').trim()}
          >
            {busy ? 'Searching…' : 'Search by name'}
          </button>
        </form>
      </section>
    </main>
  )
}
