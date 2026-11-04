/**
 * Human labels for the rules vocabularies, with the division each one comes
 * from.
 *
 * The values themselves stay as the database spells them: they are sent back
 * to the API and mirror CHECK constraints, so a label is never substituted
 * for a value anywhere.
 */

export const FLAG_LABEL = {
  offense_of_violence: 'Offence of violence',
  sexually_oriented: 'Sexually oriented',
  traffic: 'Traffic (Ch. 4510 etc.)',
  theft_in_office: 'Theft in office',
  domestic_violence: 'Domestic violence',
  protection_order_violation: 'Protection order violation',
  rc_2921_43: 'R.C. 2921.43',
}

export const FLAG_CITATION = {
  offense_of_violence: 'R.C. 2953.32(A)(1)(b), via 2901.01(A)(9)(a)',
  sexually_oriented: 'R.C. 2953.32(A)(1)(c), via 2950.01(A)',
  traffic: 'R.C. 2953.32(A)(1)(a)',
  theft_in_office: 'R.C. 2953.32(A)(1)(e), via 2921.41',
  domestic_violence: 'R.C. 2953.32(A)(2)(a), via 2919.25',
  protection_order_violation: 'R.C. 2953.32(A)(2)(b), via 2919.27',
  rc_2921_43: 'R.C. 2953.32(B)(1)(a)(iii)',
}

export const LEVEL_LABEL = {
  MM: 'Minor misdemeanour',
  M: 'Misdemeanour',
  F4_F5: 'Felony 4 or 5',
  F3: 'Felony 3',
  registry: 'Registry subject (Ch. 2950)',
  rc_2921_43: 'R.C. 2921.43 offence',
}

export const REMEDY_LABEL = {
  seal: 'Sealing',
  expunge: 'Expungement',
}

export const MEASURED_FROM_LABEL = {
  discharge: 'Final discharge',
  registry_end: 'End of registration duty',
}

export const STATUS_NOTE = {
  draft:
    'Editable. A draft is never used to answer a question, so work in progress cannot reach an attorney.',
  in_review:
    'Read-only here. This ruleset is reloaded from its seed file on every restart, so an edit made in the browser would be silently discarded. Start a draft instead.',
  published:
    'Read-only, permanently. Answers already given have to stay reproducible against the rules that produced them. A correction is a new version with its own effective date.',
  retired: 'Read-only. Superseded by a later ruleset.',
}

/** Months as the statute states them: years once it divides evenly. */
export function monthsLabel(months) {
  if (months === null || months === undefined) return '—'
  if (months === 0) return 'None'
  if (months % 12 === 0) {
    const years = months / 12
    return `${months} months (${years} ${years === 1 ? 'year' : 'years'})`
  }
  return `${months} months`
}

export function statuteLabel(section, subsection) {
  return subsection ? `R.C. ${section}(${subsection})` : `R.C. ${section}`
}

/**
 * How a degree reads on screen.
 *
 * An empty degree is "not yet read", which is deliberately different from
 * 'unclassified' (read, and the statute fixes no degree) and from 'varies'
 * (the division turns on case facts). Collapsing the three would hide which
 * statutes still need someone to go and read them.
 */
export function degreeLabel(degree) {
  if (!degree) return 'Not yet read'
  if (degree === 'unclassified') return 'No degree in statute'
  if (degree === 'varies') return 'Varies by case facts'
  return degree
}
