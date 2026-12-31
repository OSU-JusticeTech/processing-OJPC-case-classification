"""Ohio sealing / expungement rules for one conviction.

A 1:1 Python mirror of `scope OhioRecordEligibility` in
processing/src/decision_logic/ohio_record_eligibility.catala_en, which is the normative
legal spec. Every predicate below keeps the spec's name so the two can be read
side by side, and so a differential test can pin them together once the Catala
toolchain is available.

Three properties this module is built around:

1. Unknown is a third answer. Nothing here turns an unknown fact into False.
   An input that cannot be resolved yields NEEDS_REVIEW, never INELIGIBLE.
2. Waiting periods are data, not code. They come from the `waiting_periods`
   rows of the selected ruleset, so a statutory change is a data edit whose
   diff is the audit trail.
3. Every outcome carries cited reasons. The attorney makes the determination;
   this module has to show its work. See CLAUDE.md: the system advises.
"""

from __future__ import annotations

import calendar
from dataclasses import dataclass, field
from datetime import date
from enum import Enum
from typing import Any, Iterable, Optional

from .inputs import EligibilityInputs

# ---------------------------------------------------------------------------
# three-valued logic: None means "unknown", and it is contagious except where
# a known value already settles the question.
# ---------------------------------------------------------------------------


def or3(*values: Optional[bool]) -> Optional[bool]:
    """True if any is True; None if undecided; False only if all are False."""
    if any(v is True for v in values):
        return True
    if any(v is None for v in values):
        return None
    return False


def and3(*values: Optional[bool]) -> Optional[bool]:
    if any(v is False for v in values):
        return False
    if any(v is None for v in values):
        return None
    return True


def not3(value: Optional[bool]) -> Optional[bool]:
    return None if value is None else not value


class Outcome(str, Enum):
    """Matches evaluation_results.outcome in rules_schema.sql."""

    LIKELY_ELIGIBLE = "likely_eligible"
    LIKELY_INELIGIBLE = "likely_ineligible"
    NEEDS_REVIEW = "needs_review"


@dataclass(frozen=True)
class Reason:
    """One rule that fired, with the statute it came from."""

    code: str
    citation: str
    text: str
    decisive: bool = True

    def as_dict(self) -> dict[str, Any]:
        return {
            "code": self.code,
            "citation": self.citation,
            "text": self.text,
            "decisive": self.decisive,
        }


class ConditionStatus(str, Enum):
    """How one modeled condition resolved for this evaluation."""

    PASSED = "passed"
    FAILED = "failed"
    UNKNOWN = "unknown"
    NOT_APPLICABLE = "not_applicable"


@dataclass(frozen=True)
class Condition:
    """One condition the engine actually checked, for decision transparency."""

    code: str
    status: ConditionStatus
    citation: str
    description: str
    detail: str
    phase: str  # exclusion | sealing_only | waiting_period | grant_condition | scope

    def as_dict(self) -> dict[str, Any]:
        return {
            "code": self.code,
            "status": self.status.value,
            "citation": self.citation,
            "description": self.description,
            "detail": self.detail,
            "phase": self.phase,
        }


def _status_from_fired(fired: Optional[bool]) -> ConditionStatus:
    if fired is True:
        return ConditionStatus.FAILED
    if fired is False:
        return ConditionStatus.PASSED
    return ConditionStatus.UNKNOWN


def _exclusion_condition(
    code: str,
    fired: Optional[bool],
    citation: str,
    text: str,
    unknown_text: Optional[str],
) -> Condition:
    status = _status_from_fired(fired)
    if status is ConditionStatus.FAILED:
        detail = "This exclusion applies and bars the remedy."
    elif status is ConditionStatus.PASSED:
        detail = "This exclusion does not apply to this charge."
    else:
        detail = (
            unknown_text
            or "The available facts do not settle whether this exclusion applies."
        )
    return Condition(
        code=code,
        status=status,
        citation=citation,
        description=text,
        detail=detail,
        phase="exclusion",
    )


