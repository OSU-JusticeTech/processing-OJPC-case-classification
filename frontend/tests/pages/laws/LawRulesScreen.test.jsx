// These existing workflow tests isolate API response mapping; auth boundaries
// are exercised with the real transport in tests/authentication.test.jsx.
vi.mock('../../../src/api/auth.js', async (importOriginal) => ({
  ...await importOriginal(),
  authorizedFetch: (_service, ...args) => fetch(...args),
}))

import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../../../src/pages/auth/AuthContext.jsx'
import LawRulesScreen from '../../../src/pages/laws/LawRulesScreen.jsx'
import { devFixture, signedInClient } from '../../devAuthFixtures.js'

const VOCAB = {
  degrees: ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'MM', 'unclassified', 'varies'],
  flags: ['offense_of_violence', 'sexually_oriented', 'theft_in_office'],
  remedies: ['seal', 'expunge'],
  levels: ['MM', 'M', 'F4_F5', 'F3'],
  measured_from: ['discharge', 'registry_end'],
}

const SEEDED_META = {
  id: 1,
  version: '2025-10',
  status: 'in_review',
  effective_from: '2025-09-30',
  effective_to: null,
  source_citation: 'R.C. 2953.32 (eff. 2025-09-30)',
  approved_by: null,
  approved_at: null,
  notes: 'Built against the current statutory text.',
  evaluations: 3,
  editable: false,
}

const DRAFT_META = {
  ...SEEDED_META,
  id: 2,
  version: '2026-01',
  status: 'draft',
  effective_from: '2026-01-01',
  evaluations: 0,
  editable: true,
}

function offenses() {
  return [
    {
      id: 10,
      section: '2903.13',
      subsection: '',
      name: 'Assault',
      degree: 'varies',
      degree_citation: 'R.C. 2903.13(C)',
      degree_note: "Turns on the victim's occupation.",
      degree_overridden: false,
      flags: {
        offense_of_violence: { needs_fact_check: 0, note: null },
      },
    },
    {
      id: 11,
      section: '2913.02',
      subsection: '',
      name: 'Theft',
      degree: 'varies',
      degree_citation: 'R.C. 2913.02(B)',
      degree_note: 'Turns on the value of the property.',
      degree_overridden: false,
      flags: {},
    },
  ]
}

const PERIODS = [
  {
    remedy: 'seal',
    level: 'M',
    months: 12,
    measured_from: 'discharge',
    citation: 'R.C. 2953.32(B)(1)(a)',
  },
  {
    remedy: 'expunge',
    level: 'F3',
    months: 156,
    measured_from: 'discharge',
    citation: 'R.C. 2953.32(B)(1)(b)',
  },
]

function detailFor(meta, { offenseRows = offenses(), periods = PERIODS } = {}) {
  return { ruleset: meta, offenses: offenseRows, waiting_periods: periods }
}

/**
 * A fetch stub routed by URL and method, like the real API.
 *
 * `onWrite` records every write so a test can assert the exact body sent. The
 * field names matter: they are the ones the FastAPI models expect, and a
 * rename on either side is a silent 422 otherwise.
 */
function mockApi({
  rulesets = [DRAFT_META, SEEDED_META],
  detail = detailFor(DRAFT_META),
  writes = [],
  requests = [],
  failWriteWith = null,
} = {}) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options = {}) => {
    const href = String(url)
    const method = options.method || 'GET'

    if (method !== 'GET') {
      writes.push({
        href,
        method,
        body: options.body ? JSON.parse(options.body) : null,
      })
      if (failWriteWith) {
        return {
          ok: false,
          status: failWriteWith.status,
          json: async () => ({ detail: failWriteWith.detail }),
        }
      }
      return { ok: true, status: 200, json: async () => href.includes('/rule-requests') ? { requests } : detail }
    }

    if (href.endsWith('/rule-requests')) {
      return { ok: true, status: 200, json: async () => ({ requests }) }
    }
    if (/\/rulesets\/[^/]+$/.test(href)) {
      return { ok: true, status: 200, json: async () => detail }
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ ...VOCAB, rulesets }),
    }
  })
  return writes
}

