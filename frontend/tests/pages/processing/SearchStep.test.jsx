import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import SearchStep from '../../../src/pages/processing/SearchStep.jsx'

function renderStep(props) {
  render(<MemoryRouter><SearchStep caseNumber="" setCaseNumber={() => {}} onSearch={() => {}} nameQuery={{}} setNameQuery={() => {}} onNameSearch={() => {}} {...props} /></MemoryRouter>)
}

describe('SearchStep', () => {
  it('offers name search', () => {
    renderStep()
    expect(screen.getByRole('button', { name: 'Search by name' })).toBeInTheDocument()
  })

  it('leaves name search out of Developer Mode, which never contacts the Clerk', () => {
    renderStep({ development: true })
    expect(screen.getByRole('button', { name: 'Search' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Search by name' })).not.toBeInTheDocument()
  })
})