def _build_explanation(
    *,
    remedy: str,
    outcome: Outcome,
    conditions: list[Condition],
    reasons: list[Reason],
    earliest_date: Optional[date],
) -> str:
    """One attorney-facing paragraph derived from the same path as the outcome."""
    remedy_label = "sealing" if remedy == "seal" else "expungement"
    failed = [c for c in conditions if c.status is ConditionStatus.FAILED]
    unknown = [c for c in conditions if c.status is ConditionStatus.UNKNOWN]

    if any(c.code == "not_a_conviction" for c in conditions):
        return (
            f"Eligibility for {remedy_label} under R.C. 2953.32 could not be "
            "determined because this charge is not a conviction; sealing a "
            "non-conviction runs under a different section and is out of scope "
            "for this determination."
        )

    if outcome is Outcome.LIKELY_ELIGIBLE:
        return (
            f"This charge was determined to have no modeled statutory bar for "
            f"{remedy_label} because all applicable exclusion conditions were "
            "cleared and the waiting period has elapsed. Rehabilitation and the "
            "balance against the State's interest remain for the court; the "
            "attorney makes the final determination."
        )

    if outcome is Outcome.LIKELY_INELIGIBLE and earliest_date is not None:
        blocker = next(
            (c for c in failed if c.phase in ("waiting_period", "grant_condition")),
            failed[0] if failed else None,
        )
        if blocker and blocker.phase == "waiting_period":
            return (
                f"This charge is not yet eligible for {remedy_label} because the "
                f"waiting-period condition was not satisfied. The earliest date "
                f"computed by the engine is {earliest_date.isoformat()}."
            )
        if blocker:
            return (
                f"This charge was determined ineligible for {remedy_label} at this "
                f"time because a required condition was not satisfied "
                f"({blocker.description}). The earliest date shown is "
                f"{earliest_date.isoformat()}."
            )
        return (
            f"This charge is not yet eligible for {remedy_label}. The earliest "
            f"date computed by the engine is {earliest_date.isoformat()}."
        )

    if outcome is Outcome.LIKELY_INELIGIBLE:
        if failed:
            names = "; ".join(c.description for c in failed)
            return (
                f"This charge was determined ineligible for {remedy_label} because "
                f"one or more statutory exclusion conditions were satisfied: "
                f"{names}"
            )
        decisive = next((r for r in reasons if r.decisive), None)
        if decisive:
            return (
                f"This charge was determined ineligible for {remedy_label}: "
                f"{decisive.text}"
            )
        return f"This charge was determined ineligible for {remedy_label}."

    # needs_review
    if unknown:
        names = "; ".join(c.description for c in unknown[:3])
        more = "" if len(unknown) <= 3 else f" ({len(unknown) - 3} more)"
        return (
            f"Eligibility for {remedy_label} could not be determined because "
            f"required information is unresolved: {names}{more}."
        )
    if reasons:
        return (
            f"Eligibility for {remedy_label} requires review: {reasons[0].text}"
        )
    return f"Eligibility for {remedy_label} could not be determined from the available facts."


@dataclass
class RemedyResult:
    remedy: str
    outcome: Outcome
    reasons: list[Reason] = field(default_factory=list)
    earliest_date: Optional[date] = None
    waiting_period_citation: Optional[str] = None
    conditions: list[Condition] = field(default_factory=list)
    explanation: str = ""
    # (remedy, level) of every waiting period this result read. Not part of the
    # answer: it is how a questioned rule finds the results that depend on it.
    periods_used: frozenset[tuple[str, str]] = frozenset()

    def as_dict(self) -> dict[str, Any]:
        return {
            "remedy": self.remedy,
            "outcome": self.outcome.value,
            "reasons": [r.as_dict() for r in self.reasons],
            "earliest_date": self.earliest_date.isoformat() if self.earliest_date else None,
            "waiting_period_citation": self.waiting_period_citation,
            "conditions": [c.as_dict() for c in self.conditions],
            "explanation": self.explanation,
        }


@dataclass
class Determination:
    charge_id: int
    seal: RemedyResult
    expunge: RemedyResult
    scenario: str = "default"

    def as_dict(self) -> dict[str, Any]:
        return {
            "charge_id": self.charge_id,
            "scenario": self.scenario,
            "seal": self.seal.as_dict(),
            "expunge": self.expunge.as_dict(),
        }


# ---------------------------------------------------------------------------
# date arithmetic: mirrors Catala's Date.add_round_down
# ---------------------------------------------------------------------------


def add_months_round_down(start: date, months: int) -> date:
    """Add whole months, clamping to the last valid day of the target month.

    Catala's `Date.add_round_down` resolves an impossible day downward, so
    2024-01-31 + 1 month is 2024-02-29, not 2024-03-02. Python's stdlib has no
    month arithmetic, so this is spelled out.
    """
    total = (start.year * 12 + (start.month - 1)) + months
    year, month = divmod(total, 12)
    month += 1
    last_day = calendar.monthrange(year, month)[1]
    return date(year, month, min(start.day, last_day))


@dataclass(frozen=True)
class WaitingPeriod:
    """One `waiting_periods` row."""

    remedy: str
    level: str
    months: int
    measured_from: str = "discharge"
    citation: Optional[str] = None


class _PeriodLog(list):
    """Waiting periods that remember which of them were read."""

    def __init__(self, periods: Iterable[WaitingPeriod]):
        super().__init__(periods)
        self.used: set[tuple[str, str]] = set()


def _period(
    periods: Iterable[WaitingPeriod], remedy: str, level: str
) -> Optional[WaitingPeriod]:
    if isinstance(periods, _PeriodLog):
        periods.used.add((remedy, level))
    for period in periods:
        if period.remedy == remedy and period.level == level:
            return period
    return None


def _felony_expungement_offset(
    periods: Iterable[WaitingPeriod], level: str
) -> Optional[int]:
    """The "ten years" in R.C. 2953.32(B)(1)(b)(iii), in months.

    Derived from the configured pair rather than hardcoded, so the offset stays
    a property of the ruleset: for F4/F5 that is 132 - 12 = 120 months, and for
    F3 it is 156 - 36 = 120. If the statute changes either period, the offset
    follows from the data instead of needing a code change.
    """
    seal = _period(periods, "seal", level)
    expunge = _period(periods, "expunge", level)
    if seal is None or expunge is None:
        return None
    return expunge.months - seal.months


