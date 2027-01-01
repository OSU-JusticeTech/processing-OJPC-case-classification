// These existing workflow tests isolate API response mapping; auth boundaries
// are exercised with the real transport in tests/authentication.test.jsx.
vi.mock('../../../src/api/auth.js', async (importOriginal) => ({
  ...await importOriginal(),
  authorizedFetch: (_service, ...args) => fetch(...args),
}))

// EligibilityPanel calls useAuth, which throws outside an AuthProvider. These
// tests render the panel directly, so stand in for the provider rather than
// wrapping every case.
const auth = vi.hoisted(() => ({ user: null }))
vi.mock('../../../src/pages/auth/AuthContext.jsx', () => ({
  useAuth: () => ({ user: auth.user, isAuthenticating: false, authError: null }),
}))

import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import EligibilityPanel from '../../../src/pages/processing/EligibilityPanel.jsx'

function remedy(remedyName, outcome, overrides = {}) {
  return {
    remedy: remedyName,
    outcome,
    reasons: [
      {
        code: 'no_modeled_bar',
        citation: 'R.C. 2953.32',
        text: 'No modeled statutory bar was identified.',
        decisive: false,
      },
    ],
    earliest_date: null,
    waiting_period_citation: 'R.C. 2953.32(B)(1)',
    explanation:
      'This charge was determined to have no modeled statutory bar for sealing because all applicable exclusion conditions were cleared and the waiting period has elapsed.',
    conditions: [
      {
        code: 'felony_degree_excluded',
        status: 'passed',
        citation: 'R.C. 2953.32(A)(1)(f)',
        description: 'First- and second-degree felonies cannot be sealed or expunged.',
        detail: 'This exclusion does not apply to this charge.',
        phase: 'exclusion',
      },
    ],
    ...overrides,
  }
}

function payload(overrides = {}) {
  return {
    client_id: 1,
    as_of_date: '2026-10-23',
    engine_version: 'python-mirror-0.1',
    evaluation_id: 7,
    input_sha256: 'abcdef0123456789',
    ruleset: {
      id: 1,
      version: '2025-10',
      status: 'published',
      source_citation: 'R.C. 2953.32, 2953.34',
      approved_by: 'Counsel',
    },
    legal_validation_pending: false,
    advisory: 'Decision support only. The attorney makes the final determination.',
    summary: { likely_eligible: 1, likely_ineligible: 0, needs_review: 0 },
    charges: [
      {
        charge_id: 11,
        statute: '2913.02',
        degree: 'M1',
        outcome: 'convicted',
        missing_facts: [],
        facts_used: [
          { label: 'Disposition', value: 'convicted' },
          { label: 'Degree', value: 'M1' },
        ],
        default: {
          charge_id: 11,
          scenario: 'default',
          seal: remedy('seal', 'likely_eligible'),
          expunge: remedy('expunge', 'likely_eligible'),
        },
      },
    ],
    ...overrides,
  }
}

