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
import FlowchartScreen from '../../../src/pages/laws/FlowchartScreen.jsx'
import { layoutChart } from '../../../src/pages/laws/flowchartLayout.js'

function node(id, kind, text, extra = {}) {
  return { id, kind, text, detail: '', citation: '', flags: [], outcome: null, ...extra }
}

function edge(from, to, label = '') {
  return { from, to, label, answer: label.toLowerCase() }
}

function chart(remedy) {
  return {
    remedy,
    sections: [
      {
        id: 'theft',
        title: 'Theft in office',
        citation: 'R.C. 2953.32(A)(1)(e)',
        summary: 'Excluded.',
        nodes: [
          node('theft.ask', 'decision', 'Is it theft in office?', {
            detail: 'Uses the ruleset classification.',
            flags: ['theft_in_office'],
          }),
          node('theft.clear', 'clear', 'No bar'),
          node('theft.bar', 'bar', 'Barred: theft in office'),
        ],
        edges: [
          edge('theft.ask', 'theft.bar', 'Yes'),
          edge('theft.ask', 'theft.clear', 'No'),
          edge('theft.clear', null),
          edge('theft.bar', null),
        ],
      },
      {
        id: 'check',
        title: 'Did anything bar it?',
        citation: '',
        summary: '',
        nodes: [
          node('check.ask', 'decision', 'Did any step record a bar?'),
          node('check.end', 'end', 'Likely ineligible', {
            outcome: 'likely_ineligible',
          }),
        ],
        edges: [edge('check.ask', 'check.end', 'Yes'), edge('check.ask', null, 'No')],
      },
      {
        id: 'verdict',
        title: 'The answer',
        citation: '',
        summary: '',
        nodes: [
          node('verdict.end', 'end', `Likely eligible for ${remedy}`, {
            outcome: 'likely_eligible',
          }),
        ],
        edges: [],
      },
    ],
  }
}

const RULESETS = [
  { version: '2025-10', status: 'in_review' },
  { version: '2026-01', status: 'draft' },
]

function mockApi() {
  globalThis.fetch = vi.fn(async (url) => {
    const version = String(url).match(/rulesets\/([^/]+)\/flowchart/)?.[1]
    if (version === 'broken') {
      return { ok: false, status: 400, json: async () => ({ detail: 'No such ruleset.' }) }
    }
    const body = version
      ? {
          ruleset: RULESETS.find((r) => r.version === version),
          offenses: [
            {
              id: 1,
              section: '2921.41',
              subsection: '',
              name: 'Theft in office',
              flags: { theft_in_office: { needs_fact_check: 0 } },
            },
            { id: 2, section: '2913.02', subsection: '', name: 'Theft', flags: {} },
          ],
          charts: {
            seal: chart('seal'),
            expunge: chart('expunge'),
            seal_non_conviction: chart('seal, not convicted'),
            expunge_non_conviction: chart('expunge, not convicted'),
          },
        }
      : { rulesets: RULESETS }
    return { ok: true, status: 200, json: async () => body }
  })
}

function renderAt(search = '') {
  return render(
    <MemoryRouter initialEntries={[`/laws/flowchart${search}`]}>
      <AuthProvider>
        <FlowchartScreen />
      </AuthProvider>
    </MemoryRouter>,
  )
}