# ---------------------------------------------------------------------------
# exclusions — R.C. 2953.32(A)(1)
# ---------------------------------------------------------------------------


def _third_degree_felony_exclusion(
    inputs: EligibilityInputs,
) -> tuple[Optional[bool], str]:
    """R.C. 2953.32(A)(1)(h). Returns (fired, text).

    The provision reads:

        Convictions of a felony of the third degree if the offender has more
        than one other conviction of any felony or, if the person has exactly
        two convictions of a felony of the third degree, has more convictions
        in total than those two third degree felony convictions and two
        misdemeanor convictions.

    Its two clauses cannot both be applied literally, and OJPC has stated in
    writing that neither they nor other practitioners they have consulted know
    what to make of it. So this engine does not pick a reading. Where the two
    candidate readings of the first clause agree, it answers; where they
    diverge, it returns unknown and says why, leaving the call to the attorney.
    """
    if inputs.felony_degree != 3:
        return False, ""

    felonies = inputs.felony_count
    third_degree = inputs.third_degree_felony_count
    total = inputs.total_conviction_count
    if felonies is None or third_degree is None or total is None:
        return None, (
            "Conviction counts after the R.C. 2953.32(A)(3) counting rules "
            "have not been established, so the third-degree felony limit "
            "cannot be applied."
        )

    # Second clause: exactly two third-degree felonies, and more convictions in
    # total than those two plus two misdemeanours.
    if third_degree == 2 and total > 4:
        return True, (
            f"Exactly two third-degree felony convictions, and more "
            f"convictions in total ({total}) than those two plus two "
            f"misdemeanour convictions."
        )

    # First clause: "more than one other conviction of any felony".
    others = felonies - 1
    if others >= 2:
        return True, (
            f"The offender has more than one other felony conviction "
            f"({felonies} felony convictions in total after the "
            f"R.C. 2953.32(A)(3) counting rules)."
        )
    if others <= 0:
        return False, ""

    # others == 1: two felonies in total. The statutory language excludes only
    # where there is "more than one other" felony, which this does not meet;
    # the reading circulated in practice counts any two felonies of any degree.
    return None, (
        f"Two felony convictions in total after the R.C. 2953.32(A)(3) "
        f"counting rules. Read literally, R.C. 2953.32(A)(1)(h) excludes a "
        f"third-degree felony only where the offender has more than one "
        f"OTHER felony conviction, which this record does not meet. A broader "
        f"reading in circulation excludes once there are two felonies of any "
        f"degree. OJPC advises that the provision's two clauses cannot both be "
        f"read literally and that practitioners do not agree on its effect, so "
        f"this is left for attorney determination rather than decided here."
    )