function renderScreen(client = signedInClient('rule_editor')) {
  return render(
    <AuthProvider client={client}>
      <MemoryRouter initialEntries={['/laws']}>
        <LawRulesScreen />
      </MemoryRouter>
    </AuthProvider>,
  )
}

describe('LawRulesScreen', () => {
  it('gives synthetic staff read-only controls even for an editable draft', async () => {
    mockApi()
    const { client } = devFixture()
    await client.loginDev('ojpc-staff')
    renderScreen(client)
    await screen.findByText('Assault')
    expect(screen.getByText(/can read these rules and request a change/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Start a draft/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Discard draft' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/months, sealing, misdemeanour/i)).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'View' })).toHaveLength(2)
    await act(() => client.logout())
  })

  it('keeps draft editing available for the synthetic OSU developer', async () => {
    mockApi()
    const { client } = devFixture()
    await client.loginDev('osu-developer')
    renderScreen(client)
    await screen.findByText('Assault')
    expect(screen.getByRole('button', { name: /Start a draft/ })).toBeEnabled()
    expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(2)
    await act(() => client.logout())
  })

  it('lists the statutes with their degree and exclusions', async () => {
    mockApi()
    renderScreen()

    await waitFor(() => {
      expect(screen.getByText('R.C. 2903.13')).toBeInTheDocument()
    })
    expect(screen.getByText('Assault')).toBeInTheDocument()
    expect(screen.getByText('R.C. 2913.02')).toBeInTheDocument()
    expect(screen.getAllByText(/varies by case facts/i).length).toBe(2)
    expect(screen.getByText('Offence of violence')).toBeInTheDocument()
    expect(screen.getByText(/showing 2 of 2 statutes/i)).toBeInTheDocument()
  })

  it('links to the flowchart of the selected ruleset', async () => {
    mockApi()
    renderScreen()
    expect(
      await screen.findByRole('link', { name: 'View decision flowchart' }),
    ).toHaveAttribute('href', expect.stringMatching(/^\/laws\/flowchart\?version=20/))
  })

  it('shows a statute no exclusion catches as caught by none, not as blank', async () => {
    // "Checked against every exclusion and caught by none" is a real
    // classification. Rendering it as an empty cell would read as unchecked.
    mockApi()
    renderScreen()

    await waitFor(() => {
      expect(screen.getByText('Theft')).toBeInTheDocument()
    })
    const row = screen.getByText('Theft').closest('tr')
    expect(within(row).getByText('none')).toBeInTheDocument()
  })

  it('filters statutes by section, name and flag', async () => {
    mockApi()
    renderScreen()
    await waitFor(() => expect(screen.getByText('Theft')).toBeInTheDocument())

    const filter = screen.getByLabelText(/filter by section/i)
    await userEvent.type(filter, '2913.02')
    expect(screen.getByText('Theft')).toBeInTheDocument()
    expect(screen.queryByText('Assault')).not.toBeInTheDocument()

    await userEvent.clear(filter)
    await userEvent.type(filter, 'offense_of_violence')
    expect(screen.getByText('Assault')).toBeInTheDocument()
    expect(screen.queryByText('Theft')).not.toBeInTheDocument()
  })

  it('explains why the seeded ruleset cannot be edited here', async () => {
    // The screen has to say this out loud. A read-only screen with no reason
    // given reads as broken, and the reason is specific: the ruleset is
    // reloaded from its seed file on every restart.
    mockApi({
      rulesets: [SEEDED_META],
      detail: detailFor(SEEDED_META),
    })
    renderScreen()

    await waitFor(() => {
      expect(
        screen.getByText(/reloaded from its seed file on every restart/i),
      ).toBeInTheDocument()
    })
    expect(
      screen.queryByRole('button', { name: /discard draft/i }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /export seed file/i }),
    ).not.toBeInTheDocument()
  })

  it('offers View rather than Edit on a read-only ruleset', async () => {
    mockApi({ rulesets: [SEEDED_META], detail: detailFor(SEEDED_META) })
    renderScreen()

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'View' }).length).toBe(2)
    })
    expect(
      screen.queryByRole('button', { name: 'Edit' }),
    ).not.toBeInTheDocument()
  })

  it('leaves a read-only waiting period with no editable field', async () => {
    mockApi({ rulesets: [SEEDED_META], detail: detailFor(SEEDED_META) })
    renderScreen()

    await waitFor(() => {
      expect(screen.getByText(/156 months \(13 years\)/)).toBeInTheDocument()
    })
    expect(
      screen.queryByLabelText(/months, sealing, misdemeanour/i),
    ).not.toBeInTheDocument()
  })

  it('saves a waiting period on a draft with the months the API expects', async () => {
    const writes = mockApi()
    renderScreen()

    const months = await waitFor(() =>
      screen.getByLabelText(/months, sealing, misdemeanour/i),
    )
    await userEvent.clear(months)
    await userEvent.type(months, '24')
    await userEvent.click(
      screen.getByRole('button', { name: /save sealing, misdemeanour/i }),
    )

    await waitFor(() => expect(writes.length).toBe(1))
    expect(writes[0].method).toBe('PUT')
    expect(writes[0].href).toContain('/rulesets/2026-01/waiting-period')
    expect(writes[0].body).toEqual({
      remedy: 'seal',
      level: 'M',
      months: 24,
      measured_from: 'discharge',
      citation: 'R.C. 2953.32(B)(1)(a)',
    })
  })

  it('cannot save a waiting period that has not been changed', async () => {
    mockApi()
    renderScreen()

    await waitFor(() =>
      expect(
        screen.getByLabelText(/months, sealing, misdemeanour/i),
      ).toBeInTheDocument(),
    )
    expect(
      screen.getByRole('button', { name: /save sealing, misdemeanour/i }),
    ).toBeDisabled()
  })

  it('saves a degree edit, sending the subsection it belongs to', async () => {
    const writes = mockApi()
    renderScreen()

    await waitFor(() => expect(screen.getByText('Theft')).toBeInTheDocument())
    const row = screen.getByText('Theft').closest('tr')
    await userEvent.click(within(row).getByRole('button', { name: 'Edit' }))

    const select = await waitFor(() =>
      screen.getByRole('combobox', { name: /^degree$/i }),
    )
    await userEvent.selectOptions(select, 'F5')
    await userEvent.click(screen.getByRole('button', { name: /save degree/i }))

    await waitFor(() => expect(writes.length).toBe(1))
    expect(writes[0].href).toContain('/rulesets/2026-01/degree')
    expect(writes[0].body).toMatchObject({
      section: '2913.02',
      subsection: '',
      degree: 'F5',
      degree_citation: 'R.C. 2913.02(B)',
    })
  })

  it('sends a cleared degree as null, meaning the statute has not been read', async () => {
    // Distinct from 'unclassified', which means read and fixing no degree.
    const writes = mockApi()
    renderScreen()

    await waitFor(() => expect(screen.getByText('Theft')).toBeInTheDocument())
    const row = screen.getByText('Theft').closest('tr')
    await userEvent.click(within(row).getByRole('button', { name: 'Edit' }))

    const select = await waitFor(() =>
      screen.getByRole('combobox', { name: /^degree$/i }),
    )
    await userEvent.selectOptions(select, '')
    await userEvent.click(screen.getByRole('button', { name: /save degree/i }))

    await waitFor(() => expect(writes.length).toBe(1))
    expect(writes[0].body.degree).toBeNull()
  })

  it('removes a flag as an explicit assertion rather than a blank', async () => {
    const writes = mockApi()
    renderScreen()

    await waitFor(() => expect(screen.getByText('Assault')).toBeInTheDocument())
    const row = screen.getByText('Assault').closest('tr')
    await userEvent.click(within(row).getByRole('button', { name: 'Edit' }))

    const checkbox = await waitFor(() =>
      screen.getByRole('checkbox', { name: /offence of violence/i }),
    )
    expect(checkbox).toBeChecked()
    await userEvent.click(checkbox)

    await waitFor(() => expect(writes.length).toBe(1))
    expect(writes[0].href).toContain('/rulesets/2026-01/flag')
    expect(writes[0].body).toMatchObject({
      section: '2903.13',
      flag: 'offense_of_violence',
      present: false,
    })
  })

  it('marks a degree this ruleset assigns itself', async () => {
    mockApi({
      detail: detailFor(DRAFT_META, {
        offenseRows: offenses().map((o) =>
          o.section === '2913.02'
            ? { ...o, degree: 'F5', degree_overridden: true }
            : o,
        ),
      }),
    })
    renderScreen()

    await waitFor(() => expect(screen.getByText('Theft')).toBeInTheDocument())
    const row = screen.getByText('Theft').closest('tr')
    expect(within(row).getByText(/this ruleset/i)).toBeInTheDocument()
  })

  it('starts a draft from the selected ruleset', async () => {
    const writes = mockApi({
      rulesets: [SEEDED_META],
      detail: detailFor(DRAFT_META),
    })
    renderScreen()

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /start a draft from this/i }),
      ).toBeEnabled(),
    )
    await userEvent.click(
      screen.getByRole('button', { name: /start a draft from this/i }),
    )

    await userEvent.type(screen.getByLabelText(/new version/i), '2026-01')
    await userEvent.click(screen.getByRole('button', { name: /create draft/i }))

    await waitFor(() => expect(writes.length).toBe(1))
    expect(writes[0].method).toBe('POST')
    expect(writes[0].body).toMatchObject({
      source_version: '2025-10',
      new_version: '2026-01',
    })
  })

  it('says a draft cannot change an answer until the file is committed', async () => {
    mockApi()
    renderScreen()

    await waitFor(() => {
      expect(
        screen.getByText(/export the seed file, commit it/i),
      ).toBeInTheDocument()
    })
  })

  it('reports a refused edit without losing the typed value', async () => {
    // A 409 means the ruleset is not writable, not that the edit was wrong.
    // Clearing the field would make a paralegal re-type a correct change.
    mockApi({
      failWriteWith: { status: 409, detail: 'Ruleset 2026-01 is published.' },
    })
    renderScreen()

    const months = await waitFor(() =>
      screen.getByLabelText(/months, sealing, misdemeanour/i),
    )
    await userEvent.clear(months)
    await userEvent.type(months, '24')
    await userEvent.click(
      screen.getByRole('button', { name: /save sealing, misdemeanour/i }),
    )

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/is published/i)
    })
    expect(months).toHaveValue(24)
  })

  it('reports a failure to load the list', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({ detail: 'Database is not initialized.' }),
    })
    renderScreen()

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/not initialized/i)
    })
  })

  it('fetches the seed export through the API before downloading', async () => {
    mockApi()
    renderScreen()
    const button = await screen.findByRole('button', { name: /export seed file/i })
    const blob = new Blob(['{"synthetic":true}'], { type: 'application/json' })
    globalThis.fetch.mockResolvedValueOnce({ ok: true, blob: async () => blob })
    URL.createObjectURL = vi.fn(() => 'blob:seed-export')
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    await userEvent.click(button)
    expect(globalThis.fetch).toHaveBeenLastCalledWith('/api/processing/rulesets/2026-01/export')
    expect(URL.createObjectURL).toHaveBeenCalledWith(blob)
    expect(click).toHaveBeenCalledOnce()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:seed-export')
  })
})

