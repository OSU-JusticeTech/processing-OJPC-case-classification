// These existing workflow tests isolate API response mapping; auth boundaries
// are exercised with the real transport in tests/authentication.test.jsx.
vi.mock('../../../src/api/auth.js', async (importOriginal) => ({
  ...await importOriginal(),
  authorizedFetch: (_service, ...args) => fetch(...args),
}))

import { render, screen } from '@testing-library/react'
import { vi } from 'vitest'
import ValidationStep from '../../../src/pages/processing/ValidationStep.jsx'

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
})
