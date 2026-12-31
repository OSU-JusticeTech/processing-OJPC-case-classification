// Request shape only; sign-in is exercised in tests/authentication.test.jsx.
vi.mock('../../src/api/auth.js', async (importOriginal) => ({
  ...await importOriginal(),
  authorizedFetch: vi.fn((_service, ...args) => fetch(...args)),
}))

import { authorizedFetch } from '../../src/api/auth.js'
import {
  clearEligibilityOverride,
  saveEligibilityOverride,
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

  it('posts the override with the reviewer it is attributed to', async () => {
    const fetch = okJson({ charges: [] })

    authorizedFetch.mockClear()
    const payload = await saveEligibilityOverride({
      chargeId: 11,
      remedy: 'seal',
      scenario: 'default',
      overriddenOutcome: 'likely_ineligible',
      reason: 'Attorney read the judgment entry.',
      overriddenBy: 'counsel@ohiojpc.org',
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
      overridden_by: 'counsel@ohiojpc.org',
    })
  })

  it('posts the clear with the reviewer it is attributed to', async () => {
    const fetch = okJson({ charges: [] })

    await clearEligibilityOverride({
      chargeId: 11,
      remedy: 'expunge',
      overriddenBy: 'counsel@ohiojpc.org',
    })

    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('/api/processing/eligibility/overrides/clear')
    expect(JSON.parse(init.body)).toEqual({
      charge_id: 11,
      remedy: 'expunge',
      scenario: 'default',
      reason: null,
      overridden_by: 'counsel@ohiojpc.org',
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
        overriddenBy: '',
      }),
    ).rejects.toThrow('overridden_by is required.')
  })
})
