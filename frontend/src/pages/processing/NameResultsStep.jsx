import { useMemo, useState } from 'react'

/**
 * Who the Clerk has under this name, for a paralegal to choose between.
 *
 * This screen exists because the tool cannot identify anybody and must not
 * appear to. A real search for one name came back like this:
 *
 *   SYNTH ALEX        born 01/02/1980   70 rows, 92 cases
 *   SYNTH ALEX L      born 01/02/1980   13 rows, 16 cases
 *   SYNTH ALEX LEE    born 01/02/1980    1 row,   1 case
 *   SYNTH ALEX        date not printed   9 rows, 10 cases
 *
 * Almost certainly one person, spelled three ways, with some cases
 * carrying no date of birth at all. So the choice is not "pick the right
 * row" -- it is "tick everything that is my client", across spellings and
 * including undated cases, and pull it onto one record. A date of birth is
 * often unknown, and nothing here requires one.
 *
 * No best match, no pre-selection, no ranking by likelihood. Picking wrong
 * attaches a stranger's convictions to a client, and the felony tally that
 * drives R.C. 2953.32 is counted across that record.
 */

// Enough case numbers to recognise a client by, without turning a common
// name into a wall of text.
const SHOWN_CASES = 8

export default function NameResultsStep({
  query,
  groups = [],
  anomalies = [],
  resultCount = 0,
  busy = false,
  error = null,
  pull = null,
  onStop,
  onChoose,
  onBack,
}) {
  const [picked, setPicked] = useState(() => new Set())
  const name = [query?.first_name, query?.last_name].filter(Boolean).join(' ')

  const chosen = useMemo(
    () => groups.filter((group) => picked.has(group.key)),
    [groups, picked],
  )
  const caseNumbers = useMemo(() => {
    const seen = []
    for (const group of chosen) {
      for (const number of group.case_numbers || []) {
        if (!seen.includes(number)) seen.push(number)
      }
    }
    return seen
  }, [chosen])

  function toggle(key) {
    setPicked((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function confirm() {
    if (!chosen.length) return
    // The fullest spelling the reviewer ticked is the one worth keeping on
    // the record, and a date of birth from any ticked listing applies to
    // all of them, since they have just said these are one person.
    const named = [...chosen].sort(
      (a, b) => (b.name || '').length - (a.name || '').length,
    )[0]
    const dated = chosen.find((group) => group.date_of_birth)
    onChoose({
      name: named.name,
      date_of_birth: dated?.date_of_birth || null,
      case_numbers: caseNumbers,
    })
  }

  return (
    <main className="processing-page">
      <div className="stored-detail-head">
        <h1>Results for {name || 'this name'}</h1>
        <button
          type="button"
          className="button-secondary"
          disabled={busy}
          onClick={onBack}
        >
          New search
        </button>
      </div>

      {error && (
        <p className="banner banner--error" role="alert">
          {error}
        </p>
      )}

      {anomalies.length > 0 && (
        <div className="banner banner--caution" role="alert">
          <strong>What the Clerk prints does not identify anyone.</strong>
          <ul className="banner-list">
            {anomalies.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
          <p>
            Nothing has been saved. Check the cases against what your client
            has told you before choosing.
          </p>
        </div>
      )}

      <section className="card">
        <h2 className="card-title">Which of these is your client?</h2>

        <p className="hint">
          {resultCount} case {resultCount === 1 ? 'row' : 'rows'} under{' '}
          {groups.length} {groups.length === 1 ? 'listing' : 'listings'}. One
          person&rsquo;s record is often spread across several spellings of
          their name, and some cases carry no date of birth, so tick
          everything that is theirs.
        </p>

        {groups.length === 0 && !busy && (
          <p className="hint empty-state">
            Nothing is filed under that name. Check the spelling, or try
            without a first name.
          </p>
        )}

        {groups.map((group) => (
          <label
            className={
              picked.has(group.key)
                ? 'name-candidate is-picked'
                : 'name-candidate'
            }
            key={group.key}
          >
            <div className="name-candidate-head">
              <div className="name-candidate-id">
                <input
                  type="checkbox"
                  checked={picked.has(group.key)}
                  onChange={() => toggle(group.key)}
                  disabled={busy || (group.case_numbers || []).length === 0}
                />
                <span>
                  <strong>{group.name}</strong>
                  <span className="hint">
                    {' '}
                    · born {group.date_of_birth || 'not printed'}
                  </span>
                </span>
              </div>
              <span className="hint">
                {(group.case_numbers || []).length}{' '}
                {(group.case_numbers || []).length === 1 ? 'case' : 'cases'}
              </span>
            </div>

            <p className="hint">
              {(group.courts || []).join(', ') || 'Court not printed'}
            </p>

            {(group.case_numbers || []).length > 0 && (
              <>
                <ul className="name-candidate-cases">
                  {group.case_numbers.slice(0, SHOWN_CASES).map((number) => (
                    <li key={number}>
                      <code>{number}</code>
                    </li>
                  ))}
                </ul>
                {group.case_numbers.length > SHOWN_CASES && (
                  <p className="hint">
                    and {group.case_numbers.length - SHOWN_CASES} more
                  </p>
                )}
              </>
            )}

            {/* Said on the listing itself, where the choice is made, rather
                than once at the top where it would be read past. */}
            {group.caution && (
              <p className="banner banner--caution" role="note">
                {group.caution}
              </p>
            )}
          </label>
        ))}
      </section>

      {groups.length > 0 && (
        <section className="card name-confirm">
          <p>
            <strong>
              {chosen.length} {chosen.length === 1 ? 'listing' : 'listings'}{' '}
              ticked · {caseNumbers.length}{' '}
              {caseNumbers.length === 1 ? 'case' : 'cases'}
            </strong>
          </p>
          <p className="hint">
            These will be pulled from the Clerk onto one record and assessed
            together, which is how the felony count in R.C. 2953.32 is
            counted. Pulling is paced to be polite to the Clerk, so a large
            record takes a while.
          </p>
          <button
            type="button"
            className="button-primary"
            disabled={busy || caseNumbers.length === 0}
            onClick={confirm}
          >
            {busy
              ? 'Pulling…'
              : `Pull ${caseNumbers.length} case${
                  caseNumbers.length === 1 ? '' : 's'
                } onto one record`}
          </button>
          {pull && (
            <>
              <p role="status">
                {pull.done} of {pull.total} cases done. Keep this page open.
              </p>
              <button
                type="button"
                className="button-secondary"
                disabled={pull.stopping}
                onClick={onStop}
              >
                {pull.stopping ? 'Stopping after this batch…' : 'Stop'}
              </button>
            </>
          )}
          {/* Repeated here because the one at the top of a long list of
              listings is out of sight from this button. */}
          {error && <p className="banner banner--error">{error}</p>}
        </section>
      )}
    </main>
  )
}
