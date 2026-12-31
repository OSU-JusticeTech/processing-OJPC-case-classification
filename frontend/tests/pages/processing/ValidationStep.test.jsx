// These existing workflow tests isolate API response mapping; auth boundaries
// are exercised with the real transport in tests/authentication.test.jsx.
vi.mock('../../../src/api/auth.js', async (importOriginal) => ({
  ...await importOriginal(),
  authorizedFetch: (_service, ...args) => fetch(...args),
}))

import { render as renderBare, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import ValidationStep from '../../../src/pages/processing/ValidationStep.jsx'

// The breadcrumb links back to the Dashboard, so the screen needs a router.
function render(ui, options) {
  return renderBare(ui, { wrapper: ({ children }) => <MemoryRouter>{children}</MemoryRouter>, ...options })
}

// session helpers used by ConfirmSignModal / collect path
vi.mock('../../../src/state/sessionData.js', () => ({
  sessionVersion: () => 1,
  assertSessionVersion: () => {},
}))

vi.mock('../../../src/api/processing.js', () => ({
  listCourtDocuments: vi.fn(async () => ({ documents: [] })),
  fetchCourtDocumentBlob: vi.fn(),
}))

const baseCase = {
  id: 1,
  case_number: 'SYN-1',
  court: 'Hamilton County Common Pleas',
  judge: 'SYNTHETIC',
  status: 'closed',
  case_category: 'criminal',
  filed_date: '2020-01-01',
  case_type: 'Criminal',
  case_caption: null,
  charges_applicable: true,
  client: {
    full_name: 'Synthetic Client',
    date_of_birth: '',
    aliases: '',
    notes: '',
  },
  charges: [
    {
      id: 11,
      count_number: 1,
      raw_offense_text: 'THEFT',
      degree: 'M1',
      disposition_raw: 'GUILTY',
      disposition_date: '2020-01-15',
      outcome: 'convicted',
      money_owed: null,
      notes: '',
      sentence: '',
      final_discharge_date: '',
      raw_statute_code: '2913.02',
    },
    {
      id: 12,
      count_number: 2,
      raw_offense_text: 'THEFT',
      degree: 'M1',
      disposition_raw: 'DISMISSED',
      disposition_date: '2020-01-15',
      outcome: 'dismissed',
      money_owed: null,
      notes: '',
      sentence: '',
      final_discharge_date: '',
      raw_statute_code: '2913.02',
    },
  ],
}

describe('ValidationStep R.C. 2953.32 prompts', () => {
  it('asks statute facts only on convictions', () => {
    render(
      <ValidationStep
        caseRecord={baseCase}
        busy={false}
        error={null}
        onBack={() => {}}
        onConfirmed={() => {}}
      />,
    )

    const victimPrompts = screen.getAllByText(
      /Did the offence circumstances involve a victim under 13\?/i,
    )
    // One conviction, one dismissal — only the conviction gets the prompt.
    expect(victimPrompts).toHaveLength(1)
  })

  it('restores saved charge fields and confirmed facts on reopen', () => {
    const saved = {
      ...baseCase,
      client: {
        ...baseCase.client,
        full_name: 'Saved Client',
        date_of_birth: '1991-02-03',
      },
      judge: 'Saved Judge',
      charges: [
        {
          ...baseCase.charges[0],
          sentence: '12 months',
          money_owed: false,
          notes: 'Staff note',
        },
        baseCase.charges[1],
      ],
      confirmed_facts: {
        client: { pending_charges_elsewhere: 'false' },
        charges: {
          '11': { victim_under_13: 'false', registry_subject: 'false' },
        },
      },
    }

    render(
      <ValidationStep
        caseRecord={saved}
        busy={false}
        error={null}
        onBack={() => {}}
        onConfirmed={() => {}}
      />,
    )

    expect(screen.getByDisplayValue('Saved Client')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Saved Judge')).toBeInTheDocument()
    expect(screen.getByDisplayValue('12 months')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Staff note')).toBeInTheDocument()

    const pending = screen.getByLabelText(/pending criminal charges/i)
    expect(pending).toHaveValue('false')

    const victim = screen.getByLabelText(/victim under 13/i)
    expect(victim).toHaveValue('false')
  })

  it('replaces form state when a different case is opened', () => {
    const { rerender } = render(
      <ValidationStep
        caseRecord={baseCase}
        busy={false}
        error={null}
        onBack={() => {}}
        onConfirmed={() => {}}
      />,
    )

    rerender(
      <ValidationStep
        caseRecord={{
          ...baseCase,
          id: 2,
          case_number: 'SYN-2',
          client: { ...baseCase.client, full_name: 'Other Client' },
          charges: [{ ...baseCase.charges[0], id: 21, sentence: 'Other sentence' }],
          confirmed_facts: { client: {}, charges: {} },
        }}
        busy={false}
        error={null}
        onBack={() => {}}
        onConfirmed={() => {}}
      />,
    )

    expect(screen.getByDisplayValue('Other Client')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Other sentence')).toBeInTheDocument()
    expect(screen.queryByDisplayValue('Synthetic Client')).not.toBeInTheDocument()
  })
})
