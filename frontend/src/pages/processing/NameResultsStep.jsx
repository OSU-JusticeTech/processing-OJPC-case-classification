import { useMemo, useState } from 'react'
import Breadcrumb from '../../shared/Breadcrumb.jsx'

/**
 * Pick a person by name, confirm it is them, then go on to validation.
 *
 * The Clerk identifies people only by name and, usually, a date of birth. So:
 *
 * - The same name with two dates of birth is two people in the list.
 * - The same name and date is one entry, but could still be two people. The
 *   confirm view says so and lists the cases, so a wrong one can be unticked.
 * - Cases with no date of birth cannot be tied to anybody. They are listed
 *   under the name with nothing ticked.
 * - Another spelling with the same date is offered on the confirm view, never
 *   added without being ticked.
 * - The reviewer can tick several listings, or all the dated ones, and confirm
 *   them as one person. If their dates of birth differ, the confirm view says
 *   so and asks which one goes on the record.
 *
 * Nothing is chosen for the reviewer. A stranger's case on a client's record
 * changes the felony count in R.C. 2953.32.
 */

// Past this, offer a filter.
const LONG_LIST = 10

const wordList = (name) => (name || '').toUpperCase().match(/[A-Z]+/g) || []
const words = (name) => new Set(wordList(name))

const hasCharges = (entry) => /criminal|traffic/i.test(entry.court || '')

/** Stricter, for undated cases: surname and first name match, in order. */
function startsTheSame(a, b) {
  const [short, long] = [wordList(a), wordList(b)].sort((x, y) => x.length - y.length)
  return short.length > 1 && short.every((word, i) => long[i] === word)
}

/** Every word typed appears in the name or the date of birth. */
function matchesFilter(person, filter) {
  const text = `${person.name} ${person.born || ''}`.toUpperCase()
  return filter.toUpperCase().split(/\s+/).every((word) => text.includes(word))
}

/** One name could be a shorter spelling of the other. */
function couldBeSameName(a, b) {
  const [short, long] = [words(a), words(b)].sort((x, y) => x.size - y.size)
  return short.size > 1 && [...short].every((word) => long.has(word))
}

/** Fold the API's listings into people. Undated ones join under their name. */
function toPeople(groups) {
  const people = new Map()
  for (const group of groups) {
    const cases = group.cases || []
    if (cases.length === 0) continue
    const key = group.undated ? `undated|${group.name}` : group.key
    const person = people.get(key) || {
      key,
      name: group.name,
      born: group.date_of_birth || null,
      cases: [],
    }
    for (const entry of cases) {
      if (!person.cases.some((c) => c.case_number === entry.case_number)) {
        person.cases.push(entry)
      }
    }
    people.set(key, person)
  }
  return [...people.values()]
}

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** The different dates of birth among some listings. */
const birthDates = (listings) => [
  ...new Set(listings.map((entry) => entry.born).filter(Boolean)),
]

const bornText = (person) =>
  person.born ? `Born ${person.born}` : 'No date of birth printed'

function describe(person) {
  const courts = [...new Set(person.cases.map((c) => c.court).filter(Boolean))]
  const years = person.cases.map((c) => c.filed_year).filter(Boolean)
  const from = Math.min(...years)
  const to = Math.max(...years)
  return [
    plural(person.cases.length, 'case'),
    years.length > 0 && (from === to ? `filed ${from}` : `filed ${from} to ${to}`),
    courts.join(', '),
  ]
    .filter(Boolean)
    .join(' · ')
}

function CaseChoices({ cases, ticked, busy, onToggle }) {
  return (
    <ul className="person-cases">
      {cases.map((entry) => (
        <li key={entry.case_number}>
          <label>
            <input
              type="checkbox"
              checked={ticked.has(entry.case_number)}
              disabled={busy}
              onChange={() => onToggle([entry.case_number])}
            />{' '}
            <code>{entry.case_number}</code>
            <span className="hint">
              {' '}
              {[entry.court, entry.filed_year].filter(Boolean).join(' · ')}
            </span>
          </label>
        </li>
      ))}
    </ul>
  )
}