def _exclusions(
    inputs: EligibilityInputs,
) -> list[tuple[str, Optional[bool], str, str, Optional[str]]]:
    """(code, fired, citation, text, unknown_text) for each modeled exclusion.

    `fired` is tri-state: None means the facts do not settle it. When a rule
    supplies `unknown_text`, that is reported verbatim instead of the generic
    "cannot determine" wrapper, so a genuinely unsettled provision can explain
    itself properly.
    """
    f_degree = inputs.felony_degree
    m_degree = inputs.misdemeanor_degree

    felony_degree_excluded = None if f_degree is None else f_degree in (1, 2)

    # (A)(1)(g) now reaches a municipal domestic-violence ordinance as well as
    # R.C. 2919.25 itself, at the law team's request. Either route can make this
    # a domestic-violence charge, so they combine under or3 and an unknown on
    # the municipal side keeps the whole exclusion unknown rather than
    # resolving it to "no bar".
    is_domestic_violence = or3(
        inputs.domestic_violence_statute,
        inputs.municipal_dv_similarity,
    )
    domestic_violence_degree_excluded = (
        None
        if m_degree is None
        else and3(is_domestic_violence, m_degree not in (3, 4))
    )

    f3_excluded, f3_text = _third_degree_felony_exclusion(inputs)

    # (A)(1)(b): a felony offence of violence is excluded
    # unless it is sexually oriented, in which case the registry branch governs.
    violence_excluded = and3(
        inputs.is_felony_offense_of_violence,
        not3(inputs.is_sexually_oriented_offense_under_rc_2950_01),
    )

    registry_sex_offense_excluded = and3(
        inputs.is_sexually_oriented_offense_under_rc_2950_01,
        inputs.applicant_subject_to_chapter_2950_requirements,
    )

    under_13_excluded = (
        False
        if inputs.is_nonsupport_statute
        else inputs.victim_under_13_in_offense_circumstances
    )

    # (A)(1)(a) catches the charge, but the law team's reading is that the bar
    # does not fire until the R.C. 2953.16(B) exception has been ruled out. So
    # the caught charge is combined with the exception rather than barred on its
    # own: ruled out (False) bars it, and both "the exception may apply" and
    # "nobody has checked" leave it unknown for an attorney to confirm.
    traffic_caught = or3(
        inputs.excluded_traffic_chapter,
        inputs.is_substantially_similar_municipal_ordinance,
    )
    traffic_excluded = and3(traffic_caught, inputs.traffic_exception_ruled_out)

    return [
        (
            "felony_degree_excluded",
            felony_degree_excluded,
            "R.C. 2953.32(A)(1)(f)",
            "First- and second-degree felonies cannot be sealed or expunged.",
            None,
        ),
        (
            "third_degree_felony_count_excluded",
            f3_excluded,
            "R.C. 2953.32(A)(1)(h); R.C. 2953.32(A)(3)",
            f3_text or "The third-degree felony limit does not apply.",
            f3_text or None,
        ),
        (
            "traffic_excluded",
            traffic_excluded,
            "R.C. 2953.32(A)(1)(a); R.C. 2953.16(B)",
            "Convictions under Chapters 4506, 4507, 4510, 4511 and 4549, and "
            "substantially similar municipal ordinances, are excluded once the "
            "R.C. 2953.16(B) exception is ruled out.",
            (
                "This charge falls under the (A)(1)(a) traffic chapters, but "
                "whether the R.C. 2953.16(B) exception applies has not been "
                "settled, so the bar cannot be recorded yet. An attorney "
                "confirms the exception."
            )
            if traffic_caught is not False
            else None,
        ),
        (
            "theft_in_office",
            inputs.theft_in_office,
            "R.C. 2953.32(A)(1)(e)",
            "Theft in office under R.C. 2921.41 is excluded.",
            "The statute code is not readable, so whether this is theft in "
            "office under R.C. 2921.41 cannot be determined.",
        ),
        (
            "violence_excluded",
            violence_excluded,
            "R.C. 2953.32(A)(1)(b); R.C. 2901.01",
            "A felony offence of violence is excluded.",
            None,
        ),
        (
            "registry_sex_offense_excluded",
            registry_sex_offense_excluded,
            "R.C. 2953.32(A)(1)(c); R.C. 2950.01",
            "A sexually oriented offence is excluded while the applicant is "
            "subject to Chapter 2950 registration requirements.",
            None,
        ),
        (
            "under_13_excluded",
            under_13_excluded,
            "R.C. 2953.32(A)(1)(d)",
            "Offences whose circumstances involved a victim under 13 are "
            "excluded, except non-support under R.C. 2919.21.",
            None,
        ),
        (
            "domestic_violence_degree_excluded",
            domestic_violence_degree_excluded,
            "R.C. 2953.32(A)(1)(g)",
            "Domestic violence under R.C. 2919.25, or under a substantially "
            "similar municipal ordinance, is excluded above a third- or "
            "fourth-degree misdemeanor.",
            (
                "The docket shows a municipal ordinance and whether it is "
                "substantially similar to R.C. 2919.25 has not been settled. "
                "An attorney reviews the similarity."
            )
            if is_domestic_violence is None and inputs.municipal_dv_similarity is None
            else None,
        ),
    ]


def _sealing_only_exception(inputs: EligibilityInputs) -> Optional[bool]:
    """R.C. 2953.32(A)(2): sealable but not expungeable."""
    # (A)(2)(a) is R.C. 2919.25 itself. Whether a municipal ordinance
    # substantially similar to it is also sealing-only is a question the law
    # team has not been asked, so the municipal input deliberately does not
    # reach here; it governs (A)(1)(g) only. See docs/processing/eligibility-validation.md.
    m_degree = inputs.misdemeanor_degree
    dv_m3_m4 = (
        None
        if m_degree is None
        else and3(inputs.domestic_violence_statute, m_degree in (3, 4))
    )
    return or3(dv_m3_m4, inputs.is_protection_order_statute)


# ---------------------------------------------------------------------------
# waiting periods — R.C. 2953.32(B)(1)
# ---------------------------------------------------------------------------


