import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import FileDropzone from '../../../src/pages/upload/FileDropzone.jsx'
import { xlsxFile } from '../../fixtures.js'

function renderDropzone() {
  const onFileSelected = vi.fn()
  const onInvalidFile = vi.fn()
  const { container } = render(
    <FileDropzone onFileSelected={onFileSelected} onInvalidFile={onInvalidFile} />,
  )
  const input = container.querySelector('input[type="file"]')
  const dropzone = screen.getByRole('button', { name: /drag and drop/i })
  return { onFileSelected, onInvalidFile, input, dropzone }
}

describe('FileDropzone', () => {
  it('only offers .xlsx files in the file picker', () => {
    const { input } = renderDropzone()
    expect(input).toHaveAttribute('accept', '.xlsx')
  })

  it('accepts a picked .xlsx file', async () => {
    const { input, onFileSelected, onInvalidFile } = renderDropzone()
    const file = xlsxFile()

    await userEvent.upload(input, file)

    expect(onFileSelected).toHaveBeenCalledWith(file)
    expect(onInvalidFile).not.toHaveBeenCalled()
  })

  it('accepts an upper-case .XLSX extension', async () => {
    const { input, onFileSelected } = renderDropzone()
    const file = xlsxFile('CLIENT.XLSX')

    await userEvent.upload(input, file)

    expect(onFileSelected).toHaveBeenCalledWith(file)
  })

  it('rejects a .csv file with a message (backend only accepts .xlsx)', () => {
    const { input, onFileSelected, onInvalidFile } = renderDropzone()
    const file = new File(['a,b'], 'client.csv', { type: 'text/csv' })

    // fireEvent bypasses the accept filter, like a user picking "All files"
    fireEvent.change(input, { target: { files: [file] } })

    expect(onFileSelected).not.toHaveBeenCalled()
    expect(onInvalidFile).toHaveBeenCalledWith(expect.stringContaining('"client.csv"'))
  })

  it('accepts a dropped .xlsx file', () => {
    const { dropzone, onFileSelected } = renderDropzone()
    const file = xlsxFile()

    fireEvent.drop(dropzone, { dataTransfer: { files: [file] } })

    expect(onFileSelected).toHaveBeenCalledWith(file)
  })

  it('rejects a dropped file with the wrong extension', () => {
    const { dropzone, onInvalidFile } = renderDropzone()

    fireEvent.drop(dropzone, { dataTransfer: { files: [new File(['x'], 'notes.pdf')] } })

    expect(onInvalidFile).toHaveBeenCalledTimes(1)
  })

  it('highlights while a file is dragged over it', () => {
    const { dropzone } = renderDropzone()

    fireEvent.dragOver(dropzone)
    expect(dropzone).toHaveClass('dropzone--active')

    fireEvent.dragLeave(dropzone)
    expect(dropzone).not.toHaveClass('dropzone--active')
  })

  it('opens the file picker with the keyboard', async () => {
    const { input, dropzone } = renderDropzone()
    const clickSpy = vi.spyOn(input, 'click')

    dropzone.focus()
    await userEvent.keyboard('{Enter}')

    expect(clickSpy).toHaveBeenCalled()
  })
})
