import { authorizedFetch } from './auth.js'
import { cleanLines, formatFutureAddress } from '../pages/client-info/clientInfo.js'

import { SUBMISSION_API_URL as API_URL } from './baseUrls.js'

function trimFields(fields) {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [
    key, typeof value === 'string' ? value.trim() : value,
  ]))
}

export async function generatePdf(courtForm, client, form) {
  // Match the values validated and displayed on Client Info / Review & Edit.
  // Textareas retain empty lines while editing; those are not questionnaire answers.
  const { futureAddress, ...address } = client.address
  const reviewedClient = {
    ...trimFields(client),
    address: {
      ...trimFields(address),
      futureAddressNote: formatFutureAddress({ ...address, futureAddress }),
    },
    employment: trimFields(client.employment),
    aliases: cleanLines(client.aliases),
    residentialHistory: cleanLines(client.residentialHistory),
  }
  let response
  try {
    response = await authorizedFetch('submission', `${API_URL}/api/forms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ courtForm, client: reviewedClient, form: trimFields(form) }),
    })
  } catch {
    throw new Error('Could not reach the PDF service. Check your connection and try again.')
  }

  if (!response.ok) {
    const body = await response.text().catch(() => '')
    const fallback = 'Could not generate the PDF. Please try again.'
    let message = fallback
    try {
      const error = JSON.parse(body)
      const detail = error?.detail || error?.message || error?.title
      if (typeof detail === 'string' && detail.trim()) message = detail
    } catch {
      // A proxy may return an HTML error page instead of an API error.
      if (body.trim() && !/<[!/a-z][^>]*>/i.test(body)) message = body.trim()
    }
    throw new Error(message)
  }

  const contentType = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()
  if (contentType !== 'application/pdf') {
    throw new Error('The server did not return a PDF. Please try again.')
  }

  let pdf
  try {
    pdf = await response.blob()
  } catch {
    throw new Error('The PDF download was interrupted. Please try again.')
  }
  if (pdf.size === 0) {
    throw new Error('The server returned an empty PDF. Please try again.')
  }
  return pdf
}