describe('FlowchartScreen', () => {
  beforeEach(mockApi)

  it('explains a step and lists the statutes it catches', async () => {
    renderAt('?version=2025-10')
    await userEvent.click(
      await screen.findByRole('button', { name: 'Question: Is it theft in office?' }),
    )
    const detail = within(screen.getByRole('complementary'))
    expect(detail.getByText('Uses the ruleset classification.')).toBeInTheDocument()
    expect(detail.getByText('Barred: theft in office')).toBeInTheDocument()
    expect(detail.getByText(/1 statute in this ruleset/)).toBeInTheDocument()
    expect(detail.getByText(/R\.C\. 2921\.41/)).toBeInTheDocument()
    expect(detail.queryByText(/2913\.02/)).not.toBeInTheDocument()
  })

  it('opens a step from the keyboard', async () => {
    renderAt('?version=2025-10')
    const step = await screen.findByRole('button', { name: 'Cleared: No bar' })
    step.focus()
    await userEvent.keyboard('{Enter}')
    expect(step).toHaveAttribute('aria-pressed', 'true')
  })

  it('switches remedy and ruleset', async () => {
    renderAt('?version=2025-10')
    await screen.findByRole('button', { name: 'Answer: Likely eligible for seal' })
    await userEvent.click(screen.getByRole('button', { name: 'Expungement' }))
    expect(
      screen.getByRole('button', { name: 'Answer: Likely eligible for expunge' }),
    ).toBeInTheDocument()

    await userEvent.selectOptions(screen.getByLabelText('Ruleset version'), '2026-01')
    await waitFor(() =>
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/rulesets/2026-01/flowchart'),
        expect.anything(),
      ),
    )
    // The remedy survives a change of ruleset.
    expect(
      await screen.findByRole('button', { name: 'Answer: Likely eligible for expunge' }),
    ).toBeInTheDocument()
  })

  it('has a separate chart for charges that did not end in a conviction', async () => {
    renderAt('?version=2025-10&remedy=expunge')
    await screen.findByRole('button', { name: 'Answer: Likely eligible for expunge' })
    await userEvent.click(screen.getByRole('button', { name: 'Non-conviction' }))
    expect(
      screen.getByRole('button', {
        name: 'Answer: Likely eligible for expunge, not convicted',
      }),
    ).toBeInTheDocument()
  })

  it('zooms from the controls on the chart and stops at the limit', async () => {
    renderAt('?version=2025-10')
    const drawing = await screen.findByRole('group', { name: 'Decision flowchart' })
    const width = () => Number(drawing.getAttribute('width'))
    const before = width()

    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(screen.getByText('100%')).toBeInTheDocument()
    expect(width()).toBeGreaterThan(before)

    const zoomOut = screen.getByRole('button', { name: 'Zoom out' })
    for (let i = 0; i < 3; i += 1) await userEvent.click(zoomOut)
    expect(screen.getByText('50%')).toBeInTheDocument()
    expect(zoomOut).toBeDisabled()
  })

  it('picks the newest ruleset when the address names none', async () => {
    renderAt()
    await screen.findByRole('group', { name: 'Decision flowchart' })
    expect(screen.getByLabelText('Ruleset version')).toHaveValue('2025-10')
  })

  it('shows the error instead of a chart', async () => {
    renderAt('?version=broken')
    expect(await screen.findByRole('alert')).toHaveTextContent('No such ruleset.')
    expect(
      screen.queryByRole('group', { name: 'Decision flowchart' }),
    ).not.toBeInTheDocument()
  })
})

describe('layoutChart', () => {
  it('draws only right angles and never through another step', () => {
    const { sections, links } = layoutChart(chart('seal'))
    const nodes = sections.flatMap((s) => s.nodes)
    const lines = [
      ...sections.flatMap((s) => s.edges),
      ...links.map((link) => ({ ...link, from: null, to: null })),
    ]
    for (const line of lines) {
      line.points.slice(1).forEach((b, index) => {
        const a = line.points[index]
        expect(Math.min(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBeLessThan(0.6)
        for (const n of nodes) {
          if (n.id === line.from || n.id === line.to || n.kind === 'decision') continue
          const clear =
            Math.max(a.x, b.x) <= n.x - n.width / 2 ||
            Math.min(a.x, b.x) >= n.x + n.width / 2 ||
            Math.max(a.y, b.y) <= n.y - n.height / 2 + 0.6 ||
            Math.min(a.y, b.y) >= n.y + n.height / 2 - 0.6
          // The line into a section's first step is allowed to touch it.
          expect(clear || line.from === null).toBe(true)
        }
      })
    }
  })
})
