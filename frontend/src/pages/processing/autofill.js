/**
 * Filling the validation form from court documents.
 *
 * A filled value is a suggestion with a source, never an answer: it stays
 * marked until the reviewer confirms or edits it, and the form cannot be
 * signed while any are left. A value already on the form is never replaced.
 * If a document disagrees with it, both are shown and the reviewer picks.
 */

export const UNCHECKED = 'unchecked'
export const CONFIRMED = 'confirmed'
export const EDITED = 'edited'
/** The form already held something else; the document's value is on offer. */
export const DIFFERS = 'differs'

const FIELD_LABELS = {
  date_of_birth: 'Date of birth',
  aliases: 'Aliases',
  judge: 'Judge',
  filed_date: 'Filed date',
  degree: 'Degree',
  outcome: 'Outcome',
  disposition_date: 'Disposition date',
  sentence: 'Sentence',
  final_discharge_date: 'Final discharge date',
  raw_statute_code: 'Statute code',
}

export function clientKey(field) {
  return `client.${field}`
}

export function caseKey(field) {
  return `case.${field}`
}

export function chargeKey(chargeId, field) {
  return `charge.${chargeId}.${field}`
}

function isBlank(value) {
  return value === null || value === undefined || value === '' || value === 'unknown'
}

function comparable(value) {
  return String(value).toUpperCase().replace(/[^A-Z0-9]/g, '')
}

/** 03/04/2020 and 2020-03-04 are the same day. */
function isoDate(value) {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(value).trim())
  if (!match) return value
  return `${match[3]}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}`
}

function sameValue(field, a, b) {
  if (field.endsWith('date') || field === 'date_of_birth') {
    return isoDate(a) === isoDate(b)
  }
  // The docket writes 2913-02A1 where a judgment writes 2913.02(A)(1).
  // Punctuation is not a disagreement, and neither is a shorter citation.
  const left = comparable(a)
  const right = comparable(b)
  if (field === 'raw_statute_code') {
    const short = left.length < right.length ? left : right
    return (left.startsWith(right) || right.startsWith(left)) && short.length >= 6
  }
  if (field === 'judge') {
    // The docket and the entry order a judge's names differently.
    const words = (v) => new Set(String(v).toUpperCase().match(/[A-Z]{2,}/g) || [])
    const one = words(a)
    const two = words(b)
    const [small, big] = one.size <= two.size ? [one, two] : [two, one]
    return small.size > 0 && [...small].every((w) => big.has(w))
  }
  return left === right
}

/**
 * Where a finding belongs on this form, or null when that is not certain.
 *
 * Guessing would put one charge's sentence on another, so a count number has
 * to match exactly.
 */
function locate(finding, form) {
  if (finding.scope === 'client') {
    return {
      key: clientKey(finding.field),
      current: form.client[finding.field],
      label: FIELD_LABELS[finding.field],
    }
  }
  if (finding.scope === 'case') {
    return {
      key: caseKey(finding.field),
      current: form.caseFields[finding.field],
      label: FIELD_LABELS[finding.field],
    }
  }
  // A source that names no count is only safe when there is one charge.
  const matches =
    finding.count_number == null
      ? form.charges
      : form.charges.filter((c) => c.count_number === finding.count_number)
  if (matches.length !== 1) return null
  const [charge] = matches
  return {
    key: chargeKey(charge.id, finding.field),
    current: charge[finding.field],
    label: `Count ${charge.count_number ?? 1}: ${FIELD_LABELS[finding.field]}`,
  }
}

/** Whether a source says what the field holds now. */
export function agrees(fill, offer) {
  return !isBlank(fill.value) && sameValue(fill.field, fill.value, offer.value)
}

/**
 * Place one document's findings.
 *
 * Returns the fills to remember and the values to write into the form. A fill
 * holds the field's current value and every source found for it. The caller passes documents in the order they should win; a later document that
 * disagrees is kept alongside, so the disagreement is visible.
 */
export function placeFindings(findings, form, fills) {
  const nextFills = { ...fills }
  const values = {}

  for (const finding of findings) {
    const place = locate(finding, form)
    if (!place || !place.label) continue
    const { key, label } = place
    const offer = { value: finding.value, source: finding }
    const existing = nextFills[key]

    if (existing) {
      // Another place saying the same thing is worth stepping to. A summary
      // worded differently is not a disagreement worth raising.
      if (!finding.only_if_blank || agrees(existing, offer)) {
        nextFills[key] = { ...existing, offers: [...existing.offers, offer] }
      }
      continue
    }

    if (isBlank(place.current)) {
      nextFills[key] = {
        label,
        field: finding.field,
        status: UNCHECKED,
        value: finding.value,
        offers: [offer],
      }
      values[key] = finding.value
    } else if (!finding.only_if_blank && !sameValue(finding.field, place.current, finding.value)) {
      nextFills[key] = {
        label,
        field: finding.field,
        status: DIFFERS,
        value: place.current,
        offers: [offer],
      }
    }
  }

  return { fills: nextFills, values }
}

export function uncheckedFills(fills) {
  return Object.entries(fills)
    .filter(([, fill]) => fill.status === UNCHECKED)
    .map(([key, fill]) => ({ key, ...fill }))
}
