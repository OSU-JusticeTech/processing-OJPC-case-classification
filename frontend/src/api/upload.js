import { authorizedFetch } from './auth.js'
import { mockUploadResponse } from './mocks/uploadMock.js'

import { SUBMISSION_API_URL as API_URL } from './baseUrls.js'

// The spreadsheet's court column is free text, e.g. "HamCo CP", "HamCo Muni",
// "Hamilton County Municipal Court"
function courtForm(court) {
  if (!court) return null
  if (/common pleas|\bcp\b/i.test(court)) return 'COMMON_PLEAS'
  if (/muni/i.test(court)) return 'MUNICIPAL'
  return null
}

// The Processing export writes both remedies in one eligibility cell, as
// "Seal: <verdict> [citations] | Expunge: <verdict> [citations]". These are the
// verdicts that leave a remedy open; ChsSpreadsheetParser reads them the same way.
const OPEN_VERDICT = /^(likely eligible|no statutory bar|yes|eligible)/i

// The remedies named in a combined cell, or an empty list for a hand-filled one
function remedyVerdicts(eligibility) {
  return eligibility
    .split('|')
    .map((part) => part.trim().match(/^(seal|expunge)\s*:\s*(.*)$/is))
    .filter(Boolean)
    .map(([, remedy, verdict]) => ({ action: remedy.toUpperCase(), open: OPEN_VERDICT.test(verdict) }))
}

// Hand-filled cells are free text, e.g. "Yes, expunge", "Seal", "No, TRD".
// Null leaves the choice to staff on the application form.
function filingAction(eligibility, eligible) {
  if (!eligibility || eligible === false) return null
  const remedies = remedyVerdicts(eligibility)
  if (remedies.length > 0) {
    const open = remedies.filter((remedy) => remedy.open).map((remedy) => remedy.action)
    return open.includes('EXPUNGE') ? 'EXPUNGE' : (open[0] ?? null)
  }
  if (/expunge/i.test(eligibility)) return 'EXPUNGE'
  if (/seal/i.test(eligibility)) return 'SEAL'
  return null
}

async function postSpreadsheet(file) {
  const body = new FormData()
  body.append('file', file)

  const response = await authorizedFetch('submission', `${API_URL}/api/upload`, {
    method: 'POST',
    body,
  })

  if (!response.ok) {
    const error = await response.json().catch(() => null)
    throw new Error(error?.detail || error?.message || 'Upload failed. Please try again.')
  }

  return response.json()
}

export async function uploadSpreadsheet(file) {
  // frontend testing run with mock data
  const result = import.meta.env.MODE === 'mock' ? mockUploadResponse : await postSpreadsheet(file)
  return {
    ...result,
    cases: result.cases.map((item) => ({
      ...item,
      category: item.resultType === 'CONVICTION' ? 'CONVICTION' : 'NON_CONVICTION',
      charge: item.charges.join('; '),
      degree: item.degrees.join('; '),
      resultDate: item.convictionDate || item.decisionDate,
      courtForm: courtForm(item.court),
      action: filingAction(item.eligibility, item.eligible),
    })),
  }
}
