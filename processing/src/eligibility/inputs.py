"""Typed eligibility inputs for one charge, plus a completeness gate.

Mirrors `declaration scope OhioRecordEligibility` in
processing/src/decision_logic/ohio_record_eligibility.catala_en. That file is the
normative legal spec; this module is the runtime input record.

The one rule this module exists to enforce: a fact that is unknown stays
`None`. It is never coerced to False. The database deliberately preserves
unknowns (charges.degree may be NULL or 'unknown', charges.money_owed is
0/1/NULL, facts rows carry status='unknown'), and a missing fact must surface
as "we need a human to supply this", never as a legal conclusion.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from typing import Any, Optional

# R.C. 2953.32(A)(1)(a). Chapter-level, not all of Title 45: Chapter 4513
# offenses may still be eligible. Kept here rather than in the offense seed
# because the statute names chapters, not individual offenses.
EXCLUDED_TRAFFIC_CHAPTERS = frozenset({"4506", "4507", "4510", "4511", "4549"})

# charges.degree CHECK enum -> (felony_degree, misdemeanor_degree), matching the
# Catala encoding: felony 1-5, misdemeanor 1-4, 5 = minor misdemeanor, 0 = n/a.
DEGREE_MAP: dict[str, tuple[int, int]] = {
    "F1": (1, 0),
    "F2": (2, 0),
    "F3": (3, 0),
    "F4": (4, 0),
    "F5": (5, 0),
    "M1": (0, 1),
    "M2": (0, 2),
    "M3": (0, 3),
    "M4": (0, 4),
    "MM": (0, 5),
}

# waiting_periods.level values this charge's degree maps to.
_LEVEL_BY_DEGREE: dict[str, str] = {
    "MM": "MM",
    "M1": "M",
    "M2": "M",
    "M3": "M",
    "M4": "M",
    "F3": "F3",
    "F4": "F4_F5",
    "F5": "F4_F5",
}


class MissingFact(str):
    """A required input that is unknown. Carries the UI-facing prompt."""

    __slots__ = ()


@dataclass(frozen=True)
class Missing:
    """One unresolved input, with what to ask and why it matters."""

    field: str
    prompt: str
    citation: str | None = None

    def as_dict(self) -> dict[str, Any]:
        return {"field": self.field, "prompt": self.prompt, "citation": self.citation}


@dataclass
class EligibilityInputs:
    """One conviction's facts. Field names track the Catala scope inputs."""

    charge_id: int
    # Statute, split from charges.raw_statute_code (e.g. '2911-01A1').
    statute_chapter: Optional[str] = None
    statute_section: Optional[str] = None
    statute_subsection: str = ""

    felony_degree: Optional[int] = None
    misdemeanor_degree: Optional[int] = None
    degree_raw: Optional[str] = None
    # Where degree came from: 'reviewer' when a human entered it from the
    # judgment of conviction, 'docket' when the court printed it, 'ruleset'
    # when it was taken from the statute's own classification,
    # 'ruleset_unclassified' for a statute that carries no degree at all, and
    # 'ruleset_varies' for a statute that derives degree from case facts. None
    # means nobody has read the statute yet. A derived or entered degree must
    # stay distinguishable from a printed one, because an attorney checking the
    # work needs to know which facts came off the docket.
    degree_source: Optional[str] = None
    degree_citation: Optional[str] = None
    # For 'ruleset_varies', the fact the statute's degree turns on.
    degree_note: Optional[str] = None

    # Offense classification, read from offense_flags for the selected ruleset.
    is_felony_offense_of_violence: Optional[bool] = None
    is_sexually_oriented_offense_under_rc_2950_01: Optional[bool] = None
    is_theft_in_office_statute: bool = False
    is_domestic_violence_statute: bool = False
    is_protection_order_statute: bool = False
    is_nonsupport_statute: bool = False
    record_includes_2921_43: bool = False
    is_substantially_similar_municipal_ordinance: Optional[bool] = None

    # Facts a human supplies (facts table), not inferable from the docket.
    applicant_subject_to_chapter_2950_requirements: Optional[bool] = None
    registry_requirements_end_date: Optional[date] = None
    victim_under_13_in_offense_circumstances: Optional[bool] = None
    outstanding_fine_or_fee_that_is_penalty_for_conviction: Optional[bool] = None
    has_pending_criminal_charges: Optional[bool] = None

    final_discharge_date: Optional[date] = None
    current_date: date = field(default_factory=date.today)

    # Set by the caller after counting across the whole record.
    # R.C. 2953.32(A)(1)(h) counts, after the (A)(3) counting rules. Kept as
    # counts rather than a single boolean: the provision has two clauses that
    # cannot both be read literally, and OJPC has confirmed in writing that
    # neither they nor other practitioners know which governs. A boolean would
    # force this engine to pick a reading; counts let it report that the
    # readings diverge. See docs/eligibility-validation.md.
    felony_count: Optional[int] = None
    third_degree_felony_count: Optional[int] = None
    total_conviction_count: Optional[int] = None

    # Provenance.
    outcome: str = "unknown"
    case_category: str = "unknown"
    offense_mapped: bool = False
    sexually_oriented_needs_fact_check: bool = False

    # ---- derived -----------------------------------------------------------

    @property
    def excluded_traffic_chapter(self) -> bool:
        """R.C. 2953.32(A)(1)(a)."""
        return self.statute_chapter in EXCLUDED_TRAFFIC_CHAPTERS

    @property
    def waiting_period_level(self) -> Optional[str]:
        """waiting_periods.level for this charge's degree."""
        if self.degree_raw is None:
            return None
        return _LEVEL_BY_DEGREE.get(self.degree_raw)

    @property
    def is_conviction(self) -> bool:
        """R.C. 2953.32 applies to convictions. Non-convictions are 2953.33."""
        return self.outcome == "convicted"

    # ---- completeness ------------------------------------------------------

    def missing(self) -> list[Missing]:
        """Required inputs that are unknown, in the order a reviewer should fill them.

        An empty list means the rules can run to a verdict. A non-empty list
        means the only honest answer is `needs_review`.
        """
        gaps: list[Missing] = []

        # R.C. 2953.32's inputs do not bear on a charge R.C. 2953.32 does not
        # govern. `evaluate` returns out-of-scope for a non-conviction before
        # it ever consults this method, so listing them changed no verdict and
        # only asked a reviewer to answer questions that could not matter: on
        # the demo record, 25 of the 27 questions on screen sat on charges
        # already ruled out of scope, against 2 on the eleven convictions.
        #
        # The one gap named here is the real blocker, and it is ours, not the
        # reviewer's. R.C. 2953.33 needs different facts anyway (dismissal
        # with or without prejudice, statute-of-limitations expiry, the no-bill
        # report date), so these prompts would not be reusable once it is
        # implemented. See docs/eligibility-validation.md.
        if not self.is_conviction:
            return [
                Missing(
                    "non_conviction_path",
                    f"Charge outcome is {self.outcome!r}. Sealing a "
                    "non-conviction runs under R.C. 2953.33, which is not yet "
                    "implemented, so no determination is available here.",
                    "R.C. 2953.33",
                )
            ]

        if self.statute_chapter is None or self.statute_section is None:
            gaps.append(
                Missing(
                    "raw_statute_code",
                    "Statute code is missing or unparseable; every exclusion in "
                    "R.C. 2953.32(A)(1) is keyed to the statute.",
                    "R.C. 2953.32(A)(1)",
                )
            )
        if self.degree_raw is None or self.degree_raw == "unknown":
            prompt = (
                "Offense degree is unknown; it sets both the exclusions and "
                "the waiting period."
            )
            # Where the statute has been read and fixes no degree, say what
            # would settle it. Otherwise the reviewer is told a degree is
            # needed with no indication of where to get it.
            if self.degree_note:
                prompt += f" The statute derives it: {self.degree_note}"
            gaps.append(
                Missing(
                    "degree",
                    prompt,
                    self.degree_citation or "R.C. 2953.32(A)(1), (B)(1)",
                )
            )
        if not self.offense_mapped:
            gaps.append(
                Missing(
                    "charge_offenses",
                    "This charge is not mapped to a statute in the ruleset, so "
                    "offence-of-violence and sexually-oriented classification "
                    "cannot be determined.",
                    "R.C. 2901.01, 2950.01",
                )
            )
        if self.final_discharge_date is None:
            gaps.append(
                Missing(
                    "final_discharge_date",
                    "Final discharge date is required to start the waiting "
                    "period clock.",
                    "R.C. 2953.32(B)(1)",
                )
            )
        if self.outstanding_fine_or_fee_that_is_penalty_for_conviction is None:
            gaps.append(
                Missing(
                    "money_owed",
                    "Unknown whether a fine or fee that is part of the sentence "
                    "is still outstanding. Court costs are not part of a sentence.",
                    "R.C. 2953.32(B)(1)",
                )
            )
        if self.has_pending_criminal_charges is None:
            gaps.append(
                Missing(
                    "pending_charges_elsewhere",
                    "Unknown whether the applicant has pending criminal charges.",
                    "R.C. 2953.32(D)(1)(b), (D)(2)",
                )
            )
        if self.victim_under_13_in_offense_circumstances is None and not self.is_nonsupport_statute:
            gaps.append(
                Missing(
                    "victim_under_13",
                    "Unknown whether the offence circumstances involved a victim "
                    "under 13. This is a case-fact exclusion.",
                    "R.C. 2953.32(A)(1)(d)",
                )
            )
        if self.felony_degree == 3 and (
            self.felony_count is None
            or self.third_degree_felony_count is None
            or self.total_conviction_count is None
        ):
            gaps.append(
                Missing(
                    "conviction_counts",
                    "Third-degree felony: the conviction counts after the "
                    "R.C. 2953.32(A)(3) counting rules have not been "
                    "established.",
                    "R.C. 2953.32(A)(1)(h)",
                )
            )
        # Registry status gates both an exclusion and a separate 5-year clock,
        # so an unknown is only tolerable when the offence cannot be registrable.
        if self.applicant_subject_to_chapter_2950_requirements is None and (
            self.is_sexually_oriented_offense_under_rc_2950_01 is not False
        ):
            gaps.append(
                Missing(
                    "registry_subject",
                    "Unknown whether the applicant is subject to Chapter 2950 "
                    "registration requirements.",
                    "R.C. 2953.32(A)(1)(c), (B)(1)(a)(iv)",
                )
            )
        if (
            self.applicant_subject_to_chapter_2950_requirements
            and self.registry_requirements_end_date is None
        ):
            gaps.append(
                Missing(
                    "registry_end_date",
                    "Applicant is subject to Chapter 2950 requirements, so the "
                    "date those requirements end is needed for the 5-year clock.",
                    "R.C. 2953.32(B)(1)",
                )
            )
        if self.sexually_oriented_needs_fact_check and (
            self.is_sexually_oriented_offense_under_rc_2950_01 is None
        ):
            gaps.append(
                Missing(
                    "sexual_motivation",
                    "This statute is sexually oriented only when the case facts "
                    "establish sexual motivation or a qualifying victim age.",
                    "R.C. 2950.01",
                )
            )
        return gaps

    def is_complete(self) -> bool:
        return not self.missing()