def _waiting_period_result(
    inputs: EligibilityInputs,
    periods: Iterable[WaitingPeriod],
    remedy: str,
) -> tuple[Optional[bool], Optional[date], Optional[str], list[Reason]]:
    """Return (elapsed, earliest_date, citation, reasons).

    `elapsed` is None when the period cannot be computed — an unmapped degree
    or a missing discharge date is a data gap, not a finding of ineligibility.
    """
    reasons: list[Reason] = []
    level = inputs.waiting_period_level
    if level is None:
        return None, None, None, [
            Reason(
                "waiting_period_indeterminate",
                "R.C. 2953.32(B)(1)",
                "Offence degree is unknown, so no waiting period applies yet.",
            )
        ]
    if inputs.final_discharge_date is None:
        return None, None, None, [
            Reason(
                "discharge_date_missing",
                "R.C. 2953.32(B)(1)",
                "Final discharge date is unknown, so the waiting period clock "
                "has no start.",
            )
        ]

    # R.C. 2953.32(B)(1)(b)(iii): felony expungement is not a flat period. It is
    # "ten years after the time specified in division (B)(1)(a) ... at which the
    # person may file an application for sealing with respect to that felony
    # offense". So it is derived from this charge's sealing date, which carries
    # forward the R.C. 2921.43 seven-year rule and the Chapter 2950 clock.
    # OJPC's answer 9 says the same: "Felony: 10 years after the time when the
    # person became eligible to apply for sealing of that felony."
    #
    # Misdemeanours are flat periods under (B)(1)(b)(i) and (ii) and do not go
    # through this path.
    if remedy == "expunge" and level in ("F3", "F4_F5"):
        seal_elapsed, seal_earliest, seal_citation, seal_reasons = (
            _waiting_period_result(inputs, periods, "seal")
        )
        if seal_earliest is None:
            return seal_elapsed, None, seal_citation, seal_reasons
        offset = _felony_expungement_offset(periods, level)
        if offset is None:
            return None, None, None, [
                Reason(
                    "expungement_offset_not_configured",
                    "R.C. 2953.32(B)(1)(b)(iii)",
                    f"The selected ruleset does not configure both a sealing "
                    f"and an expungement period for level {level!r}, so the "
                    f"ten-year felony offset cannot be derived.",
                )
            ]
        earliest = add_months_round_down(seal_earliest, offset)
        elapsed = inputs.current_date >= earliest
        reasons: list[Reason] = []
        if not elapsed:
            reasons.append(
                Reason(
                    "waiting_period_not_elapsed",
                    "R.C. 2953.32(B)(1)(b)(iii)",
                    f"Felony expungement runs until {earliest.isoformat()}: "
                    f"{offset} months after the sealing date of "
                    f"{seal_earliest.isoformat()}.",
                )
            )
        return elapsed, earliest, "R.C. 2953.32(B)(1)(b)(iii)", reasons

    # R.C. 2953.32(B)(1)(a) sets one period, not several to be combined.
    #
    #   (i)  F3: three years, "so long as none of the offenses is a violation of
    #        section 2921.43"
    #   (ii) F4/F5 or misdemeanour: one year, same 2921.43 proviso plus "or a
    #        felony offense of violence"
    #   (iii) seven years "if the record includes" a 2921.43 conviction
    #   (iv) registry: five years after the Chapter 2950 requirements end
    #   (v)  minor misdemeanour: six months
    #
    # (i) and (ii) each open "Except as otherwise provided in division
    # (B)(1)(a)(iv)", so (iv) REPLACES them rather than running alongside. OJPC
    # answer 10 reads it the same way: the registry rule "applies only to people
    # on the sex offense registry - none of the other rules apply". (v) carries
    # no such carve-out, so a minor misdemeanour keeps its six months.
    #
    # (iii) displaces (i) and (ii) through their "so long as none" provisos.
    # Nothing in the section says which of (iii) and (iv) governs when both
    # could apply, so that combination is reported as unresolved rather than
    # decided by taking whichever date is later.
    registry_applies = (
        bool(inputs.applicant_subject_to_chapter_2950_requirements)
        and level != "MM"
    )
    rc_2921_43_applies = inputs.record_includes_2921_43

    if registry_applies and rc_2921_43_applies:
        return None, None, None, [
            Reason(
                "competing_waiting_periods",
                "R.C. 2953.32(B)(1)(a)(iii), (iv)",
                "The applicant is subject to Chapter 2950 requirements and the "
                "record includes a R.C. 2921.43 conviction. Division "
                "(B)(1)(a)(iv) displaces the ordinary periods and (iii) sets a "
                "seven-year period, but the section does not say which governs "
                "when both apply. Left for attorney determination.",
            )
        ]

    if registry_applies:
        registry = _period(periods, remedy, "registry")
        if registry is None:
            # Chapter 2950 has no expungement period of its own; a felony
            # reaches this through the (B)(1)(b)(iii) derivation above, and a
            # misdemeanour keeps its flat period.
            registry_applies = False
        elif inputs.registry_requirements_end_date is None:
            return None, None, None, [
                Reason(
                    "registry_end_date_missing",
                    registry.citation or "R.C. 2953.32(B)(1)(a)(iv)",
                    "Applicant is subject to Chapter 2950 requirements but the "
                    "date they end is unknown, so the five-year period cannot "
                    "be computed.",
                )
            ]
        else:
            earliest = add_months_round_down(
                inputs.registry_requirements_end_date, registry.months
            )
            citation = registry.citation or "R.C. 2953.32(B)(1)(a)(iv)"
            elapsed = inputs.current_date >= earliest
            if not elapsed:
                reasons.append(
                    Reason(
                        "waiting_period_not_elapsed",
                        citation,
                        f"The waiting period runs until {earliest.isoformat()}, "
                        f"measured from the end of the Chapter 2950 "
                        f"requirements.",
                    )
                )
            return elapsed, earliest, citation, reasons

    effective_level = level
    if rc_2921_43_applies and _period(periods, remedy, "rc_2921_43") is not None:
        effective_level = "rc_2921_43"

    period = _period(periods, remedy, effective_level)
    if period is None:
        return None, None, None, [
            Reason(
                "waiting_period_not_configured",
                "R.C. 2953.32(B)(1)",
                f"The selected ruleset has no {remedy} waiting period for "
                f"level {effective_level!r}.",
            )
        ]

    earliest = add_months_round_down(inputs.final_discharge_date, period.months)
    citation = period.citation or "R.C. 2953.32(B)(1)"
    elapsed = inputs.current_date >= earliest
    if not elapsed:
        reasons.append(
            Reason(
                "waiting_period_not_elapsed",
                citation,
                f"The waiting period runs until {earliest.isoformat()}.",
            )
        )
    return elapsed, earliest, citation, reasons


