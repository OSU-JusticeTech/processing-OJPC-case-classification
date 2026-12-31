// These existing workflow tests isolate API response mapping; auth boundaries
// are exercised with the real transport in tests/authentication.test.jsx.
vi.mock('../../../src/api/auth.js', async (importOriginal) => ({
  ...await importOriginal(),
  authorizedFetch: (_service, ...args) => fetch(...args),
}))

// SummaryStep renders EligibilityPanel, which calls useAuth and throws outside
// an AuthProvider. Stand in for the provider rather than wrapping every case.
vi.mock('../../../src/pages/auth/AuthContext.jsx', () => ({
  useAuth: () => ({ user: null, isAuthenticating: false, authError: null }),
}))


import { render as renderBare, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import SummaryStep from '../../../src/pages/processing/SummaryStep.jsx'

// The breadcrumb links back to the Dashboard, so the screen needs a router.
function render(ui, options) {
  return renderBare(ui, { wrapper: ({ children }) => <MemoryRouter>{children}</MemoryRouter>, ...options })
}

const caseRecord = {
  id: 1,
  case_number: 'SYN-1001',
  court: 'Hamilton County Common Pleas',
  case_category: 'criminal',
  charges_applicable: true,
  client: { full_name: 'Synthetic Client' },
  charges: [
    {
      id: 11,
      count_number: 1,
      raw_offense_text: 'THEFT',
      degree: 'M1',
      outcome: 'convicted',
      disposition_date: '2014-11-01',
    },
    {
      id: 12,
      count_number: 2,
      raw_offense_text: 'OVI',
      degree: 'M1',
      outcome: 'convicted',
      disposition_date: '2016-02-01',
    },
  ],
}

/** Shaped like the evaluate_client payload returned by POST /cases/validate. */
const eligibility = {
  client_id: 1,
  as_of_date: '2026-10-25',
  engine_version: 'python-mirror-0.1',
  evaluation_id: 7,
  input_sha256: 'a'.repeat(64),
  ruleset: {
    version: '2025-10',
    status: 'in_review',
    effective_from: '2025-10-01',
    source_citation: 'R.C. 2953.31-2953.61',
    approved_by: null,
  },
  legal_validation_pending: true,
  law_basis: 'Assessed under the law in force now.',
  advisory: 'Decision support only.',
  summary: { likely_eligible: 2, likely_ineligible: 2, needs_review: 0 },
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
          earliest_date: '2016-01-15',
          reasons: [
            {
              code: 'no_bar',
              citation: 'R.C. 2953.32',
              text: 'No modeled statutory bar was identified.',
              decisive: true,
            },
          ],
        },
        expunge: {
          remedy: 'expunge',
          outcome: 'likely_eligible',
          earliest_date: '2016-01-15',
          reasons: [],
        },
      },
    },
    {
      charge_id: 12,
      statute: '4511.19',
      degree: 'M1',
      outcome: 'convicted',
      missing_facts: [],
      default: {
        charge_id: 12,
        scenario: 'default',
        seal: {
          remedy: 'seal',
          outcome: 'likely_ineligible',
          earliest_date: null,
          reasons: [
            {
              code: 'excluded_traffic',
              citation: 'R.C. 2953.32(A)(1)(a)',
              text: 'Convictions under Chapter 4511 are excluded.',
              decisive: true,
            },
          ],
        },
        expunge: {
          remedy: 'expunge',
          outcome: 'likely_ineligible',
          earliest_date: null,
          reasons: [],
        },
      },
    },
  ],
}

