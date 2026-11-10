// Amber warning icon for a missing value; screen readers hear "Missing"
export function MissingIcon() {
  return (
    <span className="missing-icon" title="Missing">
      <span aria-hidden="true">⚠</span>
      <span className="visually-hidden">Missing</span>
    </span>
  )
}

// A field's label, with the warning icon when it has no value. Missing fields never block downloads.
export default function FieldLabel({ htmlFor, missing, children, as: Tag = 'label' }) {
  return (
    <>
      {Tag === 'label' ? <label htmlFor={htmlFor}>{children}</label> : children}
      {missing && <MissingIcon />}
    </>
  )
}