# ---------------------------------------------------------------------------
# top level
# ---------------------------------------------------------------------------


def _waiting_period_condition(
    elapsed: Optional[bool],
    earliest: Optional[date],
    wp_citation: Optional[str],
    wp_reasons: list[Reason],
) -> Condition:
    citation = wp_citation or (wp_reasons[0].citation if wp_reasons else "R.C. 2953.32(B)(1)")
    if elapsed is True:
        detail = (
            f"The waiting period has elapsed"
            + (f" (earliest date {earliest.isoformat()})" if earliest else "")
            + "."
        )
        return Condition(
            code="waiting_period_elapsed",
            status=ConditionStatus.PASSED,
            citation=citation,
            description="The statutory waiting period for this remedy has elapsed.",
            detail=detail,
            phase="waiting_period",
        )
    if elapsed is False:
        text = wp_reasons[0].text if wp_reasons else "The waiting period has not elapsed."
        return Condition(
            code="waiting_period_not_elapsed",
            status=ConditionStatus.FAILED,
            citation=citation,
            description="The statutory waiting period for this remedy has not elapsed.",
            detail=text,
            phase="waiting_period",
        )
    # elapsed is None — data gap or competing rules, not a finding of ineligibility
    if wp_reasons:
        reason = wp_reasons[0]
        return Condition(
            code=reason.code,
            status=ConditionStatus.UNKNOWN,
            citation=reason.citation,
            description=reason.text,
            detail="The waiting period could not be evaluated from the available facts.",
            phase="waiting_period",
        )
    return Condition(
        code="waiting_period_indeterminate",
        status=ConditionStatus.UNKNOWN,
        citation=citation,
        description="The waiting period could not be evaluated from the available facts.",
        detail="Required inputs for the waiting-period clock are unresolved.",
        phase="waiting_period",
    )


def _finalize_remedy(
    *,
    remedy: str,
    outcome: Outcome,
    reasons: list[Reason],
    conditions: list[Condition],
    earliest_date: Optional[date] = None,
    waiting_period_citation: Optional[str] = None,
) -> RemedyResult:
    explanation = _build_explanation(
        remedy=remedy,
        outcome=outcome,
        conditions=conditions,
        reasons=reasons,
        earliest_date=earliest_date,
    )
    return RemedyResult(
        remedy=remedy,
        outcome=outcome,
        reasons=reasons,
        earliest_date=earliest_date,
        waiting_period_citation=waiting_period_citation,
        conditions=conditions,
        explanation=explanation,
    )


