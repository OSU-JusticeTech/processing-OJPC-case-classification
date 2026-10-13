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
