import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import DecisionLogicModal from '../../../src/pages/processing/DecisionLogicModal.jsx'

vi.mock('../../../src/api/processing.js', () => ({
  saveEligibilityOverride: vi.fn(),
  clearEligibilityOverride: vi.fn(),
}))

import {
  clearEligibilityOverride,
  saveEligibilityOverride,
} from '../../../src/api/processing.js'

beforeEach(() => {
  saveEligibilityOverride.mockReset()
  clearEligibilityOverride.mockReset()
})

function condition(overrides = {}) {
  return {
    code: 'felony_degree_excluded',
    status: 'passed',
    citation: 'R.C. 2953.32(A)(1)(f)',
    description: 'First- and second-degree felonies cannot be sealed or expunged.',
    detail: 'This exclusion does not apply to this charge.',
    phase: 'exclusion',
    ...overrides,
  }
}

function baseResult(overrides = {}) {
  return {
    remedy: 'seal',
    outcome: 'likely_eligible',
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
      condition(),
      condition({
        code: 'waiting_period_elapsed',
        status: 'passed',
        phase: 'waiting_period',
        description: 'The statutory waiting period for this remedy has elapsed.',
        detail: 'The waiting period has elapsed.',
        citation: 'R.C. 2953.32(B)(1)',
      }),
    ],
    ...overrides,
  }
}

function entry(overrides = {}) {
  return {
    charge_id: 11,
    statute: '2913.02',
    degree: 'M1',
    outcome: 'convicted',
    facts_used: [
      { label: 'Disposition', value: 'convicted' },
      { label: 'Degree', value: 'M1', citation: 'R.C. 2953.32(A)(1), (B)(1)' },
    ],
    missing_facts: [],
    ...overrides,
  }
}

