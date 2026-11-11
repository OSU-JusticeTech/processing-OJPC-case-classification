// These existing workflow tests isolate API response mapping; auth boundaries
// are exercised with the real transport in tests/authentication.test.jsx.
vi.mock('../../../src/api/auth.js', async (importOriginal) => ({
  ...await importOriginal(),
  authorizedFetch: (_service, ...args) => fetch(...args),
}))

import { render, screen } from '@testing-library/react'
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
        notes: 'Eligible (prototype)',
        eligibility: {
          eligible: true,
          label: 'Eligible (prototype)',
          summary: 'Prototype assessment: non-conviction disposition.',
          steps: [
            { condition: 'Disposition outcome recorded', result: 'dismissed' },
          ],
          engine: 'prototype_v1',
        },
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
