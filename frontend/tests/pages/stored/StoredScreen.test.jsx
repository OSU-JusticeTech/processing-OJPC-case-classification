// These existing workflow tests isolate API response mapping; auth boundaries
// are exercised with the real transport in tests/authentication.test.jsx.
vi.mock('../../../src/api/auth.js', async (importOriginal) => ({
  ...await importOriginal(),
  authorizedFetch: (_service, ...args) => fetch(...args),
}))

import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../../../src/pages/auth/AuthContext.jsx'
import StoredScreen from '../../../src/pages/stored/StoredScreen.jsx'

const CASES = [
  {
    id: 1,
    case_number: 'SYN-1001',
    court: 'Hamilton County Common Pleas',
    case_category: 'criminal',
    status: 'closed',
    judge: 'Hon. A. Synthetic',
  },
  {
    id: 2,
    case_number: 'SYN-1002',
    court: 'Municipal Court',
    case_category: 'traffic',
    status: 'closed',
    judge: 'Hon. B. Synthetic',
  },
  {
    id: 3,
    case_number: 'OTHER-77',
    court: 'Municipal Court',
    case_category: 'civil',
    status: 'pending',
    judge: null,
  },
]

const DETAIL = {
  stored_cases: [
    {
      id: 1,
      case_number: 'SYN-1001',
      court: 'Hamilton County Common Pleas',
      case_category: 'criminal',
      status: 'closed',
      judge: 'Hon. A. Synthetic',
      charges_applicable: true,
      charges: [
        {
          count_number: 1,
          raw_offense_text: 'THEFT',
          raw_statute_code: '2913-02',
          degree: 'M1',
          disposition_raw: 'CONVICTED',
          disposition_date: '2015-01-15',
          outcome: 'convicted',
        },
      ],
    },
  ],
}

const ELIGIBILITY = {
  as_of_date: '2026-10-23',
  engine_version: 'python-mirror-0.1',
  input_sha256: 'abcdef0123456789',
  evaluation_id: 1,
  ruleset: {
    version: '2025-10',
    status: 'published',
    source_citation: 'R.C. 2953.32',
    approved_by: 'Counsel',
  },
  legal_validation_pending: false,
  advisory: 'Decision support only.',
  summary: { likely_eligible: 2, likely_ineligible: 0, needs_review: 0 },
  charges: [
    {
      charge_id: 11,
      statute: '2913.02',
      degree: 'M1',
      outcome: 'convicted',
      missing_facts: [],
      default: {
        charge_id: 11,
        scenario: 'default',
        seal: {
          remedy: 'seal',
          outcome: 'likely_eligible',
          reasons: [
            { code: 'no_modeled_bar', citation: 'R.C. 2953.32', text: 'No bar.' },
          ],
          earliest_date: '2016-01-15',
        },
        expunge: {
          remedy: 'expunge',
          outcome: 'likely_eligible',
          reasons: [
            { code: 'no_modeled_bar', citation: 'R.C. 2953.32', text: 'No bar.' },
          ],
          earliest_date: '2016-01-15',
        },
      },
    },
  ],
}

const CLEAN_INTEGRITY = { checked: 3, ok: true, findings: [] }

function mockApi({
  list = CASES,
  detail = DETAIL,
  eligibility = ELIGIBILITY,
  integrity = CLEAN_INTEGRITY,
} = {}) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const href = String(url)
    if (href.includes('/api/processing/eligibility')) {
      return { ok: true, status: 200, json: async () => eligibility }
    }
    if (href.includes('/api/processing/cases/lookup')) {
      return { ok: true, status: 200, json: async () => detail }
    }
    if (href.includes('/api/processing/cases/integrity')) {
      return { ok: true, status: 200, json: async () => integrity }
    }
    return { ok: true, status: 200, json: async () => ({ cases: list }) }
  })
}

function renderScreen(state) {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={[{ pathname: '/stored', state }]}>
        <StoredScreen />
      </MemoryRouter>
    </AuthProvider>,
  )
}

