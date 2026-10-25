const API_URL = import.meta.env.VITE_API_URL ?? ''

async function readError(response) {
  const error = await response.json().catch(() => null)
  if (typeof error?.detail === 'string') return error.detail
  if (Array.isArray(error?.detail)) {
    return error.detail.map((d) => d.msg || JSON.stringify(d)).join('; ')
  }
  return error?.message || `Request failed (${response.status}).`
}

export async function searchAndStoreCase(caseNumber, { forceRefresh = false } = {}) {
  const response = await fetch(`${API_URL}/api/processing/search`, {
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

export async function listCourtDocuments(caseNumber) {
  const params = new URLSearchParams({ case_number: caseNumber })
  const response = await fetch(
    `${API_URL}/api/processing/cases/documents?${params}`,
  )

  if (!response.ok) {
    throw new Error(await readError(response))
  }

  return response.json()
}

export async function fetchCourtDocumentBlob(docId) {
  const response = await fetch(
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
  const response = await fetch(`${API_URL}/api/processing/cases/validate`, {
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
  const response = await fetch(`${API_URL}/api/processing/cases/export`, {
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
