const API_URL = import.meta.env.VITE_API_URL ?? ''

async function readError(response) {
  const error = await response.json().catch(() => null)
  return error?.detail || error?.message || `Request failed (${response.status}).`
}

export async function searchAndStoreCase(caseNumber) {
  const response = await fetch(`${API_URL}/api/processing/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ case_number: caseNumber }),
  })

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  return response.json()
}

export async function lookupStoredCase(caseNumber) {
  const params = new URLSearchParams({ case_number: caseNumber })
  const response = await fetch(`${API_URL}/api/processing/cases/lookup?${params}`)

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  return response.json()
}

export async function listStoredCases() {
  const response = await fetch(`${API_URL}/api/processing/cases`)

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  return response.json()
}

/**
 * Sealing / expungement eligibility for stored convictions.
 *
 * Pass a case number to scope the display to one case. The felony count in
 * R.C. 2953.32(A)(1)(i) is a record-level question, so the engine always
 * counts across the whole client record regardless.
 */
export async function fetchEligibility(caseNumber, asOfDate) {
  const params = new URLSearchParams()
  if (caseNumber) params.set('case_number', caseNumber)
  if (asOfDate) params.set('as_of_date', asOfDate)
  const query = params.toString()
  const response = await fetch(
    `${API_URL}/api/processing/eligibility${query ? `?${query}` : ''}`,
  )

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  return response.json()
}

/**
 * Record one reviewer-supplied fact and get the re-evaluated record back.
 *
 * Facts are append-only, so this never overwrites an earlier answer; the
 * latest row wins and the previous one stays as provenance.
 */
export async function recordFact({
  factName,
  value,
  chargeId = null,
  status = 'staff_confirmed',
  sourceNote = null,
  recordedBy = 'ui',
}) {
  const response = await fetch(`${API_URL}/api/processing/facts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fact_name: factName,
      value,
      charge_id: chargeId,
      status,
      source_note: sourceNote,
      recorded_by: recordedBy,
    }),
  })

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  return response.json()
}