describe('SummaryStep eligibility results', () => {
  it('shows a per-charge determination for each remedy', () => {
    render(
      <SummaryStep
        caseRecord={caseRecord}
        signature={{ signedBy: 'Test Reviewer' }}
        eligibility={eligibility}
        onHome={() => {}}
      />,
    )

    // Each charge contributes a sealing and an expungement verdict, so the
    // eligible charge produces two "No statutory bar" cells and the barred one
    // two "Statutory bar" cells.
    expect(screen.getAllByText('No statutory bar').length).toBeGreaterThanOrEqual(2)
    expect(screen.getAllByText('Statutory bar').length).toBeGreaterThanOrEqual(2)

    expect(screen.getByRole('columnheader', { name: 'Sealing' })).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: 'Expungement' })).toBeTruthy()
  })

  it('cites the rule behind a determination', () => {
    render(
      <SummaryStep
        caseRecord={caseRecord}
        signature={{ signedBy: 'Test Reviewer' }}
        eligibility={eligibility}
        onHome={() => {}}
      />,
    )

    expect(screen.getAllByText('R.C. 2953.32(A)(1)(a)').length).toBeGreaterThan(0)
  })

  it('says out loud that the ruleset is not attorney-approved', () => {
    render(
      <SummaryStep
        caseRecord={caseRecord}
        signature={{ signedBy: 'Test Reviewer' }}
        eligibility={eligibility}
        onHome={() => {}}
      />,
    )

    expect(screen.getByText(/no recorded attorney/i)).toBeTruthy()
  })

  it('reports an engine failure without hiding the saved case', () => {
    render(
      <SummaryStep
        caseRecord={caseRecord}
        signature={{ signedBy: 'Test Reviewer' }}
        eligibility={null}
        eligibilityError="No usable ruleset with status='published'."
        onHome={() => {}}
      />,
    )

    expect(screen.getByText(/could not be evaluated/i)).toBeTruthy()
    // The case itself is still on screen.
    expect(screen.getByText('SYN-1001')).toBeTruthy()
  })

  it('locks outstanding fact buttons after a signature', () => {
    const withGap = {
      ...eligibility,
      charges: [
        {
          ...eligibility.charges[0],
          missing_facts: [
            {
              field: 'victim_under_13',
              prompt: 'Unknown whether the victim was under 13.',
              citation: 'R.C. 2953.32(A)(1)(d)',
            },
          ],
        },
        eligibility.charges[1],
      ],
    }

    render(
      <SummaryStep
        caseRecord={caseRecord}
        signature={{ signedBy: 'Test Reviewer' }}
        eligibility={withGap}
        onHome={() => {}}
      />,
    )

    expect(screen.getByText(/unanswered at signing/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Yes' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'No' })).toBeNull()
  })
  it('holds the CHS export and explains why when an override is recorded', () => {
    // The workbook carries only the engine result, and the Submission team
    // reads that cell to pick the filing, so an override has to stop the
    // export rather than quietly disagree with it.
    const overridden = {
      ...eligibility,
      charges: [
        {
          ...eligibility.charges[0],
          default: {
            ...eligibility.charges[0].default,
            seal: {
              ...eligibility.charges[0].default.seal,
              effective_outcome: 'likely_ineligible',
              override: {
                active: true,
                overridden_outcome: 'likely_ineligible',
                reason: 'Attorney found an unmodelled bar.',
                overridden_by: 'counsel@ohiojpc.org',
                stale: false,
              },
            },
          },
        },
        eligibility.charges[1],
      ],
    }

    render(
      <SummaryStep
        caseRecord={caseRecord}
        signature={{ signedBy: 'Test Reviewer' }}
        eligibility={overridden}
        onHome={() => {}}
      />,
    )

    expect(screen.getByText(/CHS export is on hold/i)).toBeTruthy()
    expect(screen.getByText(/the attorney overruled/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /download/i })).toBeDisabled()
  })

  it('blocks the export while a rule the case uses is under review', () => {
    render(
      <SummaryStep
        caseRecord={caseRecord}
        signature={{ signedBy: 'Test Reviewer' }}
        eligibility={{ ...eligibility, holds: [{ request_id: 7, status: 'open', rule: 'R.C. 2913.02, Theft' }] }}
        onHome={() => {}}
      />,
    )
    expect(screen.getByText(/CHS export is on hold/i).closest('div')).toHaveTextContent('R.C. 2913.02, Theft')
    expect(screen.queryByText(/the attorney overruled/i)).toBeNull()
    expect(screen.getByRole('button', { name: /download/i })).toBeDisabled()
  })

  it('allows the export when no override is recorded', () => {
    render(
      <SummaryStep
        caseRecord={caseRecord}
        signature={{ signedBy: 'Test Reviewer' }}
        eligibility={eligibility}
        onHome={() => {}}
      />,
    )

    expect(screen.queryByText(/CHS export is on hold/i)).toBeNull()
    expect(screen.getByRole('button', { name: /download/i })).toBeEnabled()
  })

  it('leads on to the next case of a person found by name', () => {
    const onNext = vi.fn()
    render(
      <SummaryStep
        caseRecord={caseRecord}
        eligibility={eligibility}
        onHome={vi.fn()}
        queue={{ name: 'SYNTH ALEX', position: 1, total: 2, onNext }}
      />,
    )
    expect(screen.getByText(/case 1 of 2 for SYNTH ALEX/i)).toBeInTheDocument()
    screen.getByRole('button', { name: /validate next case/i }).click()
    expect(onNext).toHaveBeenCalled()
  })
})
