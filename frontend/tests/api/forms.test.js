// These existing workflow tests isolate API response mapping; auth boundaries
// are exercised with the real transport in tests/authentication.test.jsx.
vi.mock('../../src/api/auth.js', async (importOriginal) => ({
  ...await importOriginal(),
  authorizedFetch: vi.fn((_service, ...args) => fetch(...args)),
}))

import { authorizedFetch } from '../../src/api/auth.js'
import { generatePdf } from '../../src/api/forms.js'
import { fullClient } from '../fixtures.js'

describe('generatePdf', () => {
  it.each(['COMMON_PLEAS', 'MUNICIPAL'])('submits the reviewed %s values without editing whitespace', async (courtForm) => {
    const pdf = new Blob(['%PDF-1.7'], { type: 'application/pdf' })
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'Content-Type': 'application/pdf' }),
      blob: () => Promise.resolve(pdf),
    })
    const client = fullClient({
      ssn: ' 900-00-1234 ',
      phoneNumber: ' (513) 555-0142 ',
      email: ' james.t@example.com ',
      aliases: [' Jimmy T. ', '', '  '],
      residentialHistory: [' Cincinnati, OH ', '', ' Dayton, OH ', '  '],
    })
    client.address.zipCode = ' 45202 '
    client.employment.currentEmployer = ' Example Co. '

    expect(await generatePdf(courtForm, client, { caseNumber: ' B-1900000 ' })).toBe(pdf)

    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      courtForm,
      client: fullClient(),
      form: { caseNumber: 'B-1900000' },
    })
    expect(client.residentialHistory).toHaveLength(4)
    expect(client.ssn).toBe(' 900-00-1234 ')
  })

  it('sends the structured moving address through the authenticated Submission transport', async () => {
    const pdf = new Blob(['%PDF-1.7'], { type: 'application/pdf' })
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'Content-Type': 'application/pdf' }),
      blob: () => Promise.resolve(pdf),
    })
    const client = fullClient()
    client.address.movingBeforeHearing = true
    client.address.futureAddress = {
      street: '9 Oak Ave',
      city: 'Cincinnati',
      state: 'OH',
      zipCode: '45202',
    }

    authorizedFetch.mockClear()
    await generatePdf('COMMON_PLEAS', client, {})

    expect(authorizedFetch).toHaveBeenCalledExactlyOnceWith('submission', '/api/forms', expect.objectContaining({ method: 'POST' }))
    const request = JSON.parse(fetch.mock.calls[0][1].body)
    expect(request.client.address.futureAddressNote).toBe('9 Oak Ave, Cincinnati, OH 45202')
    expect(request.client.address).not.toHaveProperty('futureAddress')
  })

  it.each([
    ['{"detail":"Phone number is required."}', 'Phone number is required.'],
    ['{"message":"Invalid court."}', 'Invalid court.'],
    ['Service unavailable', 'Service unavailable'],
    ['', 'Could not generate the PDF. Please try again.'],
    ['<!doctype html><html><body>502 Bad Gateway</body></html>', 'Could not generate the PDF. Please try again.'],
    ['<h1>Service unavailable</h1>', 'Could not generate the PDF. Please try again.'],
    ['{"detail":{"internal":"server error"}}', 'Could not generate the PDF. Please try again.'],
  ])('reports an unsuccessful response %j', async (body, message) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      text: () => Promise.resolve(body),
    })

    await expect(generatePdf('MUNICIPAL', fullClient(), {})).rejects.toThrow(message)
  })

  it('gives an actionable message when the service cannot be reached', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))

    await expect(generatePdf('MUNICIPAL', fullClient(), {})).rejects.toThrow(
      'Could not reach the PDF service. Check your connection and try again.',
    )
  })

  it.each(['text/html', 'application/json', null])('rejects a successful response with content type %s', async (contentType) => {
    const blob = vi.fn()
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers(contentType ? { 'Content-Type': contentType } : {}),
      blob,
    })

    await expect(generatePdf('MUNICIPAL', fullClient(), {})).rejects.toThrow(
      'The server did not return a PDF. Please try again.',
    )
    expect(blob).not.toHaveBeenCalled()
  })

  it('accepts a PDF content type with parameters', async () => {
    const pdf = new Blob(['%PDF-1.7'], { type: 'application/pdf' })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'Content-Type': 'application/pdf; charset=binary' }),
      blob: () => Promise.resolve(pdf),
    })

    expect(await generatePdf('COMMON_PLEAS', fullClient(), {})).toBe(pdf)
  })

  it('rejects an empty PDF response', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'Content-Type': 'application/pdf' }),
      blob: () => Promise.resolve(new Blob([], { type: 'application/pdf' })),
    })

    await expect(generatePdf('MUNICIPAL', fullClient(), {})).rejects.toThrow(
      'The server returned an empty PDF. Please try again.',
    )
  })

  it('reports a download interrupted while reading the response body', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'Content-Type': 'application/pdf' }),
      blob: () => Promise.reject(new TypeError('Failed to fetch')),
    })

    await expect(generatePdf('MUNICIPAL', fullClient(), {})).rejects.toThrow(
      'The PDF download was interrupted. Please try again.',
    )
  })
})