def _evaluate_remedy(
    inputs: EligibilityInputs,
    periods: Iterable[WaitingPeriod],
    remedy: str,
) -> RemedyResult:
    reasons: list[Reason] = []
    unknown_exclusions: list[Reason] = []
    conditions: list[Condition] = []

    for code, fired, citation, text, unknown_text in _exclusions(inputs):
        conditions.append(
            _exclusion_condition(code, fired, citation, text, unknown_text)
        )
        if fired is True:
            reasons.append(Reason(code, citation, text))
        elif fired is None:
            unknown_exclusions.append(
                Reason(
                    f"{code}_unknown",
                    citation,
                    unknown_text
                    or f"Cannot determine whether this applies: {text}",
                )
            )

    if remedy == "expunge":
        sealing_only = _sealing_only_exception(inputs)
        if sealing_only is True:
            reasons.append(
                Reason(
                    "sealing_only_category",
                    "R.C. 2953.32(A)(2)",
                    "This offence may be sealed but not expunged.",
                )
            )
            conditions.append(
                Condition(
                    code="sealing_only_category",
                    status=ConditionStatus.FAILED,
                    citation="R.C. 2953.32(A)(2)",
                    description="This offence may be sealed but not expunged.",
                    detail="R.C. 2953.32(A)(2) bars expungement for this category.",
                    phase="sealing_only",
                )
            )
        elif sealing_only is None:
            unknown_exclusions.append(
                Reason(
                    "sealing_only_category_unknown",
                    "R.C. 2953.32(A)(2)",
                    "Cannot determine whether this is a sealing-only category.",
                )
            )
            conditions.append(
                Condition(
                    code="sealing_only_category",
                    status=ConditionStatus.UNKNOWN,
                    citation="R.C. 2953.32(A)(2)",
                    description="Cannot determine whether this is a sealing-only category.",
                    detail="Available facts do not settle whether expungement is barred under (A)(2).",
                    phase="sealing_only",
                )
            )
        else:
            conditions.append(
                Condition(
                    code="sealing_only_category",
                    status=ConditionStatus.PASSED,
                    citation="R.C. 2953.32(A)(2)",
                    description="This offence is not limited to sealing only.",
                    detail="The sealing-only exception does not apply.",
                    phase="sealing_only",
                )
            )
    else:
        conditions.append(
            Condition(
                code="sealing_only_category",
                status=ConditionStatus.NOT_APPLICABLE,
                citation="R.C. 2953.32(A)(2)",
                description="Sealing-only categories affect expungement, not sealing.",
                detail="This condition does not apply when evaluating sealing.",
                phase="sealing_only",
            )
        )

    # A definite exclusion settles the question even if other facts are unknown.
    if reasons:
        return _finalize_remedy(
            remedy=remedy,
            outcome=Outcome.LIKELY_INELIGIBLE,
            reasons=reasons,
            conditions=conditions,
        )

    elapsed, earliest, wp_citation, wp_reasons = _waiting_period_result(
        inputs, periods, remedy
    )
    conditions.append(
        _waiting_period_condition(elapsed, earliest, wp_citation, wp_reasons)
    )

    blockers: list[Reason] = []

    # An outstanding sentence-related financial obligation is NOT a statutory
    # bar. R.C. 2953.32 never mentions fines, fees, costs or restitution as an
    # eligibility condition -- its only fee reference is the application fee --
    # and the grant conditions in (D)(2) do not include one. What it bears on is
    # whether "final discharge" has occurred at all, and that term is undefined
    # in both R.C. 2953.31 and 2953.32. OJPC's own questions 11 and 12, on
    # where the fine/cost line sits and whether a case can be discharged with
    # costs outstanding, are unanswered.
    #
    # So this is reported as final discharge being unestablished, which makes
    # the waiting-period start date unreliable, rather than as a bar. The stored
    # earliest date is withheld instead of being presented as authoritative.
    discharge_unestablished = False
    if inputs.outstanding_fine_or_fee_that_is_penalty_for_conviction is True:
        discharge_unestablished = True
        unknown_exclusions.append(
            Reason(
                "discharge_not_established",
                "R.C. 2953.32(B)(1)",
                "A fine or fee that is part of the sentence is still "
                "outstanding, so final discharge may not have occurred and the "
                "waiting period may not have started. Court costs are not part "
                "of a sentence, but where the line falls is unsettled.",
            )
        )
        conditions.append(
            Condition(
                code="discharge_not_established",
                status=ConditionStatus.UNKNOWN,
                citation="R.C. 2953.32(B)(1)",
                description=(
                    "A sentence-related fine or fee is outstanding, so final "
                    "discharge may not have occurred."
                ),
                detail=(
                    "Treated as unresolved discharge timing, not as a statutory bar."
                ),
                phase="waiting_period",
            )
        )
    elif inputs.outstanding_fine_or_fee_that_is_penalty_for_conviction is None:
        unknown_exclusions.append(
            Reason(
                "outstanding_penalty_unknown",
                "R.C. 2953.32(B)(1)",
                "Unknown whether a sentence-related fine or fee is outstanding, "
                "so it is not established that final discharge has occurred.",
            )
        )
        conditions.append(
            Condition(
                code="outstanding_penalty_unknown",
                status=ConditionStatus.UNKNOWN,
                citation="R.C. 2953.32(B)(1)",
                description=(
                    "Unknown whether a sentence-related fine or fee is outstanding."
                ),
                detail="Final discharge is not established from the available facts.",
                phase="waiting_period",
            )
        )
    else:
        conditions.append(
            Condition(
                code="outstanding_penalty",
                status=ConditionStatus.PASSED,
                citation="R.C. 2953.32(B)(1)",
                description="No outstanding sentence-related fine or fee is recorded.",
                detail="Does not undermine the recorded final discharge date.",
                phase="waiting_period",
            )
        )

    if inputs.has_pending_criminal_charges is True:
        blockers.append(
            Reason(
                "pending_charges",
                "R.C. 2953.32(D)(1)(b), (D)(2)",
                "The applicant has pending criminal charges.",
            )
        )
        conditions.append(
            Condition(
                code="pending_charges",
                status=ConditionStatus.FAILED,
                citation="R.C. 2953.32(D)(1)(b), (D)(2)",
                description="The applicant has pending criminal charges.",
                detail="Pending charges block granting the remedy at this time.",
                phase="grant_condition",
            )
        )
    elif inputs.has_pending_criminal_charges is None:
        unknown_exclusions.append(
            Reason(
                "pending_charges_unknown",
                "R.C. 2953.32(D)(1)(b), (D)(2)",
                "Unknown whether the applicant has pending criminal charges.",
            )
        )
        conditions.append(
            Condition(
                code="pending_charges",
                status=ConditionStatus.UNKNOWN,
                citation="R.C. 2953.32(D)(1)(b), (D)(2)",
                description="Unknown whether the applicant has pending criminal charges.",
                detail="This grant condition could not be evaluated.",
                phase="grant_condition",
            )
        )
    else:
        conditions.append(
            Condition(
                code="pending_charges",
                status=ConditionStatus.PASSED,
                citation="R.C. 2953.32(D)(1)(b), (D)(2)",
                description="No pending criminal charges are recorded for the applicant.",
                detail="This grant condition does not bar the remedy.",
                phase="grant_condition",
            )
        )

    if elapsed is False:
        blockers.extend(wp_reasons)

    if blockers:
        # The blocker settles that the remedy is not available now, so the
        # verdict stands. The unresolved questions still have to be carried
        # into the explanation: they were being dropped here, which meant an
        # open question reported on one remedy vanished on the other whenever
        # that remedy's clock happened to still be running. A reviewer saw
        # "runs until 2028-01-15" and was never told that R.C. 2953.32(A)(1)(h)
        # might bar the charge outright, so the date read as a promise.
        #
        # The date is still shown, because it is the earliest the remedy could
        # become available, but it is now shown next to what might prevent it.
        return _finalize_remedy(
            remedy=remedy,
            outcome=Outcome.LIKELY_INELIGIBLE,
            reasons=blockers + unknown_exclusions,
            conditions=conditions,
            earliest_date=earliest,
            waiting_period_citation=wp_citation,
        )

    if elapsed is None or unknown_exclusions:
        return _finalize_remedy(
            remedy=remedy,
            outcome=Outcome.NEEDS_REVIEW,
            reasons=(wp_reasons if elapsed is None else []) + unknown_exclusions,
            conditions=conditions,
            # A date computed from a discharge that may not have happened would
            # read as authoritative on screen. Withhold it.
            earliest_date=None if discharge_unestablished else earliest,
            waiting_period_citation=wp_citation,
        )

    advisory = [
        Reason(
            "no_modeled_bar",
            "R.C. 2953.32",
            "No modeled statutory bar was identified and the waiting period "
            "has elapsed. Rehabilitation and the balance against the State's "
            "interest remain for the court; the attorney makes the final "
            "determination.",
            decisive=False,
        )
    ]
    return _finalize_remedy(
        remedy=remedy,
        outcome=Outcome.LIKELY_ELIGIBLE,
        reasons=advisory,
        conditions=conditions,
        earliest_date=earliest,
        waiting_period_citation=wp_citation,
    )


