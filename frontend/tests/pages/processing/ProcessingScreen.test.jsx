// These existing workflow tests isolate API response mapping; auth boundaries
// are exercised with the real transport in tests/authentication.test.jsx.
vi.mock('../../../src/api/auth.js', async (importOriginal) => ({
  ...await importOriginal(),
  authorizedFetch: (_service, ...args) => fetch(...args),
}))

import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../../../src/pages/auth/AuthContext.jsx'
import ProcessingScreen from '../../../src/pages/processing/ProcessingScreen.jsx'

function renderScreen() {
  return render(
    <AuthProvider>
      <MemoryRouter>
        <ProcessingScreen />
      </MemoryRouter>
    </AuthProvider>,
  )
}

const criminalPayload = {
  source: 'clerk',
  created_case: true,
  was_already_stored: false,
  notice: 'SYN-1 was retrieved from the Clerk and stored.',
  search: {
    case_number: 'SYN-1',
    status: 'found',
    court: 'Common Pleas Criminal',
    case_category: 'criminal',
    case_status: 'closed',
    message: null,
    fields: [{ label: 'Judge', value: 'SYNTHETIC' }],
    convictions: [],
    charges_applicable: true,
    ingest: {
      snapshot_id: 1,
      case_id: 1,
      created_case: true,
      message: 'Case and charges stored.',
      charge_ids: [1],
    },
  },
  case: {
    id: 1,
    client_id: 1,
    client: { full_name: 'UI Test Client', date_of_birth: '', aliases: '', notes: '' },
    case_number: 'SYN-1',
    court: 'Common Pleas Criminal',
    judge: 'SYNTHETIC',
    status: 'closed',
    case_category: 'criminal',
    filed_date: '2020-01-01',
    case_type: 'Criminal',
    case_caption: null,
    charges_applicable: true,
    charges: [
      {
        id: 1,
        count_number: 1,
        raw_offense_text: 'THEFT M1',
        degree: 'M1',
        disposition_raw: 'DISMISSED',
        disposition_date: '2020-01-15',
        outcome: 'dismissed',
        eligible: true,
        notes: '',
      },
    ],
  },
  stored_cases: [],
}

