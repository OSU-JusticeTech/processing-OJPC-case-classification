import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import NameResultsStep from '../../../src/pages/processing/NameResultsStep.jsx'

// A real search for one name came back like this:
//   SYNTH ALEX       born 01/02/1980   70 rows, 92 cases
//   SYNTH ALEX L     born 01/02/1980   13 rows, 16 cases
//   SYNTH ALEX LEE   born 01/02/1980    1 row,   1 case
//   SYNTH ALEX       date not printed   9 rows, 10 cases
// Almost certainly one person, spelled three ways, some cases undated. So
// the task is not "pick a row" but "tick everything that is my client".

const GROUPS = [
  {
    key: 'SYNTH ALEX|01/02/1980|',
    name: 'SYNTH ALEX',
    date_of_birth: '01/02/1980',
    courts: ['Common Pleas Criminal'],
    case_numbers: ['B 1000001', 'B 1000002'],
    row_count: 2,
    undated: false,
    caution: 'Same name and date of birth. This can still be more than one person -- check the cases against what the client tells you.',
  },
  {
    key: 'SYNTH ALEX L|01/02/1980|',
    name: 'SYNTH ALEX L',
    date_of_birth: '01/02/1980',
    courts: ['Municipal Criminal/Traffic'],
    case_numbers: ['/17/CRA/1937'],
    row_count: 1,
    undated: false,
    caution: null,
  },
  {
    key: 'SYNTH ALEX||3',
    name: 'SYNTH ALEX',
    date_of_birth: null,
    courts: ['Common Pleas Criminal'],
    case_numbers: ['B 2200111'],
    row_count: 1,
    undated: true,
    caution: 'No date of birth is printed for this one. Check the case against what the client tells you.',
  },
]

function renderStep(props = {}) {
  const onChoose = vi.fn()
  render(
    <NameResultsStep
      query={{ first_name: 'ALEX', last_name: 'SYNTH' }}
      groups={GROUPS}
      anomalies={['13 of 97 results print no date of birth.']}
      resultCount={97}
      onChoose={onChoose}
      onBack={vi.fn()}
      {...props}
    />,
  )
  return onChoose
}

describe('NameResultsStep', () => {
  it('lists every spelling separately', () => {
    renderStep()

    expect(screen.getAllByText('SYNTH ALEX')).toHaveLength(2)
    expect(screen.getByText('SYNTH ALEX L')).toBeInTheDocument()
  })

  it('offers undated listings for picking too', () => {
    // A date of birth is often unknown; requiring one would break the
    // common case.
    renderStep()

    expect(screen.getByText(/born not printed/)).toBeInTheDocument()
    expect(screen.getAllByRole('checkbox')).toHaveLength(3)
    expect(screen.getAllByRole('checkbox').every((b) => !b.disabled)).toBe(true)
  })

  it('never pre-selects or ranks a listing', () => {
    renderStep()

    expect(screen.getAllByRole('checkbox').some((b) => b.checked)).toBe(false)
    expect(screen.queryByText(/best match|most likely|recommended/i)).toBeNull()
  })

  it('counts up the cases as listings are ticked', async () => {
    renderStep()
    const boxes = screen.getAllByRole('checkbox')

    await userEvent.click(boxes[0])
    expect(screen.getByText(/1 listing ticked · 2 cases/i)).toBeInTheDocument()

    await userEvent.click(boxes[1])
    expect(screen.getByText(/2 listings ticked · 3 cases/i)).toBeInTheDocument()
  })

  it('pulls several spellings onto one record', async () => {
    const onChoose = renderStep()
    const boxes = screen.getAllByRole('checkbox')

    await userEvent.click(boxes[0])
    await userEvent.click(boxes[1])
    await userEvent.click(boxes[2])
    await userEvent.click(
      screen.getByRole('button', { name: /pull 4 cases onto one record/i }),
    )

    expect(onChoose).toHaveBeenCalledWith({
      // The fullest spelling ticked is the one kept on the record.
      name: 'SYNTH ALEX L',
      // A date of birth from any ticked listing applies to all of them:
      // the reviewer has just said these are one person.
      date_of_birth: '01/02/1980',
      case_numbers: ['B 1000001', 'B 1000002', '/17/CRA/1937', 'B 2200111'],
    })
  })

  it('does not repeat a case that two listings share', async () => {
    const onChoose = renderStep({
      groups: [
        GROUPS[0],
        { ...GROUPS[1], case_numbers: ['B 1000001', '/17/CRA/1937'] },
      ],
    })

    for (const box of screen.getAllByRole('checkbox')) {
      await userEvent.click(box)
    }
    await userEvent.click(
      screen.getByRole('button', { name: /pull 3 cases onto one record/i }),
    )

    expect(onChoose.mock.calls[0][0].case_numbers).toEqual([
      'B 1000001',
      'B 1000002',
      '/17/CRA/1937',
    ])
  })

  it('cannot pull with nothing ticked', () => {
    renderStep()

    expect(screen.getByRole('button', { name: /pull 0 cases/i })).toBeDisabled()
  })

  it('warns that one listing can still be two people', () => {
    renderStep()

    expect(screen.getByText(/can still be more than one person/i)).toBeInTheDocument()
  })

  it('does not print hundreds of case numbers', () => {
    renderStep({
      groups: [
        {
          ...GROUPS[0],
          case_numbers: Array.from({ length: 40 }, (_, i) => `B ${1000 + i}`),
        },
      ],
    })

    expect(screen.getByText('B 1000')).toBeInTheDocument()
    expect(screen.queryByText('B 1039')).not.toBeInTheDocument()
    expect(screen.getByText(/and 32 more/i)).toBeInTheDocument()
  })

  it('does not claim anything was saved by searching', () => {
    renderStep()

    expect(screen.getByText(/nothing has been saved/i)).toBeInTheDocument()
  })

  it('says plainly when nothing was found', () => {
    renderStep({ groups: [], resultCount: 0, anomalies: [] })

    expect(screen.getByText(/nothing is filed under that name/i)).toBeInTheDocument()
  })
})
