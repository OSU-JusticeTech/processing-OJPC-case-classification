/**
 * What the engine actually determined, stated as such.
 *
 * The stored values (likely_eligible / likely_ineligible / needs_review) are
 * the evaluation_results.outcome enum and do not change. These are the labels
 * an attorney reads. "Likely eligible" both hedged and overclaimed: the engine
 * does not assess eligibility, it checks for a statutory bar and whether the
 * waiting period has run. Saying that plainly is more accurate and leaves the
 * determination where it belongs.
 */
export const OUTCOME_LABEL = {
  likely_eligible: 'No statutory bar',
  likely_ineligible: 'Statutory bar',
  needs_review: 'Review required',
  // Not an engine value: a rule this result uses is under review.
  on_hold: 'On hold',
}

/*
 * A pending waiting period and a permanent bar share the likely_ineligible
 * value, and calling both a statutory bar is wrong in the direction that does
 * damage: it reads as "can never apply" when the answer is "not yet". The
 * earliest date separates them, because the engine computes one only where
 * nothing bars the remedy outright. Mirrors outcome_label in processing/src/export/chs.py.
 */
export function outcomeLabel(outcome, earliestDate) {
  if (outcome === 'likely_ineligible' && earliestDate) return 'Not yet eligible'
  return OUTCOME_LABEL[outcome] || outcome
}

// Tiles count the raw outcome enum, so this one bucket holds both a permanent
// bar and a waiting period that has not run. The label has to cover both.
export const SUMMARY_LABEL = {
  likely_eligible: 'No statutory bar',
  likely_ineligible: 'Barred or not yet eligible',
  needs_review: 'Review required',
  on_hold: 'On hold, rule under review',
}