describe('ProcessingScreen Case Search workflow', () => {
  it('renders a single Search button and no stored-case list', () => {
    renderScreen()

    expect(screen.getByRole('heading', { name: /^case search$/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^search$/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /view stored/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/cases in database/i)).not.toBeInTheDocument()
  })

  it('requires a case number before searching', async () => {
    renderScreen()
    await userEvent.click(screen.getByRole('button', { name: /^search$/i }))
    expect(screen.getByRole('alert')).toHaveTextContent(/enter a case number/i)
  })

  it('replaces the search page with the clerk result after success', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => criminalPayload,
    })

    renderScreen()
    await userEvent.type(screen.getByLabelText(/case number/i), 'SYN-1')
    await userEvent.click(screen.getByRole('button', { name: /^search$/i }))

    expect(await screen.findByRole('heading', { name: /clerk search result/i })).toBeInTheDocument()
    expect(screen.getByText(/was retrieved from the clerk and stored/i)).toBeInTheDocument()
    expect(screen.getByText('THEFT M1')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^validate$/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^back$/i })).toBeInTheDocument()
    expect(screen.queryByLabelText(/case number/i)).not.toBeInTheDocument()
  })

  it('shows a civil notice on the result page', async () => {
    const civil = {
      ...criminalPayload,
      notice: 'SYN-CIV was retrieved from the Clerk and stored.',
      search: {
        ...criminalPayload.search,
        case_number: 'SYN-CIV',
        case_category: 'civil',
        charges_applicable: false,
      },
      case: {
        ...criminalPayload.case,
        id: 2,
        case_number: 'SYN-CIV',
        case_category: 'civil',
        charges_applicable: false,
        charges: [],
      },
    }
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => civil,
    })

    renderScreen()
    await userEvent.type(screen.getByLabelText(/case number/i), 'SYN-CIV')
    await userEvent.click(screen.getByRole('button', { name: /^search$/i }))

    expect(await screen.findByText(/civil case/i)).toBeInTheDocument()
  })

  it('shows the case with a warning when the scrape is suspect', async () => {
    // A suspect result is not an error: the case was retrieved and stored,
    // but it failed one of the scraper's checks, so it must be shown and
    // flagged rather than presented as reliable.
    const suspect = {
      ...criminalPayload,
      notice: 'SYN-1 was retrieved from the Clerk and stored.',
      search: {
        ...criminalPayload.search,
        status: 'suspect',
        message: 'Case summary parsed, but it did not pass its checks.',
        anomalies: [
          'No charges could be read from this case, but the summary still mentions counts or charges.',
        ],
      },
    }
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => suspect,
    })

    renderScreen()
    await userEvent.type(screen.getByLabelText(/case number/i), 'SYN-1')
    await userEvent.click(screen.getByRole('button', { name: /^search$/i }))

    // The record is still shown.
    expect(await screen.findByRole('heading', { name: /clerk search result/i })).toBeInTheDocument()
    expect(screen.getByText('THEFT M1')).toBeInTheDocument()

    // And it is flagged.
    const warning = screen.getByRole('alert')
    expect(warning).toHaveTextContent(/this record may be incomplete/i)
    expect(warning).toHaveTextContent(/no charges could be read/i)
  })

  it('does not show a success notice beside a suspect warning', async () => {
    // Reading "retrieved and stored" above "no charges could be read", a
    // reviewer believes the reassuring one.
    const suspect = {
      ...criminalPayload,
      notice: 'SYN-1 was retrieved from the Clerk and stored.',
      search: {
        ...criminalPayload.search,
        status: 'suspect',
        anomalies: ['This is a criminal case, but no charges could be read from it.'],
      },
    }
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => suspect,
    })

    renderScreen()
    await userEvent.type(screen.getByLabelText(/case number/i), 'SYN-1')
    await userEvent.click(screen.getByRole('button', { name: /^search$/i }))

    await screen.findByRole('alert')
    expect(screen.queryByText(/was retrieved from the clerk and stored/i)).not.toBeInTheDocument()
  })

  it('still treats other non-found statuses as failures', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ...criminalPayload,
        case: null,
        search: {
          ...criminalPayload.search,
          status: 'blocked',
          message: 'Site redirected to access_denied.',
        },
      }),
    })

    renderScreen()
    await userEvent.type(screen.getByLabelText(/case number/i), 'SYN-1')
    await userEvent.click(screen.getByRole('button', { name: /^search$/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/access_denied/i)
    expect(screen.queryByRole('heading', { name: /clerk search result/i })).not.toBeInTheDocument()
  })

  it('moves from result to validation when Validate is clicked', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const href = String(url)
      if (href.includes('/documents')) {
        return { ok: true, status: 200, json: async () => ({ documents: [] }) }
      }
      return { ok: true, status: 200, json: async () => criminalPayload }
    })

    renderScreen()
    await userEvent.type(screen.getByLabelText(/case number/i), 'SYN-1')
    await userEvent.click(screen.getByRole('button', { name: /^search$/i }))
    await screen.findByRole('heading', { name: /clerk search result/i })
    await userEvent.click(screen.getByRole('button', { name: /^validate$/i }))

    expect(
      await screen.findByRole('heading', { name: /validate case information/i }),
    ).toBeInTheDocument()
    expect(
      await screen.findByRole('heading', { name: /^court documents$/i }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^confirm$/i })).toBeInTheDocument()
  })

  it('carries the warning into validation', async () => {
    // The warning used to live only on the result screen, so clicking
    // Validate left it behind on the screen where the reviewer commits.
    const flagged = {
      ...criminalPayload,
      search: { ...criminalPayload.search, status: 'suspect' },
      case: {
        ...criminalPayload.case,
        anomalies: ['This is a criminal case, but no charges could be read from it.'],
      },
    }
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).includes('/documents')) {
        return { ok: true, status: 200, json: async () => ({ documents: [] }) }
      }
      return { ok: true, status: 200, json: async () => flagged }
    })

    renderScreen()
    await userEvent.type(screen.getByLabelText(/case number/i), 'SYN-1')
    await userEvent.click(screen.getByRole('button', { name: /^search$/i }))
    await screen.findByRole('heading', { name: /clerk search result/i })
    await userEvent.click(screen.getByRole('button', { name: /^validate$/i }))
    await screen.findByRole('heading', { name: /validate case information/i })

    expect(screen.getByRole('alert')).toHaveTextContent(
      /this record may be incomplete/i,
    )
  })

  it('flags a stored case whose record carries anomalies', async () => {
    // Loaded from the database rather than scraped: the flag rides on the
    // record, so it is there even though no Clerk request was made.
    const stored = {
      ...criminalPayload,
      source: 'database',
      was_already_stored: true,
      notice: null,
      search: { ...criminalPayload.search, status: 'suspect', anomalies: [] },
      case: {
        ...criminalPayload.case,
        anomalies: ['The case summary held only 1 row, too few to be a real docket.'],
      },
    }
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => stored,
    })

    renderScreen()
    await userEvent.type(screen.getByLabelText(/case number/i), 'SYN-1')
    await userEvent.click(screen.getByRole('button', { name: /^search$/i }))
    await screen.findByRole('heading', { name: /clerk search result/i })

    expect(screen.getByRole('alert')).toHaveTextContent(/too few to be a real docket/i)
  })

  it('re-pulls from the Clerk with force_refresh when asked', async () => {
    const storedPayload = {
      ...criminalPayload,
      source: 'database',
      was_already_stored: true,
      created_case: false,
      notice: 'Loaded stored case SYN-1.',
    }
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => ({
        ok: true,
        status: 200,
        json: async () => storedPayload,
      }))

    renderScreen()
    await userEvent.type(screen.getByLabelText(/case number/i), 'SYN-1')
    await userEvent.click(screen.getByRole('button', { name: /^search$/i }))
    await screen.findByRole('heading', { name: /clerk search result/i })

    // The first search must not force a refresh: a stored case is served from
    // the database without touching the Clerk.
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).force_refresh).toBe(false)

    await userEvent.click(
      screen.getByRole('button', { name: /refresh from clerk/i }),
    )

    const refreshCall = fetchMock.mock.calls.at(-1)
    expect(String(refreshCall[0])).toContain('/api/processing/search')
    const body = JSON.parse(refreshCall[1].body)
    expect(body.force_refresh).toBe(true)
    expect(body.case_number).toBe('SYN-1')
  })

  it('offers no refresh control until a case is on screen', async () => {
    renderScreen()

    expect(
      screen.queryByRole('button', { name: /refresh from clerk/i }),
    ).not.toBeInTheDocument()
  })
})

