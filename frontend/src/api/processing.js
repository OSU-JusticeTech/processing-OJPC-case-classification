import { authorizedFetch } from './auth.js'
import { PROCESSING_API_URL as API_URL } from './baseUrls.js'

/**
 * Pull a readable message out of a failed response.
 *
 * Exported because the law-rules endpoints answer with the same FastAPI error
 * shapes, and a second copy of this would drift the moment one of them started
 * returning a different field.
 */
export async function readError(response) {
  const error = await response.json().catch(() => null)
  if (typeof error?.detail === 'string') return error.detail
  if (Array.isArray(error?.detail)) {
    return error.detail.map((d) => d.msg || JSON.stringify(d)).join('; ')
  }
  return error?.message || `Request failed (${response.status}).`
}

export async function searchAndStoreCase(caseNumber, { forceRefresh = false } = {}) {
  const response = await authorizedFetch('processing', `${API_URL}/api/processing/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ case_number: caseNumber, force_refresh: forceRefresh }),
  })

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  return response.json()
}

export async function lookupStoredCase(caseNumber) {
  const params = new URLSearchParams({ case_number: caseNumber })
  const response = await authorizedFetch('processing', `${API_URL}/api/processing/cases/lookup?${params}`)

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  return response.json()
}

export async function listStoredCases() {
  const response = await authorizedFetch('processing', `${API_URL}/api/processing/cases`)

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
/**
 * Candidates matching a name. Never an identification.
 *
 * The Clerk prints a name and sometimes a date of birth, and neither
 * identifies anybody: one sample search returned 709 rows, 91 with no date
 * of birth and 40 name spellings covering several dates of birth each. The
 * paralegal picks; nothing is written until they do.
 */
export async function searchByName(query) {
  const response = await authorizedFetch('processing', `${API_URL}/api/processing/search/name`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(query),
  })

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  return response.json()
}

/**
 * Pull the cases a reviewer confirmed, all onto one person.
 *
 * The API fetches a few per call. Send `deferred` back, with the client_id it
 * returned, to carry on.
 */
export async function attachCasesFromName(
  fullName,
  dateOfBirth,
  caseNumbers,
  clientId = null,
) {
  const response = await authorizedFetch('processing', `${API_URL}/api/processing/clients/from-name`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      full_name: fullName,
      date_of_birth: dateOfBirth || null,
      case_numbers: caseNumbers,
      client_id: clientId,
    }),
  })

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  return response.json()
}

/** Move one case onto its own record, because it is not this person's. */
export async function separateCase(caseId) {
  const response = await authorizedFetch('processing',
    `${API_URL}/api/processing/cases/${caseId}/separate`,
    { method: 'POST' },
  )

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  return response.json()
}

/** Everyone with at least one stored case. */
export async function listPeople() {
  const response = await authorizedFetch('processing', `${API_URL}/api/processing/clients`)

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  return response.json()
}

/**
 * Put one person's cases onto another, because they are the same person.
 *
 * Explicit on purpose: matching people up by name automatically is how two
 * different John Smiths come to share a felony tally.
 */
export async function mergePeople(sourceClientId, targetClientId) {
  const response = await authorizedFetch('processing', `${API_URL}/api/processing/clients/merge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source_client_id: sourceClientId,
      target_client_id: targetClientId,
    }),
  })

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  return response.json()
}

export async function fetchEligibility(caseNumber, asOfDate, clientId) {
  const params = new URLSearchParams()
  if (caseNumber) params.set('case_number', caseNumber)
  // A whole record rather than one case. The felony tally in
  // R.C. 2953.32(A)(1)(i) is counted across every case a person has, so this
  // is the assessment that matches how the statute reads.
  if (clientId) params.set('client_id', String(clientId))
  if (asOfDate) params.set('as_of_date', asOfDate)
  const query = params.toString()
  const response = await authorizedFetch('processing',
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
  const response = await authorizedFetch('processing', `${API_URL}/api/processing/facts`, {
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

/**
 * Save a lawyer manual eligibility outcome for one charge + remedy.
 * The server records it against the signed-in account.
 * Returns the refreshed eligibility payload (engine result preserved).
 */
export async function saveEligibilityOverride({
  chargeId,
  remedy,
  scenario = 'default',
  overriddenOutcome,
  reason,
}) {
  const response = await authorizedFetch('processing',
    `${API_URL}/api/processing/eligibility/overrides`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        charge_id: chargeId,
        remedy,
        scenario,
        overridden_outcome: overriddenOutcome,
        reason,
      }),
    },
  )

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  return response.json()
}

/**
 * Clear an active override and return to the automatic engine outcome.
 */
export async function clearEligibilityOverride({
  chargeId,
  remedy,
  scenario = 'default',
  reason = null,
}) {
  const response = await authorizedFetch('processing',
    `${API_URL}/api/processing/eligibility/overrides/clear`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        charge_id: chargeId,
        remedy,
        scenario,
        reason,
      }),
    },
  )

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  return response.json()
}

/**
 * Re-read every stored page with today's parser and report the drift.
 *
 * The check has to run where the data is: a database of collected cases
 * never leaves the machine the app runs on, so CI cannot do this.
 */
export async function checkStoredIntegrity() {
  const response = await authorizedFetch('processing', `${API_URL}/api/processing/cases/integrity`)

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  return response.json()
}

export async function listCourtDocuments(caseNumber) {
  const params = new URLSearchParams({ case_number: caseNumber })
  const response = await authorizedFetch('processing',
    `${API_URL}/api/processing/cases/documents?${params}`,
  )

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  return response.json()
}

export async function fetchCourtDocumentBlob(docId) {
  const response = await authorizedFetch('processing',
    `${API_URL}/api/processing/cases/documents/${encodeURIComponent(docId)}`,
  )

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  const blob = await response.blob()
  return {
    blob,
    contentType: response.headers.get('content-type') || blob.type,
    cache: response.headers.get('x-document-cache') || 'UNKNOWN',
  }
}

export async function saveValidation(payload) {
  const response = await authorizedFetch('processing', `${API_URL}/api/processing/cases/validate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  return response.json()
}

export async function downloadCaseWorkbook({ caseId, signedBy }) {
  const response = await authorizedFetch('processing', `${API_URL}/api/processing/cases/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ case_id: caseId, signed_by: signedBy }),
  })

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  const blob = await response.blob()
  const disposition = response.headers.get('content-disposition') || ''
  const match = /filename="?([^"]+)"?/i.exec(disposition)
  return {
    blob,
    filename: match?.[1] || `CHS_case_${caseId}.xlsx`,
  }
}

/** What one court document says, and where on the page it says it. */
export async function readCourtDocument(docId) {
  const response = await authorizedFetch('processing',
    `${API_URL}/api/processing/cases/documents/${encodeURIComponent(docId)}/facts`,
  )

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  return response.json()
}

/** One page of a court document as an image, to draw a highlight over. */
export async function fetchCourtDocumentPage(docId, page) {
  const response = await authorizedFetch('processing',
    `${API_URL}/api/processing/cases/documents/${encodeURIComponent(docId)}/pages/${page}`,
  )

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  return response.blob()
}