def _evaluate_logged(
    inputs: EligibilityInputs, periods: list[WaitingPeriod], remedy: str
) -> RemedyResult:
    log = _PeriodLog(periods)
    result = _evaluate_remedy(inputs, log, remedy)
    result.periods_used = frozenset(log.used)
    return result


def evaluate(
    inputs: EligibilityInputs,
    periods: Iterable[WaitingPeriod],
    *,
    scenario: str = "default",
) -> Determination:
    """Evaluate one conviction for both remedies.

    Callers must not pre-filter on completeness: an incomplete record is
    reported as NEEDS_REVIEW with the unresolved facts named, which is the
    answer the sponsor asked for ("even if incomplete, even if it needs
    human input").
    """
    periods = list(periods)

    if not inputs.is_conviction:
        # A non-conviction is only out of scope once it is settled that the
        # same act produced nothing else. One act can carry several counts with
        # different dispositions, and a conviction on a sibling count keeps the
        # charge inside R.C. 2953.32. Unknown or yes, an attorney looks; only a
        # clean no falls through to R.C. 2953.33. Added by the law team.
        same_act = inputs.same_act_produced_other_disposition
        if same_act is False:
            reason = Reason(
                "not_a_conviction",
                "R.C. 2953.32; cf. R.C. 2953.33",
                f"Charge outcome is {inputs.outcome!r}. R.C. 2953.32 governs "
                "convictions; sealing a dismissal or acquittal runs under a "
                "different section and is out of scope for this determination.",
            )
            scope = Condition(
                code="not_a_conviction",
                status=ConditionStatus.NOT_APPLICABLE,
                citation="R.C. 2953.32; cf. R.C. 2953.33",
                description=reason.text,
                detail=(
                    "R.C. 2953.32 conviction rules do not apply; non-conviction "
                    "sealing is out of scope for this determination."
                ),
                phase="scope",
            )
        else:
            settled = same_act is True
            reason = Reason(
                "same_act_multiple_dispositions",
                "R.C. 2953.32; cf. R.C. 2953.33",
                f"Charge outcome is {inputs.outcome!r}, but "
                + (
                    "the same act also produced a different disposition on "
                    "another count. Which disposition governs this charge is a "
                    "legal determination, so this charge is referred for "
                    "attorney review rather than closed as out of scope."
                    if settled
                    else "whether the same act also produced a different "
                    "disposition on another count has not been established. "
                    "A conviction on a sibling count would keep this charge "
                    "inside R.C. 2953.32, so it is referred for attorney "
                    "review rather than closed as out of scope."
                ),
            )
            scope = Condition(
                code="same_act_multiple_dispositions",
                status=(
                    ConditionStatus.FAILED if settled else ConditionStatus.UNKNOWN
                ),
                citation="R.C. 2953.32; cf. R.C. 2953.33",
                description=reason.text,
                detail=(
                    "One act, more than one disposition. The tool does not "
                    "choose which disposition governs."
                ),
                phase="scope",
            )
        seal = _finalize_remedy(
            remedy="seal",
            outcome=Outcome.NEEDS_REVIEW,
            reasons=[reason],
            conditions=[scope],
        )
        expunge = _finalize_remedy(
            remedy="expunge",
            outcome=Outcome.NEEDS_REVIEW,
            reasons=[reason],
            conditions=[scope],
        )
        return Determination(
            charge_id=inputs.charge_id,
            seal=seal,
            expunge=expunge,
            scenario=scenario,
        )

    return Determination(
        charge_id=inputs.charge_id,
        seal=_evaluate_logged(inputs, periods, "seal"),
        expunge=_evaluate_logged(inputs, periods, "expunge"),
        scenario=scenario,
    )
