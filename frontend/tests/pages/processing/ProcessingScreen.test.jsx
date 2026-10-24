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

function mockJson(data, { ok = true, status = 200 } = {}) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const href = String(url)
    if (href.includes('/api/processing/cases') && !href.includes('lookup') && !href.includes('search')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ cases: data.list || [] }),
      }
    }
    // Searching or viewing a criminal case also loads the assessment. Tests
    // that care about it pass `eligibility`; the rest get an empty object,
    // which the panel declines to render.
    if (href.includes('/api/processing/eligibility')) {
      return {
        ok: true,
        status: 200,
        json: async () => data.eligibility || {},
      }
    }
    if (!ok) {
      return {
        ok: false,
        status,
        json: async () => data,
      }
    }
    return {
      ok: true,
      status: 200,
      json: async () => data,
    }
  })
}

describe('ProcessingScreen', () => {
  it('renders the search form and empty case list', async () => {
    mockJson({ list: [] })
    renderScreen()

    expect(screen.getByRole('heading', { name: /case search/i })).toBeInTheDocument()
    expect(screen.getByLabelText(/case number/i)).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getByText(/no cases stored yet/i)).toBeInTheDocument()
    })
  })

  it('requires a case number before searching', async () => {
    mockJson({ list: [] })
    renderScreen()

    await userEvent.click(screen.getByRole('button', { name: /search clerk/i }))
    expect(screen.getByRole('alert')).toHaveTextContent(/enter a case number/i)
  })

  it('shows stored case details after a successful search', async () => {
    const payload = {
      created_case: true,
      was_already_stored: false,
      search: {
        case_number: 'SYN-1',
        status: 'found',
        court: 'Common Pleas Criminal',
        case_category: 'criminal',
        case_status: 'closed',
        message: null,
        fields: [{ label: 'Judge', value: 'SYNTHETIC' }],
        convictions: [
          {
            count_number: 1,
            raw_offense_text: 'THEFT M1',
            raw_statute_code: null,
            degree: 'M1',
            disposition_raw: 'DISMISSED',
          },
        ],
        charges_applicable: true,
        ingest: {
          snapshot_id: 1,
          case_id: 1,
          created_case: true,
          message: 'Case and charges stored.',
          charge_ids: [1],
        },
      },
      stored_cases: [
        {
          id: 1,
          client_id: 1,
          case_number: 'SYN-1',
          court: 'Common Pleas Criminal',
          judge: 'SYNTHETIC',
          status: 'closed',
          case_category: 'criminal',
          snapshot_id: 1,
          snapshot: {
            id: 1,
            retrieved_at: '2025-10-01T12:00:00+00:00',
            url: 'https://example.test',
            content_sha256: 'abc',
            parser_version: '2',
            source: 'Hamilton County Clerk',
          },
          charges: [
            {
              count_number: 1,
              raw_offense_text: 'THEFT M1',
              raw_statute_code: null,
              degree: 'M1',
              disposition_raw: 'DISMISSED',
              disposition_date: '2020-01-15',
              outcome: 'dismissed',
            },
          ],
          charges_applicable: true,
        },
      ],
    }

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options = {}) => {
      const href = String(url)
      if (options.method === 'POST' && href.includes('/search')) {
        return { ok: true, status: 200, json: async () => payload }
      }
      return { ok: true, status: 200, json: async () => ({ cases: [{ id: 1, case_number: 'SYN-1', court: 'Common Pleas Criminal', case_category: 'criminal', status: 'closed', judge: 'SYNTHETIC' }] }) }
    })

    renderScreen()
    await userEvent.type(screen.getByLabelText(/case number/i), 'SYN-1')
    await userEvent.click(screen.getByRole('button', { name: /search clerk/i }))

    expect(await screen.findByText(/was retrieved and stored/i)).toBeInTheDocument()
    expect(screen.getAllByText('THEFT M1').length).toBeGreaterThan(0)
    expect(screen.getByText('dismissed')).toBeInTheDocument()
  })

  it('shows a civil notice instead of charges', async () => {
    const payload = {
      created_case: true,
      was_already_stored: false,
      search: {
        case_number: 'SYN-CIV',
        status: 'found',
        court: 'Common Pleas Civil',
        case_category: 'civil',
        case_status: 'closed',
        message: null,
        fields: [],
        convictions: [],
        charges_applicable: false,
        ingest: {
          snapshot_id: 2,
          case_id: 2,
          created_case: true,
          message: 'Civil case stored.',
          charge_ids: [],
        },
      },
      stored_cases: [
        {
          id: 2,
          client_id: 1,
          case_number: 'SYN-CIV',
          court: 'Common Pleas Civil',
          judge: null,
          status: 'closed',
          case_category: 'civil',
          snapshot_id: 2,
          snapshot: null,
          charges: [],
          charges_applicable: false,
        },
      ],
    }

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options = {}) => {
      if (options.method === 'POST') {
        return { ok: true, status: 200, json: async () => payload }
      }
      return { ok: true, status: 200, json: async () => ({ cases: [] }) }
    })

    renderScreen()
    await userEvent.type(screen.getByLabelText(/case number/i), 'SYN-CIV')
    await userEvent.click(screen.getByRole('button', { name: /search clerk/i }))

    expect(await screen.findAllByText(/civil case/i)).not.toHaveLength(0)
  })
})