describe('StoredScreen', () => {
  it('flags a stored case that no longer matches its source page', async () => {
    // Stored cases is the other door into a record. A case flagged on the
    // way in must not look ordinary on the way back out.
    mockApi({
      detail: {
        stored_cases: [
          {
            ...DETAIL.stored_cases[0],
            charges: [],
            anomalies: [
              'This is a criminal case, but no charges could be read from it.',
            ],
          },
        ],
      },
    })
    renderScreen()
    await waitFor(() => expect(screen.getByText('SYN-1001')).toBeInTheDocument())

    const row = screen.getByText('SYN-1001').closest('tr')
    await userEvent.click(within(row).getByRole('button', { name: /view/i }))

    // Two warnings on this screen, and they say different things: the
    // record is incomplete, and the assessment built from it is therefore
    // not a clean bill of health. Both are wanted, so scope the query.
    const alerts = await screen.findAllByRole('alert')
    const record = alerts.find((el) =>
      /this record may be incomplete/i.test(el.textContent),
    )
    expect(record).toBeDefined()
    expect(record).toHaveTextContent(/no charges could be read/i)

    const assessment = alerts.find((el) =>
      /nothing to assess|missing charges/i.test(el.textContent),
    )
    expect(assessment).toBeDefined()
  })


  it('lists every stored case with its id', async () => {
    mockApi()
    renderScreen()

    await waitFor(() => {
      expect(screen.getByText('SYN-1001')).toBeInTheDocument()
    })
    expect(screen.getByText('SYN-1002')).toBeInTheDocument()
    expect(screen.getByText('OTHER-77')).toBeInTheDocument()
    expect(screen.getByText(/showing 3 of 3 stored cases/i)).toBeInTheDocument()
  })

  it('shows an empty state when nothing is stored', async () => {
    mockApi({ list: [] })
    renderScreen()

    await waitFor(() => {
      expect(screen.getByText(/no cases stored yet/i)).toBeInTheDocument()
    })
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

  it('filters by case number', async () => {
    mockApi()
    renderScreen()
    await waitFor(() => expect(screen.getByText('SYN-1001')).toBeInTheDocument())

    await userEvent.type(screen.getByLabelText(/filter by case number/i), 'SYN-1002')

    expect(screen.getByText('SYN-1002')).toBeInTheDocument()
    expect(screen.queryByText('SYN-1001')).not.toBeInTheDocument()
    expect(screen.getByText(/showing 1 of 3 stored cases/i)).toBeInTheDocument()
  })

  it('filters by id, court and status too', async () => {
    mockApi()
    renderScreen()
    await waitFor(() => expect(screen.getByText('SYN-1001')).toBeInTheDocument())
    const filter = screen.getByLabelText(/filter by case number/i)

    await userEvent.type(filter, 'municipal')
    expect(screen.getByText(/showing 2 of 3/i)).toBeInTheDocument()

    await userEvent.clear(filter)
    await userEvent.type(filter, 'pending')
    expect(screen.getByText('OTHER-77')).toBeInTheDocument()
    expect(screen.getByText(/showing 1 of 3/i)).toBeInTheDocument()
  })

  it('matching is case insensitive', async () => {
    mockApi()
    renderScreen()
    await waitFor(() => expect(screen.getByText('SYN-1001')).toBeInTheDocument())

    await userEvent.type(screen.getByLabelText(/filter by case number/i), 'syn-1001')
    expect(screen.getByText('SYN-1001')).toBeInTheDocument()
  })

  it('says so when the filter matches nothing', async () => {
    mockApi()
    renderScreen()
    await waitFor(() => expect(screen.getByText('SYN-1001')).toBeInTheDocument())

    await userEvent.type(screen.getByLabelText(/filter by case number/i), 'zzzz')
    expect(screen.getByText(/no stored case matches/i)).toBeInTheDocument()
  })

  it('clears the filter', async () => {
    mockApi()
    renderScreen()
    await waitFor(() => expect(screen.getByText('SYN-1001')).toBeInTheDocument())

    const filter = screen.getByLabelText(/filter by case number/i)
    await userEvent.type(filter, 'SYN-1002')
    await userEvent.click(screen.getByRole('button', { name: /clear/i }))

    expect(filter).toHaveValue('')
    expect(screen.getByText('SYN-1001')).toBeInTheDocument()
  })

  it('opens a case and shows its charges and assessment', async () => {
    mockApi()
    renderScreen()
    await waitFor(() => expect(screen.getByText('SYN-1001')).toBeInTheDocument())

    const row = screen.getByText('SYN-1001').closest('tr')
    await userEvent.click(within(row).getByRole('button', { name: /view/i }))

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /case syn-1001/i })).toBeInTheDocument()
    })
    expect(screen.getByText('THEFT')).toBeInTheDocument()
    expect(screen.getByText(/sealing & expungement/i)).toBeInTheDocument()
    expect(screen.getAllByText('No statutory bar').length).toBeGreaterThan(0)
  })

  it('closes an opened case', async () => {
    mockApi()
    renderScreen()
    await waitFor(() => expect(screen.getByText('SYN-1001')).toBeInTheDocument())

    const row = screen.getByText('SYN-1001').closest('tr')
    await userEvent.click(within(row).getByRole('button', { name: /view/i }))
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: /case syn-1001/i })).toBeInTheDocument(),
    )

    await userEvent.click(screen.getByRole('button', { name: /close/i }))
    expect(
      screen.queryByRole('heading', { name: /case syn-1001/i }),
    ).not.toBeInTheDocument()
  })

  it('does not request an assessment for a civil case', async () => {
    const fetchSpy = mockApi({
      detail: {
        stored_cases: [
          {
            id: 3,
            case_number: 'OTHER-77',
            court: 'Municipal Court',
            case_category: 'civil',
            status: 'pending',
            judge: null,
            charges_applicable: false,
            charges: [],
          },
        ],
      },
    })
    renderScreen()
    await waitFor(() => expect(screen.getByText('OTHER-77')).toBeInTheDocument())

    const row = screen.getByText('OTHER-77').closest('tr')
    await userEvent.click(within(row).getByRole('button', { name: /view/i }))

    await waitFor(() => {
      expect(screen.getByText(/civil case/i)).toBeInTheDocument()
    })
    const eligibilityCalls = fetchSpy.mock.calls.filter((call) =>
      String(call[0]).includes('/eligibility'),
    )
    expect(eligibilityCalls).toHaveLength(0)
  })

  it('keeps the case visible when the assessment fails to load', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const href = String(url)
      if (href.includes('/api/processing/eligibility')) {
        return {
          ok: false,
          status: 409,
          json: async () => ({ detail: 'No usable ruleset with status=published.' }),
        }
      }
      if (href.includes('/api/processing/cases/lookup')) {
        return { ok: true, status: 200, json: async () => DETAIL }
      }
      return { ok: true, status: 200, json: async () => ({ cases: CASES }) }
    })
    renderScreen()
    await waitFor(() => expect(screen.getByText('SYN-1001')).toBeInTheDocument())

    const row = screen.getByText('SYN-1001').closest('tr')
    await userEvent.click(within(row).getByRole('button', { name: /view/i }))

    await waitFor(() => {
      expect(screen.getByText('THEFT')).toBeInTheDocument()
    })
    expect(screen.getByRole('status')).toHaveTextContent(/no usable ruleset/i)
  })

  it('auto-opens the case handed over by a search', async () => {
    mockApi()
    renderScreen({ caseNumber: 'SYN-1001' })

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /case syn-1001/i })).toBeInTheDocument()
    })
    // The list is filtered down to the case that was just stored.
    expect(screen.getByLabelText(/filter by case number/i)).toHaveValue('SYN-1001')
  })
})