const REQUEST = {
  id: 7,
  status: 'open',
  holding: true,
  rule: 'R.C. 2913.02, Theft',
  target: { kind: 'offense', section: '2913.02', subsection: '', remedy: null, level: null },
  ruleset_version: '2025-10',
  description: 'The degree looks out of date.',
  requested_by: 'Synthetic Staff',
  requested_at: '2026-12-30 12:00:00',
  live_at: null,
  reviews: [],
  own: false,
  can_review: true,
}

describe('rule change requests', () => {
  it.each([
    ['a waiting period', 'Request a change to Sealing, Misdemeanour',
      { kind: 'waiting_period', remedy: 'seal', level: 'M' }],
    ['an offence', 'Request a change to R.C. 2913.02',
      { kind: 'offense', section: '2913.02', subsection: '' }],
  ])('lets staff request a change to %s', async (_what, name, target) => {
    const writes = mockApi()
    renderScreen(signedInClient('staff'))
    const row = (await screen.findByText('Theft')).closest('tr')
    await userEvent.click(within(row).getByRole('button', { name: 'View' }))
    await userEvent.click(screen.getByRole('button', { name }))
    const form = screen.getByRole('form', { name })
    expect(within(form).getByText(/Do not include client names/)).toBeInTheDocument()
    expect(within(form).getByRole('button', { name: 'Send request' })).toBeDisabled()
    await userEvent.type(within(form).getByRole('textbox'), 'Shortened by HB 96')
    globalThis.fetch.mockImplementationOnce(async (href, options) => {
      writes.push({ href, method: options.method, body: JSON.parse(options.body) })
      return { ok: true, status: 200, json: async () => ({ requests: [REQUEST] }) }
    })
    await userEvent.click(within(form).getByRole('button', { name: 'Send request' }))
    expect(await screen.findByRole('status')).toHaveTextContent(/on hold until it is reviewed/)
    expect(writes).toEqual([{ href: '/api/processing/rule-requests', method: 'POST',
      body: { ...target, description: 'Shortened by HB 96' } }])
    expect(screen.queryByRole('form', { name })).not.toBeInTheDocument()
    expect(within(row).getByText('under review')).toBeInTheDocument()
  })

  it('keeps the typed request when the server refuses it', async () => {
    mockApi({ failWriteWith: { status: 400, detail: 'That rule is not in the rules in use.' } })
    renderScreen(signedInClient('staff'))
    await userEvent.click(await screen.findByRole('button', { name: 'Request a change to Sealing, Misdemeanour' }))
    const box = within(screen.getByRole('form')).getByRole('textbox')
    await userEvent.type(box, 'Looks wrong')
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('not in the rules in use')
    expect(box).toHaveValue('Looks wrong')
  })

  it.each([['accept', /^Accept/], ['reject', /^Decline/]])('sends the reviewer\'s decision to %s with a reason', async (decision, button) => {
    const writes = mockApi({ requests: [REQUEST] })
    renderScreen(signedInClient('attorney'))
    await screen.findByText('The degree looks out of date.')
    expect(screen.getByRole('button', { name: button })).toBeDisabled()
    await userEvent.type(screen.getByRole('textbox', { name: 'Reason for your decision' }), 'Checked the statute')
    await userEvent.click(screen.getByRole('button', { name: button }))
    await screen.findByRole('status')
    expect(writes).toEqual([{ href: '/api/processing/rule-requests/7/review', method: 'POST',
      body: { decision, note: 'Checked the statute' } }])
  })

  it('offers no review of a request the server says this account cannot review', async () => {
    mockApi({ requests: [{ ...REQUEST, own: true, can_review: false }] })
    renderScreen(signedInClient('attorney'))
    expect(await screen.findByText(/somebody else has to review it/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Accept/ })).not.toBeInTheDocument()
  })
})
