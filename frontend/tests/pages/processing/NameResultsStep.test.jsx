import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import NameResultsStep from '../../../src/pages/processing/NameResultsStep.jsx'

function listing(name, born, cases, index = '') {
  return {
    key: `${name}|${born || ''}|${index}`,
    name,
    date_of_birth: born,
    undated: !born,
    cases: cases.map(([case_number, court, filed_year]) => ({
      case_number, court, filed_year,
    })),
  }
}

const CRIMINAL = 'Common Pleas Criminal'
const GROUPS = [
  listing('SYNTH ALEX', '01/02/1980', [
    ['A 1500001', 'Common Pleas Civil', 2015],
    ['B 1000001', CRIMINAL, 2010],
  ]),
  listing('SYNTH ALEX', '09/09/1991', [['B 2200111', CRIMINAL, 2022]]),
  listing('SYNTH ALEX L', '01/02/1980', [['/17/CRA/1937', 'Municipal Criminal', 2017]]),
  listing('SYNTH ALEXIS', '01/02/1980', [['B 1900005', CRIMINAL, 2019]]),
  listing('SYNTH ALEX', null, [['B 1200007', CRIMINAL, 2012]], 4),
  listing('SYNTH ALEX', null, [['B 1300008', CRIMINAL, 2013]], 5),
  listing('SYNTH ALEX PLUMBING LLC', null, [['A 1100009', 'Common Pleas Civil', 2011]], 6),
]

function renderStep(props = {}) {
  const onChoose = vi.fn()
  render(
    <NameResultsStep
      query={{ first_name: 'ALEX', last_name: 'SYNTH' }}
      groups={GROUPS}
      onChoose={onChoose}
      onBack={vi.fn()}
      {...props}
    />,
    { wrapper: MemoryRouter },
  )
  return onChoose
}

const select = (label) => userEvent.click(screen.getByRole('button', { name: label }))
const ALEX_1980 = 'Select SYNTH ALEX, born 01/02/1980'
const box = (name) => screen.getByRole('checkbox', { name })

describe('choosing a person', () => {
  it('lists people, not cases, and tells namesakes apart by date of birth', () => {
    renderStep()

    // Seven listings, but the two undated SYNTH ALEX ones share a row.
    expect(screen.getAllByRole('button', { name: /^select/i })).toHaveLength(6)
    expect(screen.getByRole('button', { name: ALEX_1980 })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Select SYNTH ALEX, born 09/09/1991' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('B 1000001')).not.toBeInTheDocument()
    expect(screen.queryByText(/best match|most likely|recommended/i)).toBeNull()
  })

  it('filters a long list by name or date of birth', async () => {
    renderStep({
      groups: Array.from({ length: 12 }, (_, i) =>
        listing('SYNTH ALEX', `01/02/${1970 + i}`, [[`B ${i}`, CRIMINAL, 2010]]),
      ),
    })
    await userEvent.type(screen.getByLabelText(/filter by name/i), 'alex 1975')

    expect(screen.getAllByRole('button', { name: /^select/i })).toHaveLength(1)
    expect(screen.getByText('Showing 1 of 12')).toBeInTheDocument()
  })

  it('says so when a listing has no case to open', () => {
    renderStep({ groups: [...GROUPS, listing('SYNTH DANA', '03/04/1985', [])] })

    expect(screen.getByText(/1 more listing had no case number/i)).toBeInTheDocument()
    expect(screen.queryByText('SYNTH DANA')).not.toBeInTheDocument()
  })

  it('says plainly when nobody was found', () => {
    renderStep({ groups: [] })
    expect(screen.getByText(/nobody was found for ALEX SYNTH/i)).toBeInTheDocument()
  })
})

describe('confirming the person', () => {
  it('sends only that person, criminal cases first', async () => {
    const onChoose = renderStep()
    await select(ALEX_1980)
    await select('Confirm and validate 2 cases')

    expect(onChoose).toHaveBeenCalledWith({
      name: 'SYNTH ALEX',
      date_of_birth: '01/02/1980',
      case_numbers: ['B 1000001', 'A 1500001'],
    })
  })

  it('says one name and date can be two people, and lets a case be left out', async () => {
    const onChoose = renderStep()
    await select(ALEX_1980)

    expect(
      screen.getByText(/two people with the same name and date of birth/i),
    ).toBeInTheDocument()
    await userEvent.click(box(/A 1500001/))
    await select('Confirm and validate 1 case')

    expect(onChoose.mock.calls[0][0].case_numbers).toEqual(['B 1000001'])
  })

  it('offers other spellings and undated cases without including them', async () => {
    const onChoose = renderStep()
    await select(ALEX_1980)

    const other = box(/SYNTH ALEX L, same date of birth/)
    expect(other).not.toBeChecked()
    expect(box(/B 1200007/)).not.toBeChecked()
    // A different first name, and a different date, are other people.
    // A business's civil case is nobody's conviction.
    expect(screen.queryByText(/PLUMBING/)).not.toBeInTheDocument()
    expect(screen.queryByText(/ALEXIS/)).not.toBeInTheDocument()
    expect(screen.queryByText(/B 2200111/)).not.toBeInTheDocument()

    await userEvent.click(other)
    await userEvent.click(box(/B 1200007/))
    await select('Confirm and validate 4 cases')

    expect(onChoose.mock.calls[0][0].case_numbers).toEqual([
      'B 1000001', '/17/CRA/1937', 'B 1200007', 'A 1500001',
    ])
  })

  it('ticks nothing for somebody with no date of birth', async () => {
    renderStep()
    await select('Select SYNTH ALEX, no date of birth printed')

    for (const each of screen.getAllByRole('checkbox')) expect(each).not.toBeChecked()
    expect(screen.getByText(/could belong to different people/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^confirm/i })).toBeDisabled()
  })

  it('goes back to the list without keeping the choice', async () => {
    renderStep()
    await select(ALEX_1980)
    await select('Back to results')
    await select('Select SYNTH ALEX, born 09/09/1991')

    expect(screen.getByRole('button', { name: 'Confirm and validate 1 case' })).toBeEnabled()
    expect(within(screen.getByRole('main')).queryByText('B 1000001')).toBeNull()
  })
})