describe('finding a person by name', () => {
  const ALL = ['C 1', 'C 2', 'C 3']

  function mockPull(outcomes) {
    const sent = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const href = String(url)
      let body = criminalPayload
      if (href.includes('/search/name')) {
        body = {
          status: 'found',
          query: { last_name: 'SYNTH' },
          result_count: 3,
          groups: [
            {
              key: 'a',
              name: 'SYNTH ALEX',
              date_of_birth: '01/02/1980',
              cases: ALL.map((case_number) => ({ case_number, court: 'Criminal' })),
            },
          ],
        }
      } else if (href.includes('/clients/from-name')) {
        sent.push(JSON.parse(init.body))
        body = await outcomes[sent.length - 1]
      } else if (init?.body) {
        const { case_number: number } = JSON.parse(init.body)
        const record = {
          ...criminalPayload.case,
          id: ALL.indexOf(number) + 1,
          case_number: number,
        }
        // POST /search and POST /cases/validate
        body = number
          ? { ...criminalPayload, case: record }
          : { case: { ...criminalPayload.case, case_number: 'C 1' } }
      } else if (href.includes('/documents')) {
        body = { documents: [] }
      }
      return { ok: true, status: 200, json: async () => body }
    })
    return sent
  }

  async function startPull() {
    const view = renderScreen()
    await userEvent.type(screen.getByLabelText(/last name/i), 'SYNTH')
    await userEvent.click(screen.getByRole('button', { name: /search by name/i }))
    await userEvent.click(await screen.findByRole('button', { name: /^select synth/i }))
    await userEvent.click(screen.getByRole('button', { name: /^confirm and validate 3 cases/i }))
    return view
  }

  const batch = (pulled, deferred, extra = {}) => ({
    client_id: 7, pulled, deferred, failed: [], left_behind: [], stopped: null, ...extra,
  })

  it('sends what is left until the record is complete', async () => {
    const sent = mockPull([
      batch(['C 1'], ['C 2', 'C 3']),
      batch(['C 2', 'C 3'], [], {
        left_behind: [{ client_id: 2, name: 'OLD RECORD', case_count: 4 }],
      }),
    ])
    await startPull()

    expect(await screen.findByRole('heading', { name: /validate case information/i })).toBeInTheDocument()
    expect(screen.getByText('Case 1 of 3 for SYNTH ALEX')).toBeInTheDocument()
    expect(sent.map((b) => [b.case_numbers, b.client_id])).toEqual([
      [ALL, null],
      [['C 2', 'C 3'], 7],
    ])
    expect(screen.getByText(/“OLD RECORD” keeps 4 other cases/)).toBeInTheDocument()
  })

  it('stops, and says the record is incomplete, when the Clerk refuses', async () => {
    const sent = mockPull([
      batch(['C 1'], ['C 2', 'C 3'], { stopped: 'The Clerk is refusing.' }),
    ])
    await startPull()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /refusing.*2 of 3 cases are not on the record yet/i,
    )
    expect(sent).toHaveLength(1)
    expect(screen.queryByRole('heading', { name: /validate case information/i })).not.toBeInTheDocument()
  })

  it.each(['the Stop button', 'leaving the page'])('sends nothing more after %s', async (how) => {
    let finish
    const sent = mockPull([new Promise((resolve) => { finish = resolve })])
    const { unmount } = await startPull()

    expect(await screen.findByText(/0 of 3 done/i)).toBeInTheDocument()
    if (how === 'leaving the page') unmount()
    else await userEvent.click(screen.getByRole('button', { name: /^stop$/i }))
    finish(batch(['C 1'], ['C 2', 'C 3']))

    if (how !== 'leaving the page') {
      expect(await screen.findByRole('alert')).toHaveTextContent(/2 of 3 cases/i)
    }
    await waitFor(() => expect(sent).toHaveLength(1))
  })

  it('goes through the person\'s cases one after another', async () => {
    mockPull([batch(['C 3', 'C 1'], [], { failed: [{ case_number: 'C 2' }] })])
    await startPull()

    expect(await screen.findByText('Case 1 of 2 for SYNTH ALEX')).toBeInTheDocument()
    expect(screen.getByLabelText(/case number/i)).toHaveValue('C 1')
    expect(screen.getByText(/1 of 3 cases could not be retrieved/i)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /skip this case/i }))
    expect(await screen.findByText('Case 2 of 2 for SYNTH ALEX')).toBeInTheDocument()
    expect(screen.getByLabelText(/case number/i)).toHaveValue('C 3')
    expect(screen.queryByRole('button', { name: /skip this case/i })).not.toBeInTheDocument()
  })

  it('does not call an unanswered search "nobody found"', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ status: 'too_broad', message: 'Add a first name.', groups: [] }),
    })
    renderScreen()
    await userEvent.type(screen.getByLabelText(/last name/i), 'SYNTH')
    await userEvent.click(screen.getByRole('button', { name: /search by name/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Add a first name.')
    expect(screen.queryByText(/nobody was found/i)).not.toBeInTheDocument()
  })
})
