// Request shape only; sign-in is exercised in tests/authentication.test.jsx.
vi.mock('../../src/api/auth.js', async (importOriginal) => ({
  ...await importOriginal(),
  authorizedFetch: vi.fn((_service, ...args) => fetch(...args)),
}))

import { authorizedFetch } from '../../src/api/auth.js'
import {
  clearEligibilityOverride,
  saveEligibilityOverride,
  fetchCourtDocumentPage,
  readCourtDocument,
} from '../../src/api/processing.js'

// These two call the real module rather than a mock on purpose. The override
// panel mocks them, so a mistake inside them (a reference to a transport the
// repo no longer has, say) passes every other suite and the production build
// and only shows up when a reviewer clicks Save.
describe('eligibility override transport', () => {
  function okJson(body) {
    return vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(body),
    })
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('posts the override and leaves the reviewer to the server', async () => {
    const fetch = okJson({ charges: [] })

    authorizedFetch.mockClear()
    const payload = await saveEligibilityOverride({
      chargeId: 11,
      remedy: 'seal',
      scenario: 'default',
      overriddenOutcome: 'likely_ineligible',
      reason: 'Attorney read the judgment entry.',
    })

    expect(payload).toEqual({ charges: [] })
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('/api/processing/eligibility/overrides')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({
      charge_id: 11,
      remedy: 'seal',
      scenario: 'default',
      overridden_outcome: 'likely_ineligible',
      reason: 'Attorney read the judgment entry.',
    })
  })

  it('posts the clear and leaves the reviewer to the server', async () => {
    const fetch = okJson({ charges: [] })

    await clearEligibilityOverride({
      chargeId: 11,
      remedy: 'expunge',
    })

    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('/api/processing/eligibility/overrides/clear')
    expect(JSON.parse(init.body)).toEqual({
      charge_id: 11,
      remedy: 'expunge',
      scenario: 'default',
      reason: null,
    })
  })

  it('surfaces the API message when an override is refused', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      json: () => Promise.resolve({ detail: 'overridden_by is required.' }),
    })

    await expect(
      saveEligibilityOverride({
        chargeId: 11,
        remedy: 'seal',
        overriddenOutcome: 'likely_ineligible',
        reason: 'No author supplied.',
      }),
    ).rejects.toThrow('overridden_by is required.')
  })
})

describe('autofill requests', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('sends the access token when reading a document or a page of it', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ findings: [] }),
      blob: async () => new Blob(['png']),
    })
    authorizedFetch.mockClear()

    await readCourtDocument('7')
    await fetchCourtDocumentPage('7', 2)

    expect(authorizedFetch.mock.calls).toEqual([
      ['processing', '/api/processing/cases/documents/7/facts'],
      ['processing', '/api/processing/cases/documents/7/pages/2'],
    ])
  })
})