describe('DecisionLogicModal', () => {
  it('renders nothing when closed', () => {
    const { container } = render(
      <DecisionLogicModal open={false} onClose={() => {}} entry={entry()} result={baseResult()} remedyKey="seal" />,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('shows charge identity, outcome, explanation, and decision path', () => {
    render(
      <DecisionLogicModal
        open
        onClose={() => {}}
        entry={entry()}
        result={baseResult()}
        remedyKey="seal"
      />,
    )
    expect(screen.getByRole('dialog', { name: /decision logic/i })).toBeInTheDocument()
    expect(screen.getByText(/Charge 11/)).toBeInTheDocument()
    expect(screen.getByText(/R\.C\. 2913\.02/)).toBeInTheDocument()
    expect(screen.getByText('Sealing', { selector: 'strong' })).toBeInTheDocument()
    expect(screen.getAllByText('No statutory bar').length).toBeGreaterThan(0)
    expect(
      screen.getAllByText(/no modeled statutory bar for sealing/i).length,
    ).toBeGreaterThan(0)
    expect(screen.getByRole('list', { name: /decision path/i })).toBeInTheDocument()
    expect(screen.getByText('Statutory exclusions')).toBeInTheDocument()
    expect(screen.getByText('Waiting period')).toBeInTheDocument()
    expect(screen.getByText('Automatic determination')).toBeInTheDocument()
    expect(screen.getAllByText('Passed').length).toBeGreaterThan(0)
    expect(screen.getByText('Disposition')).toBeInTheDocument()
    expect(screen.getByText('convicted')).toBeInTheDocument()
  })

  it('marks the stopping step and distinguishes condition statuses', () => {
    render(
      <DecisionLogicModal
        open
        onClose={() => {}}
        entry={entry()}
        remedyKey="expunge"
        result={baseResult({
          outcome: 'likely_ineligible',
          explanation:
            'This charge was determined ineligible for expungement because one or more statutory exclusion conditions were satisfied.',
          conditions: [
            condition({
              status: 'failed',
              code: 'traffic_excluded',
              phase: 'exclusion',
              description: 'Traffic chapter exclusion applies.',
            }),
            condition({
              status: 'unknown',
              code: 'under_13_excluded',
              phase: 'exclusion',
              description: 'Victim-under-13 exclusion is unresolved.',
            }),
            condition({
              status: 'not_applicable',
              code: 'sealing_only_category',
              phase: 'sealing_only',
              description: 'Does not apply to sealing.',
            }),
          ],
        })}
      />,
    )
    // Scoped to the path: anything that did not pass is deliberately repeated
    // in the overview above it, so an unscoped query now matches twice.
    const path = within(screen.getByRole('region', { name: /decision path/i }))
    expect(screen.getByText('Stopped here')).toBeInTheDocument()
    expect(path.getByText('Not satisfied')).toBeInTheDocument()
    expect(path.getByText('Could not evaluate')).toBeInTheDocument()
    expect(screen.getAllByText(/does not apply/i).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Statutory bar').length).toBeGreaterThan(0)
  })

  it('leaves a stopped step expanded and folds the steps that cleared', () => {
    const { container } = render(
      <DecisionLogicModal
        open
        onClose={() => {}}
        entry={entry()}
        remedyKey="seal"
        result={baseResult({
          outcome: 'likely_ineligible',
          conditions: [
            condition({
              code: 'traffic_excluded',
              status: 'failed',
              phase: 'exclusion',
              description: 'Traffic chapter exclusion applies.',
            }),
            condition({
              code: 'waiting_period_elapsed',
              status: 'passed',
              phase: 'waiting_period',
              description: 'The statutory waiting period has elapsed.',
            }),
          ],
        })}
      />,
    )
    const folds = [...container.querySelectorAll('details.path-step-fold')]
    expect(folds).toHaveLength(2)
    expect(folds[0].open).toBe(true) // statutory exclusions — stopped here
    expect(folds[1].open).toBe(false) // waiting period — cleared

    // Collapsed is not hidden: the cleared step still states its outcome.
    expect(folds[1]).toHaveTextContent('Waiting period')
    expect(folds[1]).toHaveTextContent('Cleared')

    // The path section itself opens when something did not pass.
    expect(container.querySelector('details.decision-fold').open).toBe(true)
  })

  it('folds every step when nothing stopped the determination', () => {
    const { container } = render(
      <DecisionLogicModal
        open
        onClose={() => {}}
        entry={entry()}
        remedyKey="seal"
        result={baseResult()}
      />,
    )
    const folds = [...container.querySelectorAll('details.path-step-fold')]
    expect(folds).toHaveLength(2)
    expect(folds.some((fold) => fold.open)).toBe(false)

    // Each collapsed step still carries its phase, verdict and one-line reason.
    expect(folds[0]).toHaveTextContent('Statutory exclusions')
    expect(folds[0]).toHaveTextContent('Cleared')
    expect(folds[0]).toHaveTextContent(/modeled exclusion checks cleared/i)

    // With nothing to check, the whole path section starts folded away.
    const sections = [...container.querySelectorAll('details.decision-fold')]
    expect(sections.every((section) => section.open)).toBe(false)
  })

  it('keeps the facts snapshot behind a fold', () => {
    const { container } = render(
      <DecisionLogicModal
        open
        onClose={() => {}}
        entry={entry()}
        remedyKey="seal"
        result={baseResult()}
      />,
    )
    const facts = container.querySelector('#decision-facts-heading').closest('details')
    expect(facts.open).toBe(false)
    expect(facts).toHaveTextContent('2 facts')
    // Folded, not dropped — the values are still in the document.
    expect(screen.getByText('Disposition')).toBeInTheDocument()
    expect(screen.getByText('convicted')).toBeInTheDocument()
  })

  it('lists everything that did not pass above the decision path', () => {
    render(
      <DecisionLogicModal
        open
        onClose={() => {}}
        entry={entry()}
        remedyKey="seal"
        result={baseResult({
          outcome: 'likely_ineligible',
          conditions: [
            condition({
              code: 'traffic_excluded',
              status: 'failed',
              phase: 'exclusion',
              description: 'Traffic chapter exclusion applies.',
            }),
            condition({
              code: 'under_13_excluded',
              status: 'unknown',
              phase: 'exclusion',
              description: 'Victim-under-13 exclusion is unresolved.',
            }),
            condition({
              code: 'waiting_period_elapsed',
              status: 'passed',
              phase: 'waiting_period',
              description: 'The statutory waiting period has elapsed.',
            }),
          ],
        })}
      />,
    )
    const overview = within(screen.getByRole('region', { name: /did not pass/i }))
    expect(screen.getByText('Did not pass (2)')).toBeInTheDocument()
    expect(overview.getByText('Traffic chapter exclusion applies.')).toBeInTheDocument()
    // Unknown counts as not passing: a rule nobody could evaluate is not cleared.
    expect(overview.getByText('Victim-under-13 exclusion is unresolved.')).toBeInTheDocument()
    expect(
      overview.queryByText('The statutory waiting period has elapsed.'),
    ).toBeNull()
  })

  it('omits the overview when every check passed', () => {
    render(
      <DecisionLogicModal
        open
        onClose={() => {}}
        entry={entry()}
        remedyKey="seal"
        result={baseResult()}
      />,
    )
    expect(screen.queryByRole('region', { name: /did not pass/i })).toBeNull()
  })

  it('shows not-yet-eligible when ineligible with an earliest date', () => {
    render(
      <DecisionLogicModal
        open
        onClose={() => {}}
        entry={entry()}
        remedyKey="seal"
        result={baseResult({
          outcome: 'likely_ineligible',
          earliest_date: '2027-01-01',
          explanation: 'This charge is not yet eligible for sealing because the waiting-period condition was not satisfied.',
          conditions: [
            condition({
              code: 'waiting_period_not_elapsed',
              status: 'failed',
              phase: 'waiting_period',
              description: 'The statutory waiting period for this remedy has not elapsed.',
            }),
          ],
        })}
      />,
    )
    expect(screen.getAllByText('Not yet eligible').length).toBeGreaterThan(0)
    expect(screen.getAllByText('2027-01-01').length).toBeGreaterThan(0)
  })

  it('lists unresolved information separately from failed conditions', () => {
    render(
      <DecisionLogicModal
        open
        onClose={() => {}}
        entry={entry({
          missing_facts: [
            {
              field: 'victim_under_13',
              prompt: 'Unknown whether the offence circumstances involved a victim under 13.',
              citation: 'R.C. 2953.32(A)(1)(d)',
            },
          ],
        })}
        remedyKey="seal"
        result={baseResult({ outcome: 'needs_review', explanation: 'Eligibility for sealing could not be determined.' })}
      />,
    )
    expect(screen.getByText('Unresolved information')).toBeInTheDocument()
    expect(
      screen.getByText(/outstanding inputs, not failed statutory conditions/i),
    ).toBeInTheDocument()
  })

  it('closes on Escape and Close button', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const { rerender } = render(
      <DecisionLogicModal
        open
        onClose={onClose}
        entry={entry()}
        result={baseResult()}
        remedyKey="seal"
      />,
    )
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalled()

    onClose.mockClear()
    rerender(
      <DecisionLogicModal
        open
        onClose={onClose}
        entry={entry()}
        result={baseResult()}
        remedyKey="seal"
      />,
    )
    await user.click(screen.getByRole('button', { name: /^close$/i }))
    expect(onClose).toHaveBeenCalled()
  })

  it('will not let an unattributed override be started', async () => {
    render(
      <DecisionLogicModal
        open
        onClose={() => {}}
        entry={entry()}
        result={baseResult()}
        remedyKey="seal"
        scenarioKey="default"
        allowOverride
        overriddenBy=""
      />,
    )
    expect(
      screen.getByRole('button', { name: /override automatic result/i }),
    ).toBeDisabled()
    expect(screen.getByText(/sign in before overriding/i)).toBeInTheDocument()
    expect(saveEligibilityOverride).not.toHaveBeenCalled()
  })

  it('sends the signed-in reviewer when clearing an override', async () => {
    const user = userEvent.setup()
    clearEligibilityOverride.mockResolvedValue({ charges: [] })
    render(
      <DecisionLogicModal
        open
        onClose={() => {}}
        entry={entry()}
        remedyKey="seal"
        scenarioKey="default"
        allowOverride
        overriddenBy="counsel@ohiojpc.org"
        result={baseResult({
          override: {
            active: true,
            overridden_outcome: 'likely_ineligible',
            reason: 'Attorney found an unmodeled bar.',
            overridden_by: 'counsel@ohiojpc.org',
            engine_outcome_at_override: 'likely_eligible',
            stale: false,
          },
        })}
      />,
    )
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await user.click(screen.getByRole('button', { name: /remove override/i }))
    await waitFor(() =>
      expect(clearEligibilityOverride).toHaveBeenCalledWith(
        expect.objectContaining({ overriddenBy: 'counsel@ohiojpc.org' }),
      ),
    )
    window.confirm.mockRestore()
  })

  it('saves and displays a lawyer override', async () => {
    const user = userEvent.setup()
    const onOverrideSaved = vi.fn()
    const refreshed = {
      charges: [
        {
          charge_id: 11,
          default: {
            seal: {
              ...baseResult(),
              effective_outcome: 'likely_ineligible',
              override: {
                active: true,
                overridden_outcome: 'likely_ineligible',
                reason: 'Attorney found an unmodeled bar.',
                overridden_by: 'Counsel',
                overridden_at: '2026-11-21T12:00:00',
                engine_outcome_at_override: 'likely_eligible',
                stale: false,
              },
            },
          },
        },
      ],
    }
    saveEligibilityOverride.mockResolvedValue(refreshed)

    const { rerender } = render(
      <DecisionLogicModal
        open
        onClose={() => {}}
        entry={entry()}
        result={baseResult()}
        remedyKey="seal"
        scenarioKey="default"
        allowOverride
        overriddenBy="counsel@ohiojpc.org"
        onOverrideSaved={onOverrideSaved}
      />,
    )

    await user.click(screen.getByRole('button', { name: /override automatic result/i }))
    await user.selectOptions(screen.getByLabelText(/manual outcome/i), 'likely_ineligible')
    await user.type(
      screen.getByLabelText(/explanation/i),
      'Attorney found an unmodeled bar.',
    )
    await user.click(screen.getByRole('button', { name: /save override/i }))

    await waitFor(() => expect(onOverrideSaved).toHaveBeenCalledWith(refreshed))
    expect(saveEligibilityOverride).toHaveBeenCalledWith(
      expect.objectContaining({
        chargeId: 11,
        remedy: 'seal',
        overriddenOutcome: 'likely_ineligible',
        overriddenBy: 'counsel@ohiojpc.org',
      }),
    )

    rerender(
      <DecisionLogicModal
        open
        onClose={() => {}}
        entry={entry()}
        remedyKey="seal"
        scenarioKey="default"
        allowOverride
        overriddenBy="counsel@ohiojpc.org"
        onOverrideSaved={onOverrideSaved}
        result={{
          ...baseResult(),
          effective_outcome: 'likely_ineligible',
          override: {
            active: true,
            overridden_outcome: 'likely_ineligible',
            reason: 'Attorney found an unmodeled bar.',
            overridden_by: 'Counsel',
            overridden_at: '2026-11-21T12:00:00',
            engine_outcome_at_override: 'likely_eligible',
            stale: false,
          },
        }}
      />,
    )
    expect(screen.getByText('Manually overridden')).toBeInTheDocument()
    expect(screen.getByText(/Attorney found an unmodeled bar/)).toBeInTheDocument()
    expect(screen.getByText(/Automatic was/i)).toBeInTheDocument()
    expect(clearEligibilityOverride).not.toHaveBeenCalled()
  })

  it('shows automatic outcome only when no override exists', () => {
    render(
      <DecisionLogicModal
        open
        onClose={() => {}}
        entry={entry()}
        result={baseResult()}
        remedyKey="seal"
        allowOverride
        overriddenBy="counsel@ohiojpc.org"
      />,
    )
    expect(screen.getByText('Automatic')).toBeInTheDocument()
    expect(screen.queryByText('Manually overridden')).not.toBeInTheDocument()
    expect(screen.getByText(/No manual override is saved/i)).toBeInTheDocument()
  })

  it('shows an error when saving an override fails', async () => {
    const user = userEvent.setup()
    saveEligibilityOverride.mockRejectedValue(new Error('Server unavailable'))

    render(
      <DecisionLogicModal
        open
        onClose={() => {}}
        entry={entry()}
        result={baseResult()}
        remedyKey="seal"
        allowOverride
        overriddenBy="counsel@ohiojpc.org"
      />,
    )
    await user.click(screen.getByRole('button', { name: /override automatic result/i }))
    await user.type(screen.getByLabelText(/explanation/i), 'Need a different outcome.')
    await user.click(screen.getByRole('button', { name: /save override/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/Server unavailable/)
  })

  it('updates when a different charge or remedy is passed in', () => {
    const { rerender } = render(
      <DecisionLogicModal
        open
        onClose={() => {}}
        entry={entry({ charge_id: 11, statute: '2913.02' })}
        result={baseResult()}
        remedyKey="seal"
      />,
    )
    expect(screen.getByText(/Charge 11/)).toBeInTheDocument()
    expect(screen.getByText('Sealing', { selector: 'strong' })).toBeInTheDocument()

    rerender(
      <DecisionLogicModal
        open
        onClose={() => {}}
        entry={entry({ charge_id: 22, statute: '2919.25' })}
        result={baseResult({
          remedy: 'expunge',
          outcome: 'likely_ineligible',
          explanation: 'This charge was determined ineligible for expungement.',
          conditions: [condition({ status: 'failed' })],
        })}
        remedyKey="expunge"
      />,
    )
    expect(screen.getByText(/Charge 22/)).toBeInTheDocument()
    expect(screen.getByText(/R\.C\. 2919\.25/)).toBeInTheDocument()
    expect(screen.getByText('Expungement', { selector: 'strong' })).toBeInTheDocument()
    expect(screen.getAllByText('Statutory bar').length).toBeGreaterThan(0)
  })
})
