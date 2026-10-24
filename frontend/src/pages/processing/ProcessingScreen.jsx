import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { searchAndStoreCase } from '../../api/processing.js'
import AppNav from '../../shared/AppNav.jsx'
import './ProcessingScreen.css'

/**
 * Case search: one case-number field and one button, nothing else.
 *
 * A successful search stores the case and hands off to Stored, which is the
 * page that browses results and shows the eligibility assessment. Keeping
 * results off this page means searching stays a single action with a single
 * outcome.
 */
export default function ProcessingScreen() {
  const [caseNumber, setCaseNumber] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const navigate = useNavigate()

  async function handleSearch(e) {
    e.preventDefault()
    const trimmed = caseNumber.trim()
    if (!trimmed) {
      setError('Enter a case number to search.')
      return
    }

    setError(null)
    setBusy(true)
    try {
      const result = await searchAndStoreCase(trimmed)

      if (result.search?.status === 'not_found') {
        setError(`No case found on the Clerk site for ${trimmed}.`)
        return
      }
      if (result.search?.status && result.search.status !== 'found') {
        setError(
          result.search.message ||
            `Search returned status “${result.search.status}”.`,
        )
        return
      }

      navigate('/stored', { state: { caseNumber: trimmed } })
    } catch (err) {
      setError(err.message || 'Search failed. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <AppNav />
      <main className="processing-page">
        <p className="breadcrumb">Dashboard / Case Search</p>
        <h1>Case Search</h1>

        <section className="card">
          <h2 className="card-title">Search or Retrieve a Case</h2>
          <form className="search-form" onSubmit={handleSearch}>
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
                {busy ? 'Working…' : 'Search'}
              </button>
            </div>
          </form>
          {error && (
            <p className="banner banner--error" role="alert">
              {error}
            </p>
          )}
        </section>
      </main>
    </>
  )
}