export default function NameResultsStep({
  query,
  groups = [],
  busy = false,
  error = null,
  pull = null,
  onStop,
  onChoose,
  onBack,
}) {
  const people = useMemo(() => toPeople(groups), [groups])
  const ticketsOnly = groups.filter((group) => !group.cases?.length).length
  // Listings ticked on the results, by key. Kept when coming back from confirm.
  const [marked, setMarked] = useState(() => new Set())
  // The listings being confirmed as one person. Null while on the results.
  const [chosen, setChosen] = useState(null)
  // Key of the listing whose name and date of birth go on the record.
  const [recordKey, setRecordKey] = useState(null)
  const [filter, setFilter] = useState('')
  const [ticked, setTicked] = useState(() => new Set())
  const searched = [query?.first_name, query?.last_name].filter(Boolean).join(' ')

  function open(listings) {
    const dated = listings.filter((entry) => entry.born)
    setChosen(listings)
    // Undated cases under one name can belong to anybody, so none start ticked.
    setTicked(new Set(dated.flatMap((entry) => entry.cases.map((c) => c.case_number))))
    // Different dates of birth: only the reviewer knows which one is right.
    setRecordKey(birthDates(dated).length > 1 ? null : (dated[0] || listings[0]).key)
  }

  function mark(entries, on) {
    setMarked((current) => {
      const next = new Set(current)
      for (const { key } of entries) {
        if (on) next.add(key)
        else next.delete(key)
      }
      return next
    })
  }

  function toggle(numbers) {
    setTicked((current) => {
      const next = new Set(current)
      const remove = numbers.every((number) => next.has(number))
      for (const number of numbers) {
        if (remove) next.delete(number)
        else next.add(number)
      }
      return next
    })
  }

  if (!chosen) {
    const shown = people.filter((entry) => matchesFilter(entry, filter))
    const dated = shown.filter((entry) => entry.born)
    const undatedPeople = shown.filter((entry) => !entry.born)
    const markedPeople = people.filter((entry) => marked.has(entry.key))
    const datedMarked = dated.filter((entry) => marked.has(entry.key)).length
    const list = (entries) => (
      <ul className="person-list">
        {entries.map((entry) => (
          <li className="person-row" key={entry.key}>
            <label className="person-pick">
              <input
                type="checkbox"
                aria-label={`Include ${entry.name}, ${bornText(entry).toLowerCase()}`}
                checked={marked.has(entry.key)}
                onChange={(e) => mark([entry], e.target.checked)}
              />
              <span>
                <strong>{entry.name}</strong>
                <span className="person-line">{bornText(entry)}</span>
                <span className="person-line hint">{describe(entry)}</span>
              </span>
            </label>
            {/* Hidden once anything is ticked: it would drop the other ticks. */}
            {marked.size === 0 && (
              <button
                type="button"
                className="button-secondary"
                aria-label={`Select ${entry.name}, ${bornText(entry).toLowerCase()}`}
                onClick={() => open([entry])}
              >
                Select
              </button>
            )}
          </li>
        ))}
      </ul>
    )
    return (
      <main className="processing-page">
        <Breadcrumb trail={['Case search']} current="Choose a person" />
        <h1>Who are you looking for?</h1>
        <p className="page-intro">
          {people.length === 0
            ? `Nobody was found for ${searched || 'that name'}. Check the spelling, or try without a first name.`
            : `The Clerk has these people for ${searched || 'that name'}. Use the date of birth to tell apart people with the same name.`}
        </p>
        {people.length > LONG_LIST && (
          <div className="person-filter">
            <label htmlFor="person-filter" className="field-label">
              Filter by name or date of birth
            </label>
            <input
              id="person-filter"
              type="text"
              autoComplete="off"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            <p className="hint" role="status">
              Showing {shown.length} of {people.length}
            </p>
          </div>
        )}
        {ticketsOnly > 0 && (
          <p className="hint">
            {plural(ticketsOnly, 'more listing')} had no case number, only a
            traffic ticket number, so there is nothing to validate.
          </p>
        )}
        {dated.length > 1 && (
          <div className="person-all">
            <label>
              <input
                type="checkbox"
                checked={datedMarked === dated.length}
                ref={(node) => {
                  if (node) {
                    node.indeterminate = datedMarked > 0 && datedMarked < dated.length
                  }
                }}
                onChange={(e) => mark(dated, e.target.checked)}
              />{' '}
              Select all {dated.length} with a date of birth
            </label>
            <p className="hint">
              If one person is listed more than once, tick each listing that is
              theirs.
            </p>
          </div>
        )}
        {list(dated)}
        {undatedPeople.length > 0 && (
          // Open when it is all there is, so the page never looks empty.
          <details className="person-undated" open={dated.length === 0}>
            <summary>
              {plural(undatedPeople.length, 'name')} with cases that have no
              date of birth
            </summary>
            {list(undatedPeople)}
          </details>
        )}
        <div className="action-row result-actions person-confirm">
          <button type="button" className="button-secondary" onClick={onBack}>
            New search
          </button>
          {markedPeople.length > 0 && (
            <button
              type="button"
              className="button-primary"
              onClick={() => open(markedPeople)}
            >
              Continue with {plural(markedPeople.length, 'listing')}
            </button>
          )}
        </div>
      </main>
    )
  }

  const several = chosen.length > 1
  const dates = birthDates(chosen)
  // A listing with no date of birth only names the record if that is all there is.
  const identities = dates.length > 0 ? chosen.filter((entry) => entry.born) : chosen
  const record = identities.find((entry) => entry.key === recordKey)
  const others = people.filter((other) => !chosen.includes(other))
  const spellings = others.filter(
    (other) =>
      other.born &&
      chosen.some(
        (entry) => entry.born === other.born && couldBeSameName(other.name, entry.name),
      ),
  )
  // Civil matters do not count here, and leaving them out also drops the
  // businesses and estates filed under a common name.
  const undated = others
    .filter(
      (other) =>
        !other.born &&
        chosen.some((entry) => entry.born && startsTheSame(other.name, entry.name)),
    )
    .map((other) => ({ ...other, cases: other.cases.filter(hasCharges) }))
    .filter((other) => other.cases.length > 0)
  const undatedCount = undated.reduce((sum, other) => sum + other.cases.length, 0)

  function confirm() {
    // Charges are what validation is for, so those cases come first.
    const cases = [...chosen, ...spellings, ...undated]
      .flatMap((entry) => entry.cases)
      .filter((entry) => ticked.has(entry.case_number))
    onChoose({
      name: record.name,
      date_of_birth: record.born,
      case_numbers: [
        ...new Set(
          [
            ...cases.filter(hasCharges),
            ...cases.filter((entry) => !hasCharges(entry)),
          ].map((entry) => entry.case_number),
        ),
      ],
    })
  }

  return (
    <main className="processing-page">
      <Breadcrumb trail={['Case search']} current="Confirm the person" />
      <h1>{several ? 'Are these all the same person?' : 'Is this the right person?'}</h1>

      {several && (
        <section className="card">
          <h2 className="card-title">
            {plural(chosen.length, 'listing')} as one person
          </h2>
          {dates.length > 1 && (
            <p className="banner banner--caution" role="note">
              These listings have different dates of birth: {dates.join(', ')}.
              The Clerk may have one wrong, or they may be different people. A
              case that isn&rsquo;t theirs changes the felony count.
            </p>
          )}
          {identities.length > 1 && (
            <fieldset className="person-record" disabled={busy}>
              <legend>Which name and date of birth go on the record?</legend>
              {identities.map((entry) => (
                <label key={entry.key}>
                  <input
                    type="radio"
                    name="person-record"
                    checked={entry.key === recordKey}
                    onChange={() => setRecordKey(entry.key)}
                  />{' '}
                  {entry.name}, {bornText(entry).toLowerCase()}
                </label>
              ))}
            </fieldset>
          )}
        </section>
      )}

      {chosen.map((entry) => (
        <section className="card" key={entry.key}>
          <h2 className="card-title">{entry.name}</h2>
          <p>{bornText(entry)}</p>
          <p className="hint">{describe(entry)}</p>

          {!entry.born && (
            <p className="banner banner--caution" role="note">
              These cases share a name but have no date of birth, so they could
              belong to different people. Tick only the ones you know are this
              person&rsquo;s.
            </p>
          )}
          {entry.born && entry.cases.length > 1 && (
            <p className="banner banner--caution" role="note">
              Two people with the same name and date of birth would appear
              together here. Untick any case that isn&rsquo;t this
              person&rsquo;s.
            </p>
          )}
          <CaseChoices
            cases={entry.cases}
            ticked={ticked}
            busy={busy}
            onToggle={toggle}
          />
        </section>
      ))}

      {(spellings.length > 0 || undated.length > 0) && (
        <section className="card">
          <h2 className="card-title">Could these be the same person?</h2>
          <p className="hint">
            They are not included unless you tick them. Leaving out a case that
            is theirs makes the felony count too low.
          </p>
          {spellings.map((other) => {
            const numbers = other.cases.map((c) => c.case_number)
            return (
              <div className="person-other" key={other.key}>
                <label>
                  <input
                    type="checkbox"
                    checked={numbers.every((number) => ticked.has(number))}
                    disabled={busy}
                    onChange={() => toggle(numbers)}
                  />{' '}
                  <strong>{other.name}</strong>,{' '}
                  {dates.length > 1 ? bornText(other).toLowerCase() : 'same date of birth'}
                </label>
                <p className="hint">{describe(other)}</p>
              </div>
            )
          })}
          {undated.length > 0 && (
            <details className="person-other">
              <summary>
                {plural(undatedCount, 'criminal or traffic case')} under this
                name with no date of birth
              </summary>
              {undated.map((other) => (
                <div key={other.key}>
                  <p>
                    <strong>{other.name}</strong>
                  </p>
                  <CaseChoices
                    cases={other.cases}
                    ticked={ticked}
                    busy={busy}
                    onToggle={toggle}
                  />
                </div>
              ))}
            </details>
          )}
        </section>
      )}

      {pull && (
        <p role="status">
          Getting cases from the Clerk: {pull.done} of {pull.total} done. Keep
          this page open.
        </p>
      )}
      {error && (
        <p className="banner banner--error" role="alert">
          {error}
        </p>
      )}

      {!record && (
        <p className="hint" role="status">
          Choose which name and date of birth go on the record to continue.
        </p>
      )}

      <div className="action-row result-actions person-confirm">
        <button
          type="button"
          className="button-secondary"
          disabled={busy}
          onClick={() => setChosen(null)}
        >
          Back to results
        </button>
        {pull && (
          <button
            type="button"
            className="button-secondary"
            disabled={pull.stopping}
            onClick={onStop}
          >
            {pull.stopping ? 'Stopping after this batch…' : 'Stop'}
          </button>
        )}
        <button
          type="button"
          className="button-primary"
          disabled={busy || ticked.size === 0 || !record}
          onClick={confirm}
        >
          {busy
            ? 'Getting cases…'
            : `Confirm and validate ${plural(ticked.size, 'case')}`}
        </button>
      </div>
    </main>
  )
}
