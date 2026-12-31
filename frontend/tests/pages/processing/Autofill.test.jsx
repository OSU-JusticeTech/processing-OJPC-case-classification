import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import {
  fetchCourtDocumentPage,
  listCourtDocuments,
  readCourtDocument,
} from '../../../src/api/processing.js'
import ValidationStep from '../../../src/pages/processing/ValidationStep.jsx'

vi.mock('../../../src/api/processing.js', () => ({
  listCourtDocuments: vi.fn(),
  readCourtDocument: vi.fn(),
  fetchCourtDocumentPage: vi.fn(async () => new Blob(['png'])),
  fetchCourtDocumentBlob: vi.fn(),
}))

const BOX = { x0: 0.1, y0: 0.5, x1: 0.4, y1: 0.52 }

function charge(id, count, patch = {}) {
  return {
    id,
    count_number: count,
    raw_offense_text: 'THEFT',
    degree: null,
    outcome: 'convicted',
    disposition_raw: '',
    disposition_date: '2019-08-12',
    sentence: null,
    final_discharge_date: null,
    raw_statute_code: '2913-02A1',
    money_owed: null,
    notes: '',
    ...patch,
  }
}

function finding(field, value, patch = {}) {
  return {
    scope: 'charge',
    field,
    count_number: 1,
    value,
    only_if_blank: false,
    quote: value,
    page: 2,
    boxes: [BOX],
    ...patch,
  }
}

function setup({ charges = [charge(11, 1)], findings = [], history = [], plan = {} } = {}) {
  listCourtDocuments.mockResolvedValue({
    documents: [
      {
        doc_id: '7',
        document_type: 'Entry',
        title: 'JUDGMENT ENTRY: SENTENCE: INCARCERATION THE DEFENDANT IS TO PAY THE COURT COSTS.',
        available: true,
      },
    ],
    autofill: { doc_ids: ['7'], history_findings: history, can_read_scans: true, ...plan },
  })
  readCourtDocument.mockResolvedValue({ page_count: 3, unread_pages: 0, findings })
  const onConfirmed = vi.fn()
  render(
    <MemoryRouter>
      <ValidationStep
        caseRecord={{ id: 1, case_number: 'SYN-1', case_category: 'criminal', client: {}, charges }}
        busy={false}
        error={null}
        onBack={() => {}}
        onConfirmed={onConfirmed}
      />
    </MemoryRouter>,
  )
  return { onConfirmed, user: userEvent.setup() }
}

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:page')
  URL.revokeObjectURL = vi.fn()
})