describe('StoredScreen stored-record drift', () => {
  // The reparse harness runs on load rather than on a button: drift nobody
  // goes looking for is exactly the kind that reaches a reviewer.
  afterEach(() => {
    vi.restoreAllMocks()
  })

  function renderScreen() {
    render(
      <MemoryRouter>
        <AuthProvider>
          <StoredScreen />
        </AuthProvider>
      </MemoryRouter>,
    )
  }

  it('reports stored cases that no longer match their source pages', async () => {
    mockApi({
      integrity: {
        checked: 3,
        ok: false,
        findings: [
          {
            case_number: 'SYN-1001',
            retrieved_at: '2026-01-02T00:00:00Z',
            status: 'suspect',
            stored_charges: 6,
            parsed_charges: 0,
            findings: ['6 stored charges, 0 parsed from the same page.'],
          },
        ],
      },
    })
    renderScreen()

    const banner = await screen.findByText(
      /1 stored case no longer matches the page it came from/i,
    )
    const alert = banner.closest('[role="alert"]')
    expect(alert).toHaveTextContent('SYN-1001')
    expect(alert).toHaveTextContent(/6 stored charges, 0 parsed/i)
    // Nothing was rewritten, and the reviewer needs to know that.
    expect(alert).toHaveTextContent(/nothing has been changed/i)
  })

  it('says nothing when every stored record still matches', async () => {
    mockApi()
    renderScreen()

    await screen.findByText('SYN-1001')
    expect(
      screen.queryByText(/no longer match/i),
    ).not.toBeInTheDocument()
  })

  it('stays quiet when the check itself cannot run', async () => {
    // A background check on somebody else's task. If it fails, the page it
    // is on still works.
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const href = String(url)
      if (href.includes('/api/processing/cases/integrity')) {
        return { ok: false, status: 503, text: async () => 'no database' }
      }
      return { ok: true, status: 200, json: async () => ({ cases: CASES }) }
    })
    renderScreen()

    await screen.findByText('SYN-1001')
    expect(screen.queryByText(/no longer match/i)).not.toBeInTheDocument()
  })
})

