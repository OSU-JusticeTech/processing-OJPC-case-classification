import { useRef, useState } from 'react'

const ALLOWED_EXTENSIONS = ['.xlsx']

function hasAllowedExtension(name) {
  const lower = name.toLowerCase()
  return ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

export default function FileDropzone({ onFileSelected, onInvalidFile }) {
  const inputRef = useRef(null)
  const [isDragging, setIsDragging] = useState(false)

  function handleFile(file) {
    if (!file) return
    if (hasAllowedExtension(file.name)) {
      onFileSelected(file)
    } else {
      onInvalidFile(
        `"${file.name}" isn't a supported file. Please upload a CHS .xlsx workbook.`,
      )
    }
  }

  function handleDrop(e) {
    e.preventDefault()
    setIsDragging(false)
    handleFile(e.dataTransfer.files[0])
  }

  function handleInputChange(e) {
    handleFile(e.target.files[0])
    // Reset on each new file uploads
    e.target.value = ''
  }

  return (
    <div
      className={`dropzone${isDragging ? ' dropzone--active' : ''}`}
      role="button"
      tabIndex={0}
      onClick={() => inputRef.current.click()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          inputRef.current.click()
        }
      }}
      onDragOver={(e) => {
        e.preventDefault()
        setIsDragging(true)
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
    >
      <svg className="dropzone-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />
      </svg>
      <p className="dropzone-title">
        Drag and drop the eligibility spreadsheet, or click to browse
      </p>
      <p className="dropzone-subtitle">CHS .xlsx workbook</p>
      <input
        ref={inputRef}
        type="file"
        accept={ALLOWED_EXTENSIONS.join(',')}
        onChange={handleInputChange}
        hidden
      />
    </div>
  )
}