describe('autofill from court documents', () => {
  it('fills a blank, shows where it came from when clicked, and confirms it', async () => {
    const { user } = setup({ findings: [finding('sentence', '3 Yrs')] })

    const input = await screen.findByDisplayValue('3 Yrs')
    expect(screen.getByText(/1 autofilled value needs checking/i)).toBeInTheDocument()

    await user.click(input)
    const mark = await screen.findByTestId('source-mark')
    expect(fetchCourtDocumentPage).toHaveBeenCalledWith('7', 2)
    // The docket's title is a paragraph; only what kind of entry it is helps.
    expect(screen.getByRole('toolbar')).toHaveTextContent('Count 1: Sentence Judgment entry1/1')
    expect(mark).toHaveStyle({ left: '10%', top: '50%' })

    await user.click(screen.getByRole('button', { name: 'Confirm Count 1: Sentence' }))
    expect(screen.queryByText(/needs checking/i)).not.toBeInTheDocument()
    expect(input).toHaveValue('3 Yrs')
  })

  it('will not go on to signing until every value is checked', async () => {
    const { user } = setup({ findings: [finding('sentence', '3 Yrs')] })
    const input = await screen.findByDisplayValue('3 Yrs')

    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(screen.getByRole('alert')).toHaveTextContent(/sign once every one is checked/i)
    expect(await screen.findByTestId('source-mark')).toBeInTheDocument()

    // Editing is a check too.
    await user.type(input, ' probation')
    expect(screen.queryByText(/needs checking/i)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('never replaces a value, and offers the one that differs', async () => {
    const { user } = setup({
      charges: [charge(11, 1, { degree: 'F4' })],
      findings: [
        finding('degree', 'F5'),
        // The same statute written another way is not a disagreement.
        finding('raw_statute_code', '2913.02(A)(1)'),
      ],
    })

    const use = await screen.findByRole('button', {
      name: 'Use F5 for Count 1: Degree',
    })
    expect(screen.getByText('Document says F5')).toBeInTheDocument()
    expect(screen.getByLabelText('Degree')).toHaveValue('F4')
    expect(screen.queryByText(/2913\.02\(A\)\(1\)/)).not.toBeInTheDocument()

    await user.click(use)
    expect(screen.getByLabelText('Degree')).toHaveValue('F5')
  })

  it('steps through the sources of a field like find-in-page', async () => {
    const { user } = setup({
      findings: [
        finding('degree', 'F5'),
        finding('degree', 'F4', { page: 3 }),
        finding('degree', 'F5', { page: 1 }),
      ],
    })
    const degree = await screen.findByLabelText('Degree')
    await waitFor(() => expect(degree).toHaveValue('F5'))
    expect(screen.getByText('Documents disagree')).toBeInTheDocument()

    await user.click(degree)
    expect(screen.getByText('1/3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Confirm Count 1: Degree' })).toBeInTheDocument()

    // The button under the field belongs to the source on screen.
    await user.click(screen.getByRole('button', { name: 'Next source' }))
    expect(screen.getByText('2/3')).toBeInTheDocument()
    expect(fetchCourtDocumentPage).toHaveBeenLastCalledWith('7', 3)
    expect(screen.queryByRole('button', { name: /^Confirm Count/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Use F4 for Count 1: Degree' }))
    expect(degree).toHaveValue('F4')
    expect(screen.getByText('Confirmed')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Previous source' }))
    await user.click(screen.getByRole('button', { name: 'Previous source' }))
    expect(screen.getByText('3/3')).toBeInTheDocument()
  })

  it('opens the source when a field is reached by keyboard', async () => {
    const { user } = setup({ findings: [finding('sentence', '3 Yrs')] })
    await screen.findByDisplayValue('3 Yrs')
    screen.getByLabelText('Disposition date').focus()
    await user.tab()
    expect(await screen.findByTestId('source-mark')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next source' })).toBeDisabled()
  })

  it('keeps each count to its own charge and ignores counts it does not have', async () => {
    setup({
      charges: [charge(11, 1), charge(12, 2)],
      findings: [
        finding('sentence', 'second', { count_number: 2 }),
        finding('sentence', 'ninth', { count_number: 9 }),
      ],
      history: [finding('sentence', 'unnumbered', { count_number: null })],
    })

    const input = await screen.findByDisplayValue('second')
    const editor = input.closest('.charge-editor')
    expect(within(editor).getByText('Count 2')).toBeInTheDocument()
    expect(screen.queryByDisplayValue('ninth')).not.toBeInTheDocument()
    expect(screen.queryByDisplayValue('unnumbered')).not.toBeInTheDocument()
  })

  it('shows the case history row when that is the source', async () => {
    const { user } = setup({
      history: [
        finding('sentence', '30 DAYS', {
          count_number: null,
          history: { date: '08/12/2019', text: 'SENTENCED COUNT : THEFT\n30 DAYS' },
          boxes: undefined,
          page: undefined,
        }),
      ],
    })

    await user.click(await screen.findByDisplayValue('30 DAYS'))
    expect(screen.getByText('30 DAYS', { selector: 'mark' })).toBeInTheDocument()
  })

  it('says so when a document or scans in general cannot be read', async () => {
    setup({ plan: { can_read_scans: false } })
    readCourtDocument.mockRejectedValue(new Error('It is in their queue.'))

    expect(await screen.findByText(/can.t be read on this computer/i)).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByText(/It is in their queue/)).toBeInTheDocument(),
    )
  })
})
