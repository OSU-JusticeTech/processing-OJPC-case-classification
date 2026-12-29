/**
 * The warning shown when a case no longer matches the Clerk page it came
 * from -- charges that could not be read, a summary too thin to be a real
 * docket, a page filed under a different case number.
 *
 * Shared rather than written per screen on purpose. The warning used to
 * live only on the search result, so a reviewer who clicked Validate left
 * it behind on exactly the screens where they commit to the record. It is
 * the same warning wherever a case is shown, and it has to follow the case.
 */
export default function ParseWarning({ anomalies = [], className = '' }) {
  if (!anomalies || anomalies.length === 0) return null

  return (
    <div className={`banner banner--caution ${className}`.trim()} role="alert">
      <strong>This record may be incomplete.</strong>
      <ul className="banner-list">
        {anomalies.map((anomaly) => (
          <li key={anomaly}>{anomaly}</li>
        ))}
      </ul>
      <p>
        It was still saved, so nothing is lost. Check the case on the
        Clerk&rsquo;s own site before relying on what is shown here.
      </p>
    </div>
  )
}