describe('StoredScreen people and multi-case records', () => {
  // Case-first ownership means a person's cases only come together when a
  // reviewer says they are the same person. Until then an assessment covers
  // one case, and the statute counts felonies across the whole record, so
  // which scope is on screen is the difference between two legal answers.
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const TWO_CASE_ROWS = [
    {
      ...CASES[0],
      client_id: 7,
      client_name: 'JOHN SMITH',
      client_case_count: 2,
    },
    {
      ...CASES[1],
      client_id: 7,
      client_name: 'JOHN SMITH',
      client_case_count: 2,
    },
  ]

  const DETAIL_WITH_PERSON = {
    stored_cases: [
      {
        ...DETAIL.stored_cases[0],
        client_id: 7,
        client: { id: 7, full_name: 'JOHN SMITH', aliases: 'JOHN A SMITH' },
      },
    ],
  }

  const PEOPLE = {
    clients: [
      { id: 7, full_name: 'JOHN SMITH', case_count: 2, case_numbers: ['SYN-1001', 'SYN-1002'], aliases: [] },
      { id: 9, full_name: 'J SMITH', case_count: 1, case_numbers: ['SYN-9009'], aliases: [] },
    ],
  }

  function mockPeopleApi({ onFetch } = {}) {
    return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const href = String(url)
      onFetch?.(href, init)
      if (href.includes('/api/processing/clients/merge')) {
        return { ok: true, status: 200, json: async () => ({ moved: { cases: 1 } }) }
      }
      if (href.includes('/api/processing/clients')) {
        return { ok: true, status: 200, json: async () => PEOPLE }
      }
      if (href.includes('/api/processing/eligibility')) {
        return { ok: true, status: 200, json: async () => ELIGIBILITY }
      }
      if (href.includes('/api/processing/cases/lookup')) {
        return { ok: true, status: 200, json: async () => DETAIL_WITH_PERSON }
      }
      if (href.includes('/api/processing/cases/integrity')) {
        return { ok: true, status: 200, json: async () => CLEAN_INTEGRITY }
      }
      return { ok: true, status: 200, json: async () => ({ cases: TWO_CASE_ROWS }) }
    })
  }

  function renderScreen() {
    render(
      <MemoryRouter>
        <AuthProvider>
          <StoredScreen />
        </AuthProvider>
      </MemoryRouter>,
    )
  }

  async function openFirstCase() {
    const row = (await screen.findByText('SYN-1001')).closest('tr')
    await userEvent.click(within(row).getByRole('button', { name: /view/i }))
  }

  it('shows which person a case belongs to', async () => {
    mockPeopleApi()
    renderScreen()

    const row = (await screen.findByText('SYN-1001')).closest('tr')
    expect(within(row).getByText('JOHN SMITH')).toBeInTheDocument()
    expect(within(row).getByText(/2 cases/)).toBeInTheDocument()
  })

  it('offers to assess the whole record when there is more than one case', async () => {
    mockPeopleApi()
    renderScreen()
    await openFirstCase()

    expect(
      await screen.findByLabelText(/assess this person.s whole record \(2 cases\)/i),
    ).toBeInTheDocument()
  })

  it('asks for the record by person, not by case, when widened', async () => {
    const urls = []
    mockPeopleApi({ onFetch: (href) => urls.push(href) })
    renderScreen()
    await openFirstCase()

    await userEvent.click(
      await screen.findByLabelText(/assess this person.s whole record/i),
    )

    await waitFor(() => {
      expect(
        urls.some((u) => u.includes('client_id=7') && !u.includes('case_number')),
      ).toBe(true)
    })
    expect(
      screen.getByText(/counted across all of them/i),
    ).toBeInTheDocument()
  })

  it('merges another record into this one on request', async () => {
    const calls = []
    mockPeopleApi({
      onFetch: (href, init) => {
        if (href.includes('/clients/merge')) calls.push(JSON.parse(init.body))
      },
    })
    renderScreen()
    await openFirstCase()

    await userEvent.selectOptions(
      await screen.findByLabelText(/same person as another record/i),
      '9',
    )
    await userEvent.click(screen.getByRole('button', { name: /merge into this record/i }))

    await waitFor(() => {
      expect(calls).toEqual([{ source_client_id: 9, target_client_id: 7 }])
    })
  })

  it('moves a case that is not this person\'s to its own record', async () => {
    const calls = []
    mockPeopleApi({
      onFetch: (href, init) => {
        if (href.includes('/separate')) calls.push([href, init.method])
      },
    })
    renderScreen()
    await openFirstCase()
    await userEvent.click(
      await screen.findByRole('button', { name: /not this person/i }),
    )

    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0][0]).toMatch(/\/cases\/\d+\/separate$/)
    expect(calls[0][1]).toBe('POST')
  })

  it('does not offer the whole record for a person with one case', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const href = String(url)
      if (href.includes('/api/processing/clients')) {
        return { ok: true, status: 200, json: async () => ({ clients: [] }) }
      }
      if (href.includes('/api/processing/eligibility')) {
        return { ok: true, status: 200, json: async () => ELIGIBILITY }
      }
      if (href.includes('/api/processing/cases/lookup')) {
        return { ok: true, status: 200, json: async () => DETAIL_WITH_PERSON }
      }
      if (href.includes('/api/processing/cases/integrity')) {
        return { ok: true, status: 200, json: async () => CLEAN_INTEGRITY }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          cases: [{ ...CASES[0], client_id: 7, client_name: 'JOHN SMITH', client_case_count: 1 }],
        }),
      }
    })
    renderScreen()
    await openFirstCase()

    // Named in the table row and again in the person panel.
    expect((await screen.findAllByText('JOHN SMITH')).length).toBeGreaterThan(0)
    expect(
      screen.queryByLabelText(/whole record/i),
    ).not.toBeInTheDocument()
  })
})