describe('EligibilityPanel', () => {
  afterEach(() => { auth.user = null })

  it.each([[['processing:read'], false], [['processing:read', 'results:override'], true]])(
    'with permissions %j, offers an override: %s', async (permissions, offered) => {
      auth.user = { permissions }
      render(<EligibilityPanel payload={payload()} />)
      await userEvent.click(screen.getAllByRole('button', { name: /view decision logic/i })[0])
      const dialog = screen.getByRole('dialog')
      expect(Boolean(within(dialog).queryByRole('button', { name: /override automatic result/i }))).toBe(offered)
    })

  it('asks for the no-bill date and says who settles the other gaps', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, status: 200, json: async () => payload() })
    const open = payload()
    open.charges[0].outcome = 'ignored'
    open.charges[0].missing_facts = [
      { field: 'no_bill_report_date', prompt: '', citation: 'R.C. 2953.33(A)(2)' },
      { field: 'outcome', prompt: 'How this charge ended has not been recorded.', citation: null },
      { field: 'same_case_disposition_review', prompt: 'Another charge ended in a conviction.', citation: null },
    ]
    render(<EligibilityPanel payload={open} onUpdated={() => {}} />)
    expect(screen.getByText('Set on the validation form')).toBeInTheDocument()
    expect(screen.getByText('Attorney review')).toBeInTheDocument()

    await userEvent.type(screen.getByLabelText(/report the no bill/i), '2025-04-01')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(fetcher).toHaveBeenCalled())
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({
      fact_name: 'no_bill_report_date', value: '2025-04-01', charge_id: 11,
    })
    fetcher.mockRestore()
  })

  it('shows a held result without an answer, and names the rule under review', () => {
    const held = payload()
    held.charges[0].default.seal = remedy('seal', 'on_hold', {
      effective_outcome: 'on_hold', conditions: [],
      reasons: [{ code: 'rule_under_review', citation: 'R.C. 2913.02, Theft', text: 'This result uses a rule that is under review.' }],
    })
    held.holds = [{ request_id: 7, status: 'open', rule: 'R.C. 2913.02, Theft' }]
    held.summary = { likely_eligible: 1, likely_ineligible: 0, needs_review: 0, on_hold: 1 }
    render(<EligibilityPanel payload={held} />)
    expect(screen.getByRole('alert')).toHaveTextContent(/on hold because a rule is under review.*R\.C\. 2913\.02, Theft/)
    expect(screen.getByText('On hold')).toBeInTheDocument()
    expect(screen.getByText('On hold, rule under review')).toBeInTheDocument()
  })

  it('says why an assessment is empty when the charges could not be read', async () => {
    // "No charges stored yet" reads like a clean record. Under a case whose
    // charges failed to parse, that is the wrong reassurance.
    render(
      <EligibilityPanel
        payload={payload({ charges: [], summary: { likely_eligible: 0, likely_ineligible: 0, needs_review: 0 } })}
        anomalies={['No charges could be read from this case.']}
      />,
    )

    const warning = screen.getByRole('alert')
    expect(warning).toHaveTextContent(/nothing to assess, and that is the problem/i)
    expect(warning).toHaveTextContent(/not a finding that there is nothing to seal/i)
    expect(screen.queryByText(/no charges stored for this client yet/i)).not.toBeInTheDocument()
  })

  it('warns that an assessment is partial when charges are present too', async () => {
    // A client with one good case and one unreadable one still gets charge
    // cards, and they read as the whole picture.
    render(<EligibilityPanel payload={payload()} anomalies={['No charges could be read from B 1700608.']} />)

    const warning = screen.getByRole('alert')
    expect(warning).toHaveTextContent(/may be missing charges/i)
    // The verdicts it does have are still shown.
    expect(screen.getByText('Sealing')).toBeInTheDocument()
    expect(screen.queryByText(/no charges stored for this client yet/i)).not.toBeInTheDocument()
  })

  it('keeps the plain empty state when nothing is wrong', async () => {
    render(
      <EligibilityPanel
        payload={payload({ charges: [], summary: { likely_eligible: 0, likely_ineligible: 0, needs_review: 0 } })}
      />,
    )

    expect(screen.getByText(/no charges stored for this client yet/i)).toBeInTheDocument()
    expect(screen.queryByText(/nothing to assess/i)).not.toBeInTheDocument()
  })

  it('opens decision logic for the selected remedy and charge', async () => {
    const user = userEvent.setup()
    render(
      <EligibilityPanel
        payload={payload({
          charges: [
            {
              charge_id: 11,
              statute: '2913.02',
              degree: 'M1',
              outcome: 'convicted',
              missing_facts: [],
              facts_used: [{ label: 'Disposition', value: 'convicted' }],
              default: {
                charge_id: 11,
                scenario: 'default',
                seal: remedy('seal', 'likely_eligible'),
                expunge: remedy('expunge', 'likely_eligible', {
                  explanation:
                    'This charge was determined to have no modeled statutory bar for expungement.',
                }),
              },
            },
            {
              charge_id: 22,
              statute: '2919.25',
              degree: 'M1',
              outcome: 'convicted',
              missing_facts: [],
              facts_used: [{ label: 'Disposition', value: 'convicted' }],
              default: {
                charge_id: 22,
                scenario: 'default',
                seal: remedy('seal', 'likely_ineligible', {
                  explanation:
                    'This charge was determined ineligible for sealing because one or more statutory exclusion conditions were satisfied.',
                  conditions: [
                    {
                      code: 'domestic_violence_degree_excluded',
                      status: 'failed',
                      citation: 'R.C. 2953.32(A)(1)(g)',
                      description: 'Domestic violence above M3/M4 is excluded.',
                      detail: 'This exclusion applies and bars the remedy.',
                      phase: 'exclusion',
                    },
                  ],
                }),
                expunge: remedy('expunge', 'likely_ineligible'),
              },
            },
          ],
          summary: { likely_eligible: 2, likely_ineligible: 2, needs_review: 0 },
        })}
      />,
    )

    const triggers = screen.getAllByRole('button', { name: /view decision logic/i })
    expect(triggers.length).toBeGreaterThanOrEqual(4)

    await user.click(triggers[0])
    let dialog = screen.getByRole('dialog', { name: /decision logic/i })
    expect(dialog).toHaveTextContent(/Charge 11/)
    expect(dialog.querySelector('strong')).toHaveTextContent('Sealing')

    await user.click(screen.getByRole('button', { name: /^close$/i }))
    expect(screen.queryByRole('dialog', { name: /decision logic/i })).not.toBeInTheDocument()

    // Expungement on charge 11 is the second trigger; sealing on charge 22 is later.
    await user.click(triggers[2])
    dialog = screen.getByRole('dialog', { name: /decision logic/i })
    expect(dialog).toHaveTextContent(/Charge 22/)
    expect(dialog).toHaveTextContent(/ineligible for sealing/i)
    // Scoped to the path: the modal repeats anything that did not pass in its
    // overview section, so an unscoped query matches twice.
    const path = within(screen.getByRole('region', { name: /decision path/i }))
    expect(path.getByText('Not satisfied')).toBeInTheDocument()
  })

  it('renders nothing without a payload', () => {
    const { container } = render(<EligibilityPanel payload={null} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders nothing for a malformed payload instead of crashing', () => {
    const { container } = render(
      <EligibilityPanel payload={{ case_number: 'SYN-1', status: 'found' }} />,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the advisory that the attorney decides', () => {
    render(<EligibilityPanel payload={payload()} />)
    expect(screen.getByText(/attorney makes the final determination/i)).toBeInTheDocument()
  })

  it('shows verdicts for both remedies with their citations', () => {
    render(<EligibilityPanel payload={payload()} />)
    expect(screen.getByText('Sealing')).toBeInTheDocument()
    expect(screen.getByText('Expungement')).toBeInTheDocument()
    expect(screen.getAllByText('Likely eligible').length).toBeGreaterThan(0)
    expect(screen.getAllByText('R.C. 2953.32').length).toBeGreaterThan(0)
  })

  it('warns loudly when the ruleset is not attorney approved', () => {
    render(
      <EligibilityPanel
        payload={payload({
          legal_validation_pending: true,
          ruleset: {
            id: 1,
            version: '2025-10',
            status: 'in_review',
            source_citation: 'R.C. 2953.32',
            approved_by: null,
          },
        })}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent(/provisional/i)
    expect(screen.getByRole('alert')).toHaveTextContent(/in_review/i)
  })

  it('shows the earliest date when a waiting period has not elapsed', () => {
    render(
      <EligibilityPanel
        payload={payload({
          summary: { likely_eligible: 0, likely_ineligible: 2, needs_review: 0 },
          charges: [
            {
              charge_id: 12,
              statute: '2913.31',
              degree: 'F5',
              outcome: 'convicted',
              missing_facts: [],
              default: {
                charge_id: 12,
                scenario: 'default',
                seal: remedy('seal', 'likely_ineligible', {
                  earliest_date: '2027-06-01',
                  reasons: [
                    {
                      code: 'waiting_period_not_elapsed',
                      citation: 'R.C. 2953.32(B)(1)(a)',
                      text: 'The waiting period runs until 2027-06-01.',
                    },
                  ],
                }),
                expunge: remedy('expunge', 'likely_ineligible', {
                  earliest_date: '2037-06-01',
                }),
              },
            },
          ],
        })}
      />,
    )
    expect(screen.getByText('2027-06-01')).toBeInTheDocument()
    expect(screen.getByText('2037-06-01')).toBeInTheDocument()
  })

  it('renders both scenarios when a discretionary clump makes the count ambiguous', () => {
    render(
      <EligibilityPanel
        payload={payload({
          charges: [
            {
              charge_id: 13,
              statute: '2913.02',
              degree: 'F3',
              outcome: 'convicted',
              missing_facts: [],
              default: {
                charge_id: 13,
                scenario: 'default',
                seal: remedy('seal', 'needs_review'),
                expunge: remedy('expunge', 'needs_review'),
              },
              scenario_note: 'The court may decline to apply the grouping.',
              scenarios: {
                clumped: {
                  charge_id: 13,
                  scenario: 'clumped',
                  seal: remedy('seal', 'likely_eligible'),
                  expunge: remedy('expunge', 'likely_eligible'),
                },
                not_clumped: {
                  charge_id: 13,
                  scenario: 'not_clumped',
                  seal: remedy('seal', 'likely_ineligible'),
                  expunge: remedy('expunge', 'likely_ineligible'),
                },
              },
            },
          ],
        })}
      />,
    )
    expect(screen.getByText(/if grouped as one conviction/i)).toBeInTheDocument()
    expect(screen.getByText(/if counted separately/i)).toBeInTheDocument()
    expect(screen.getByText(/court may decline/i)).toBeInTheDocument()
  })

  it('hides yes/no controls when readOnly so a signed determination cannot move', () => {
    render(
      <EligibilityPanel
        readOnly
        onRefresh={vi.fn()}
        payload={payload({
          charges: [
            {
              charge_id: 14,
              statute: '2913.02',
              degree: 'M1',
              outcome: 'convicted',
              missing_facts: [
                {
                  field: 'victim_under_13',
                  prompt: 'Unknown whether the victim was under 13.',
                  citation: 'R.C. 2953.32(A)(1)(d)',
                },
              ],
              default: {
                charge_id: 14,
                scenario: 'default',
                seal: remedy('seal', 'needs_review'),
                expunge: remedy('expunge', 'needs_review'),
              },
            },
          ],
        })}
      />,
    )

    expect(screen.getByText(/outstanding questions \(1\)/i)).toBeInTheDocument()
    expect(screen.getByText(/unanswered at signing/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Yes' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'No' })).not.toBeInTheDocument()
  })

  it('offers yes/no buttons for an unresolved boolean fact and posts the answer', async () => {
    const refreshed = payload()
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => refreshed,
    })
    const onRefresh = vi.fn()

    render(
      <EligibilityPanel
        onRefresh={onRefresh}
        payload={payload({
          charges: [
            {
              charge_id: 14,
              statute: '2913.02',
              degree: 'M1',
              outcome: 'convicted',
              missing_facts: [
                {
                  field: 'victim_under_13',
                  prompt: 'Unknown whether the victim was under 13.',
                  citation: 'R.C. 2953.32(A)(1)(d)',
                },
              ],
              default: {
                charge_id: 14,
                scenario: 'default',
                seal: remedy('seal', 'needs_review'),
                expunge: remedy('expunge', 'needs_review'),
              },
            },
          ],
        })}
      />,
    )

    expect(screen.getByText(/outstanding questions \(1\)/i)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'No' }))

    await waitFor(() => expect(onRefresh).toHaveBeenCalledWith(refreshed))
    const body = JSON.parse(fetchSpy.mock.calls[0][1].body)
    expect(body).toMatchObject({
      fact_name: 'victim_under_13',
      value: 'false',
      charge_id: 14,
    })
    fetchSpy.mockRestore()
  })

  it('posts a client-scoped fact with a null charge id', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => payload(),
    })

    render(
      <EligibilityPanel
        onRefresh={vi.fn()}
        payload={payload({
          charges: [
            {
              charge_id: 15,
              statute: '2913.02',
              degree: 'M1',
              outcome: 'convicted',
              missing_facts: [
                {
                  field: 'pending_charges_elsewhere',
                  prompt: 'Unknown whether charges are pending.',
                  citation: 'R.C. 2953.32',
                },
              ],
              default: {
                charge_id: 15,
                scenario: 'default',
                seal: remedy('seal', 'needs_review'),
                expunge: remedy('expunge', 'needs_review'),
              },
            },
          ],
        })}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Yes' }))
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled())
    const body = JSON.parse(fetchSpy.mock.calls[0][1].body)
    expect(body.charge_id).toBeNull()
    fetchSpy.mockRestore()
  })

  it('labels a non-answerable gap as a data task rather than a yes/no', () => {
    // An unmapped statute is ours to go and map, not a question for the
    // reviewer. Contrast the degree case below, which a reviewer can answer
    // off the judgment of conviction.
    render(
      <EligibilityPanel
        payload={payload({
          charges: [
            {
              charge_id: 16,
              statute: null,
              degree: null,
              outcome: 'convicted',
              missing_facts: [
                {
                  field: 'charge_offenses',
                  prompt: 'This charge is not mapped to a statute.',
                  citation: 'R.C. 2901.01, 2950.01',
                },
              ],
              default: {
                charge_id: 16,
                scenario: 'default',
                seal: remedy('seal', 'needs_review'),
                expunge: remedy('expunge', 'needs_review'),
              },
            },
          ],
        })}
      />,
    )
    expect(screen.getByText(/data task/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Yes' })).not.toBeInTheDocument()
  })

  it('offers the degree enum as a select, not a yes/no or free text', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => payload(),
    })
    render(
      <EligibilityPanel
        payload={payload({
          charges: [
            {
              charge_id: 17,
              statute: '2913.02',
              degree: null,
              outcome: 'convicted',
              missing_facts: [
                {
                  field: 'degree',
                  prompt: 'Offence degree is unknown.',
                  citation: 'R.C. 2913.02(B)',
                },
              ],
              default: {
                charge_id: 17,
                scenario: 'default',
                seal: remedy('seal', 'needs_review'),
                expunge: remedy('expunge', 'needs_review'),
              },
            },
          ],
        })}
      />,
    )

    expect(screen.queryByText(/data task/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Yes' })).not.toBeInTheDocument()

    const select = screen.getByRole('combobox')
    // Save stays disabled until a degree is chosen, so a blank cannot post.
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    await userEvent.selectOptions(select, 'M1')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled())
    const body = JSON.parse(fetchSpy.mock.calls[0][1].body)
    expect(body.fact_name).toBe('degree')
    expect(body.value).toBe('M1')
    // A degree belongs to one charge; it must never post client-level.
    expect(body.charge_id).toBe(17)
    fetchSpy.mockRestore()
  })

  it('says an entered degree came from the judgment, not the statute', () => {
    render(
      <EligibilityPanel
        payload={payload({
          charges: [
            {
              charge_id: 18,
              statute: '2913.02',
              degree: 'M1',
              degree_source: 'reviewer',
              outcome: 'convicted',
              missing_facts: [],
              default: {
                charge_id: 18,
                scenario: 'default',
                seal: remedy('seal', 'likely_eligible'),
                expunge: remedy('expunge', 'likely_eligible'),
              },
            },
          ],
        })}
      />,
    )
    expect(screen.getByText(/entered from the judgment/i)).toBeInTheDocument()
    expect(screen.queryByText(/from statute/i)).not.toBeInTheDocument()
  })

  it('asks about sexual motivation as a yes/no on the charge', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => payload(),
    })
    render(
      <EligibilityPanel
        payload={payload({
          charges: [
            {
              charge_id: 19,
              statute: '2903.04',
              degree: 'F1',
              outcome: 'convicted',
              missing_facts: [
                {
                  field: 'sexual_motivation',
                  prompt: 'Sexual motivation is not established.',
                  citation: 'R.C. 2950.01',
                },
              ],
              default: {
                charge_id: 19,
                scenario: 'default',
                seal: remedy('seal', 'needs_review'),
                expunge: remedy('expunge', 'needs_review'),
              },
            },
          ],
        })}
      />,
    )

    // The question asks what the court records say, not what the reviewer
    // concludes about the conduct.
    expect(screen.getByText(/court records expressly establish/i)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'No' }))

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled())
    const body = JSON.parse(fetchSpy.mock.calls[0][1].body)
    expect(body.fact_name).toBe('sexual_motivation')
    expect(body.value).toBe('false')
    expect(body.charge_id).toBe(19)
    fetchSpy.mockRestore()
  })

  it('surfaces an error when recording a fact fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ detail: 'value is required unless status is unknown.' }),
    })

    render(
      <EligibilityPanel
        onRefresh={vi.fn()}
        payload={payload({
          charges: [
            {
              charge_id: 17,
              statute: '2913.02',
              degree: 'M1',
              outcome: 'convicted',
              missing_facts: [
                {
                  field: 'victim_under_13',
                  prompt: 'Unknown.',
                  citation: 'R.C. 2953.32(A)(1)(d)',
                },
              ],
              default: {
                charge_id: 17,
                scenario: 'default',
                seal: remedy('seal', 'needs_review'),
                expunge: remedy('expunge', 'needs_review'),
              },
            },
          ],
        })}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'No' }))
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/value is required/i)
    })
  })

  it('shows an empty state when the client has no charges', () => {
    render(
      <EligibilityPanel
        payload={payload({
          charges: [],
          summary: { likely_eligible: 0, likely_ineligible: 0, needs_review: 0 },
        })}
      />,
    )
    expect(screen.getByText(/no charges stored/i)).toBeInTheDocument()
  })

  it('warns when the record holds a case naming somebody else', () => {
    render(
      <EligibilityPanel
        payload={payload({
          name_conflicts: [{ case_number: 'B 2', docket_name: 'BOB OTHERPERSON' }],
        })}
      />,
    )
    expect(screen.getByText(/may hold another person/i)).toBeInTheDocument()
    expect(screen.getByText(/B 2 names BOB OTHERPERSON/)).toBeInTheDocument()
  })

  it('says when one prosecution under two numbers was counted once', () => {
    render(
      <EligibilityPanel
        payload={payload({
          counted_once: [{ case_number: 'B 1', same_as: '/17/CRA/1' }],
        })}
      />,
    )
    expect(screen.getByText(/B 1 and \/17\/CRA\/1 are the same prosecution/)).toBeInTheDocument()
  })
})
