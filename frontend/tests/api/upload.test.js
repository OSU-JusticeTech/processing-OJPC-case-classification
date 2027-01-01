// These existing workflow tests isolate API response mapping; auth boundaries
// are exercised with the real transport in tests/authentication.test.jsx.
vi.mock('../../src/api/auth.js', async (importOriginal) => ({
  ...await importOriginal(),
  authorizedFetch: (_service, ...args) => fetch(...args),
}))

import { uploadSpreadsheet } from '../../src/api/upload.js'
import { backendCase, backendResponse, mockFetchJson, xlsxFile } from '../fixtures.js'

async function uploadOneCase(overrides) {
  mockFetchJson(backendResponse({ cases: [backendCase(overrides)] }))
  const result = await uploadSpreadsheet(xlsxFile())
  return result.cases[0]
}

describe('uploadSpreadsheet', () => {
  it('posts the file as multipart form data to /api/upload', async () => {
    const fetchSpy = mockFetchJson(backendResponse())
    const file = xlsxFile()

    await uploadSpreadsheet(file)

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, options] = fetchSpy.mock.calls[0]
    expect(url).toBe('/api/upload')
    expect(options.method).toBe('POST')
    expect(options.body).toBeInstanceOf(FormData)
    expect(options.body.get('file')).toBe(file)
  })

  it('keeps client and warnings from the response', async () => {
    const response = backendResponse({ warnings: ['Judge name is blank.'] })
    mockFetchJson(response)

    const result = await uploadSpreadsheet(xlsxFile())

    expect(result.client).toEqual(response.client)
    expect(result.warnings).toEqual(['Judge name is blank.'])
  })

  describe('court form', () => {
    it.each([
      ['HamCo CP', 'COMMON_PLEAS'],
      ['Hamilton County Common Pleas', 'COMMON_PLEAS'],
      ['HamCo Muni', 'MUNICIPAL'],
      ['Hamilton County Municipal Court', 'MUNICIPAL'],
      ['Butler County', null],
      ['', null],
      [null, null],
    ])('maps court %j to %j', async (court, expected) => {
      expect((await uploadOneCase({ court })).courtForm).toBe(expected)
    })
  })

  describe('seal/expunge action', () => {
    it.each([
      ['Yes, expunge', true, 'EXPUNGE'],
      ['Seal', true, 'SEAL'],
      ['yes, SEAL', true, 'SEAL'],
      ['No, TRD', false, null],
      ['Seal', false, null],
      ['Yes', true, null],
      [null, true, null],
    ])('maps eligibility %j (eligible=%j) to %j', async (eligibility, eligible, expected) => {
      expect((await uploadOneCase({ eligibility, eligible })).action).toBe(expected)
    })

    // The Processing export names both remedies in every cell, open or not
    it.each([
      ['Seal: No statutory bar [R.C. 2953.32] | Expunge: Statutory bar [R.C. 2953.34]', true, 'SEAL'],
      ['Seal: No statutory bar | Expunge: Not yet eligible (earliest 2027-06-01)', true, 'SEAL'],
      ['Seal: No statutory bar | Expunge: Review required', true, 'SEAL'],
      ['Seal: Likely eligible [R.C. 2953.33(B)(4)] | Expunge: Statutory bar', true, 'SEAL'],
      ['Seal: Likely eligible | Expunge: Likely eligible', true, 'EXPUNGE'],
      ['Seal: Statutory bar | Expunge: No statutory bar', true, 'EXPUNGE'],
      ['Seal: No statutory bar | Expunge: No statutory bar', true, 'EXPUNGE'],
      ['Seal: Review required | Expunge: Statutory bar', null, null],
      ['Seal: Statutory bar | Expunge: Statutory bar', false, null],
    ])('maps exported verdicts %j (eligible=%j) to %j', async (eligibility, eligible, expected) => {
      expect((await uploadOneCase({ eligibility, eligible })).action).toBe(expected)
    })
  })

  it('joins multiple charges and degrees', async () => {
    const mapped = await uploadOneCase({
      charges: ['Theft', 'Trespass'],
      degrees: ['M1', 'M4'],
    })
    expect(mapped.charge).toBe('Theft; Trespass')
    expect(mapped.degree).toBe('M1; M4')
  })

  it('uses conviction date as the result date, falling back to decision date', async () => {
    expect((await uploadOneCase({ convictionDate: '2020-03-14', decisionDate: '2021-01-01' })).resultDate)
      .toBe('2020-03-14')
    expect((await uploadOneCase({ convictionDate: null, decisionDate: '2021-01-01' })).resultDate)
      .toBe('2021-01-01')
  })

  it.each([
    ['CONVICTION', 'CONVICTION'],
    ['NOT_GUILTY_DISMISSAL', 'NON_CONVICTION'],
    ['BAIL_FORFEITURE', 'NON_CONVICTION'],
  ])('puts result type %s in the %s table', async (resultType, category) => {
    expect((await uploadOneCase({ resultType })).category).toBe(category)
  })

  describe('when the upload fails', () => {
    it('throws the server detail message', async () => {
      mockFetchJson({ detail: 'Upload a CHS Excel workbook with an .xlsx extension.' }, { ok: false, status: 400 })
      await expect(uploadSpreadsheet(xlsxFile())).rejects.toThrow(
        'Upload a CHS Excel workbook with an .xlsx extension.',
      )
    })

    it('falls back to the message field', async () => {
      mockFetchJson({ message: 'Server error' }, { ok: false, status: 500 })
      await expect(uploadSpreadsheet(xlsxFile())).rejects.toThrow('Server error')
    })

    it('uses a default message when the body is not JSON', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: false,
        status: 502,
        json: () => Promise.reject(new SyntaxError('Unexpected token')),
      })
      await expect(uploadSpreadsheet(xlsxFile())).rejects.toThrow('Upload failed. Please try again.')
    })
  })
})
