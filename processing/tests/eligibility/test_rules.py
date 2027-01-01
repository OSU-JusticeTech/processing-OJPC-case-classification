"""Unit tests for the eligibility engine.

Synthetic records only — no real client identifiers. These are unit tests of
the rules, not the golden suite: the golden suite pairs fixed case records with
attorney-confirmed outcomes and lives under tests/golden/.
"""

from __future__ import annotations

import sqlite3
from dataclasses import replace
from datetime import date

import pytest


from db.connection import apply_schema, connect
from eligibility import (
    EligibilityInputs,
    Outcome,
    ensure_rules_ready,
    evaluate,
    evaluate_client,
)
from eligibility.loader import load_charge_inputs, split_statute_code
from eligibility.rules import (
    ConditionStatus,
    WaitingPeriod,
    add_months_round_down,
    and3,
    or3,
)
from eligibility.seed import map_charges_to_offenses

AS_OF = date(2026, 10, 23)

PERIODS = [
    WaitingPeriod("seal", "MM", 6, "discharge", "R.C. 2953.32(B)(1)(a)"),
    WaitingPeriod("seal", "M", 12, "discharge", "R.C. 2953.32(B)(1)(a)"),
    WaitingPeriod("seal", "F4_F5", 12, "discharge", "R.C. 2953.32(B)(1)(a)"),
    WaitingPeriod("seal", "F3", 36, "discharge", "R.C. 2953.32(B)(1)(a)"),
    WaitingPeriod("seal", "registry", 60, "registry_end", "Ch. 2950"),
    WaitingPeriod("seal", "rc_2921_43", 84, "discharge", "R.C. 2953.32(B)(1)(a)"),
    WaitingPeriod("expunge", "MM", 6, "discharge", "R.C. 2953.32(B)(1)(b)"),
    WaitingPeriod("expunge", "M", 12, "discharge", "R.C. 2953.32(B)(1)(b)"),
    WaitingPeriod("expunge", "F4_F5", 132, "discharge", "R.C. 2953.32(B)(1)(b)"),
    WaitingPeriod("expunge", "F3", 156, "discharge", "R.C. 2953.32(B)(1)(b)"),
]


def inputs(**overrides) -> EligibilityInputs:
    """A fully-known, unflagged M1 conviction. Override one fact per test."""
    base = dict(
        charge_id=1,
        statute_chapter="2913",
        statute_section="02",
        felony_degree=0,
        misdemeanor_degree=1,
        degree_raw="M1",
        is_felony_offense_of_violence=False,
        is_sexually_oriented_offense_under_rc_2950_01=False,
        is_substantially_similar_municipal_ordinance=False,
        applicant_subject_to_chapter_2950_requirements=False,
        victim_under_13_in_offense_circumstances=False,
        outstanding_fine_or_fee_that_is_penalty_for_conviction=False,
        has_pending_criminal_charges=False,
        final_discharge_date=date(2015, 1, 15),
        current_date=AS_OF,
        felony_count=0,
        third_degree_felony_count=0,
        total_conviction_count=1,
        outcome="convicted",
        offense_mapped=True,
    )
    base.update(overrides)
    return EligibilityInputs(**base)


# ---------------------------------------------------------------------------
# three-valued logic
# ---------------------------------------------------------------------------


def test_or3_true_beats_unknown():
    assert or3(True, None) is True
    assert or3(None, False) is None
    assert or3(False, False) is False


def test_and3_false_beats_unknown():
    assert and3(False, None) is False
    assert and3(None, True) is None
    assert and3(True, True) is True


# ---------------------------------------------------------------------------
# date arithmetic — mirrors Catala Date.add_round_down
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "start,months,expected",
    [
        (date(2024, 1, 31), 1, date(2024, 2, 29)),  # leap year, rounds down
        (date(2023, 1, 31), 1, date(2023, 2, 28)),
        (date(2020, 1, 15), 6, date(2020, 7, 15)),
        (date(2015, 1, 15), 12, date(2016, 1, 15)),
        (date(2015, 1, 15), 132, date(2026, 1, 15)),  # 11 years
        (date(2015, 1, 15), 156, date(2028, 1, 15)),  # 13 years
        (date(2024, 8, 31), 6, date(2025, 2, 28)),
        (date(2024, 12, 31), 12, date(2025, 12, 31)),
    ],
)
def test_add_months_round_down(start, months, expected):
    assert add_months_round_down(start, months) == expected


# ---------------------------------------------------------------------------
# statute parsing
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("2911-01A1", ("2911", "01", "A1")),
        ("2913-02", ("2913", "02", "")),
        ("2903-211A3", ("2903", "211", "A3")),
        ("2919.25", ("2919", "25", "")),
        ("  2921-41  ", ("2921", "41", "")),
        ("", (None, None, "")),
        (None, (None, None, "")),
        ("garbage", (None, None, "")),
    ],
)
def test_split_statute_code(raw, expected):
    assert split_statute_code(raw) == expected


def test_section_keeps_leading_zero():
    """offenses.section is TEXT so '2911.10' does not become '2911.1'."""
    _, section, _ = split_statute_code("2911-10")
    assert section == "10"


# ---------------------------------------------------------------------------
# exclusions — R.C. 2953.32(A)(1)
# ---------------------------------------------------------------------------


def test_clean_misdemeanor_is_eligible_for_both():
    result = evaluate(inputs(), PERIODS)
    assert result.seal.outcome is Outcome.LIKELY_ELIGIBLE
    assert result.expunge.outcome is Outcome.LIKELY_ELIGIBLE


@pytest.mark.parametrize("degree,felony", [("F1", 1), ("F2", 2)])
def test_f1_f2_excluded(degree, felony):
    result = evaluate(inputs(degree_raw=degree, felony_degree=felony, misdemeanor_degree=0), PERIODS)
    assert result.seal.outcome is Outcome.LIKELY_INELIGIBLE
    assert any(r.code == "felony_degree_excluded" for r in result.seal.reasons)


@pytest.mark.parametrize("chapter", ["4506", "4507", "4510", "4511", "4549"])
def test_excluded_traffic_chapters(chapter):
    """(A)(1)(a) bars the charge once the R.C. 2953.16(B) exception is out."""
    result = evaluate(
        inputs(statute_chapter=chapter, traffic_exception_ruled_out=True), PERIODS
    )
    assert result.seal.outcome is Outcome.LIKELY_INELIGIBLE
    assert any(r.code == "traffic_excluded" for r in result.seal.reasons)


@pytest.mark.parametrize("chapter", ["4506", "4507", "4510", "4511", "4549"])
def test_traffic_chapter_is_not_barred_until_the_exception_is_ruled_out(chapter):
    """The law team's reading: being caught by (A)(1)(a) is not yet a bar.

    Unchecked, the charge is a question for an attorney, not an exclusion. The
    engine must not report LIKELY_INELIGIBLE off a fact nobody has confirmed.
    """
    result = evaluate(inputs(statute_chapter=chapter), PERIODS)
    assert result.seal.outcome is Outcome.NEEDS_REVIEW
    condition = next(
        c for c in result.seal.conditions if c.code == "traffic_excluded"
    )
    assert condition.status is ConditionStatus.UNKNOWN
    assert "2953.16(B)" in condition.detail


@pytest.mark.parametrize("chapter", ["4506", "4507", "4510", "4511", "4549"])
def test_traffic_exception_applying_clears_the_bar(chapter):
    result = evaluate(
        inputs(statute_chapter=chapter, traffic_exception_ruled_out=False), PERIODS
    )
    assert result.seal.outcome is Outcome.LIKELY_ELIGIBLE
    condition = next(
        c for c in result.seal.conditions if c.code == "traffic_excluded"
    )
    assert condition.status is ConditionStatus.PASSED


def test_chapter_4513_is_not_excluded():
    """The statute names five chapters, not all of Title 45."""
    result = evaluate(inputs(statute_chapter="4513"), PERIODS)
    assert result.seal.outcome is Outcome.LIKELY_ELIGIBLE


def test_theft_in_office_excluded():
    result = evaluate(inputs(is_theft_in_office_statute=True), PERIODS)
    assert any(r.code == "theft_in_office" for r in result.seal.reasons)


def test_theft_in_office_is_cannot_tell_when_the_statute_is_unreadable():
    """(A)(1)(e) was the only one of the eight with no CANNOT TELL branch.

    It was typed `bool = False`, so a charge whose statute code could not be
    read reported "this is not theft in office" off a fact nobody had. The law
    team flagged it on the decision diagram; the fix is that the exclusion is
    unknown, which routes the charge to review.
    """
    result = evaluate(
        inputs(statute_chapter=None, statute_section=None, offense_mapped=False),
        PERIODS,
    )
    condition = _by_code(result.seal.conditions)["theft_in_office"]
    assert condition.status is ConditionStatus.UNKNOWN
    assert result.seal.outcome is Outcome.NEEDS_REVIEW


def test_theft_in_office_is_settled_by_a_readable_statute():
    """The control: a statute that reads and is not 2921.41 is a real False."""
    result = evaluate(inputs(), PERIODS)
    assert _by_code(result.seal.conditions)["theft_in_office"].status is (
        ConditionStatus.PASSED
    )


def test_municipal_domestic_violence_ordinance_is_excluded_above_m3_m4():
    """(A)(1)(g) reaches a municipal ordinance substantially similar to 2919.25.

    Added at the law team's request: (A)(1)(a) already had a municipal-ordinance
    input and (A)(1)(g) did not, so a municipal DV conviction read as no bar.
    """
    result = evaluate(
        inputs(municipal_ordinance_similar_to_domestic_violence=True), PERIODS
    )
    assert result.seal.outcome is Outcome.LIKELY_INELIGIBLE
    assert any(
        r.code == "domestic_violence_degree_excluded" for r in result.seal.reasons
    )


def test_municipal_ordinance_of_unknown_similarity_goes_to_review():
    """Unclear is a question for an attorney, not a cleared exclusion."""
    result = evaluate(
        inputs(is_substantially_similar_municipal_ordinance=None), PERIODS
    )
    condition = _by_code(result.seal.conditions)["domestic_violence_degree_excluded"]
    assert condition.status is ConditionStatus.UNKNOWN
    assert "2919.25" in condition.detail
    assert result.seal.outcome is Outcome.NEEDS_REVIEW


def test_municipal_dv_similarity_answered_no_clears_the_exclusion():
    result = evaluate(
        inputs(
            is_substantially_similar_municipal_ordinance=None,
            municipal_ordinance_similar_to_domestic_violence=False,
        ),
        PERIODS,
    )
    assert _by_code(result.seal.conditions)[
        "domestic_violence_degree_excluded"
    ].status is ConditionStatus.PASSED


def test_felony_offense_of_violence_excluded():
    result = evaluate(
        inputs(
            degree_raw="F4",
            felony_degree=4,
            misdemeanor_degree=0,
            is_felony_offense_of_violence=True,
        ),
        PERIODS,
    )
    assert result.seal.outcome is Outcome.LIKELY_INELIGIBLE
    assert any(r.code == "violence_excluded" for r in result.seal.reasons)


def test_sexually_oriented_offense_excluded_only_while_registrable():
    """R.C. 2953.32(A)(1)(b)-(c): the registry branch governs, not violence."""
    registrable = evaluate(
        inputs(
            degree_raw="F4",
            felony_degree=4,
            misdemeanor_degree=0,
            is_felony_offense_of_violence=True,
            is_sexually_oriented_offense_under_rc_2950_01=True,
            applicant_subject_to_chapter_2950_requirements=True,
            registry_requirements_end_date=date(2020, 1, 1),
        ),
        PERIODS,
    )
    assert registrable.seal.outcome is Outcome.LIKELY_INELIGIBLE
    assert any(
        r.code == "registry_sex_offense_excluded" for r in registrable.seal.reasons
    )


def test_under_13_excluded_but_not_for_nonsupport():
    excluded = evaluate(inputs(victim_under_13_in_offense_circumstances=True), PERIODS)
    assert any(r.code == "under_13_excluded" for r in excluded.seal.reasons)

    # R.C. 2953.32(A)(1)(d) carves out R.C. 2919.21 non-support.
    nonsupport = evaluate(
        inputs(
            statute_chapter="2919",
            statute_section="21",
            is_nonsupport_statute=True,
            victim_under_13_in_offense_circumstances=True,
        ),
        PERIODS,
    )
    assert nonsupport.seal.outcome is Outcome.LIKELY_ELIGIBLE


@pytest.mark.parametrize("degree,misdemeanor", [("M1", 1), ("M2", 2)])
def test_domestic_violence_m1_m2_excluded(degree, misdemeanor):
    result = evaluate(
        inputs(
            degree_raw=degree,
            misdemeanor_degree=misdemeanor,
            is_domestic_violence_statute=True,
        ),
        PERIODS,
    )
    assert result.seal.outcome is Outcome.LIKELY_INELIGIBLE
    assert any(
        r.code == "domestic_violence_degree_excluded" for r in result.seal.reasons
    )


@pytest.mark.parametrize("degree,misdemeanor", [("M3", 3), ("M4", 4)])
def test_domestic_violence_m3_m4_is_sealing_only(degree, misdemeanor):
    """R.C. 2953.32(A)(2)(a): sealable, not expungeable."""
    result = evaluate(
        inputs(
            degree_raw=degree,
            misdemeanor_degree=misdemeanor,
            is_domestic_violence_statute=True,
        ),
        PERIODS,
    )
    assert result.seal.outcome is Outcome.LIKELY_ELIGIBLE
    assert result.expunge.outcome is Outcome.LIKELY_INELIGIBLE
    assert any(r.code == "sealing_only_category" for r in result.expunge.reasons)


def test_protection_order_violation_is_sealing_only():
    """R.C. 2953.32(A)(2)(b)."""
    result = evaluate(inputs(is_protection_order_statute=True), PERIODS)
    assert result.seal.outcome is Outcome.LIKELY_ELIGIBLE
    assert result.expunge.outcome is Outcome.LIKELY_INELIGIBLE


def test_f3_with_one_felony_total_is_not_excluded():
    """Both readings of (A)(1)(h) agree: no other felony, so no exclusion."""
    result = evaluate(
        inputs(
            degree_raw="F3", felony_degree=3, misdemeanor_degree=0,
            felony_count=1, third_degree_felony_count=1, total_conviction_count=1,
        ),
        PERIODS,
    )
    assert result.seal.outcome is Outcome.LIKELY_ELIGIBLE


def test_f3_with_three_felonies_is_excluded():
    """"More than one other conviction of any felony" is satisfied."""
    result = evaluate(
        inputs(
            degree_raw="F3", felony_degree=3, misdemeanor_degree=0,
            felony_count=3, third_degree_felony_count=1, total_conviction_count=3,
        ),
        PERIODS,
    )
    assert result.seal.outcome is Outcome.LIKELY_INELIGIBLE
    reason = next(
        r for r in result.seal.reasons
        if r.code == "third_degree_felony_count_excluded"
    )
    assert "more than one other felony" in reason.text


def test_f3_with_exactly_two_felonies_is_left_to_the_attorney():
    """The two readings diverge here, and OJPC says the provision is unsettled."""
    result = evaluate(
        inputs(
            degree_raw="F3", felony_degree=3, misdemeanor_degree=0,
            felony_count=2, third_degree_felony_count=1, total_conviction_count=2,
        ),
        PERIODS,
    )
    assert result.seal.outcome is Outcome.NEEDS_REVIEW
    reason = next(
        r for r in result.seal.reasons
        if r.code == "third_degree_felony_count_excluded_unknown"
    )
    # Both readings must be stated, not just the one the engine prefers.
    assert "more than one" in reason.text
    assert "two felonies of any degree" in reason.text
    assert "left for attorney determination" in reason.text


def test_f3_second_clause_two_f3s_and_more_than_four_convictions():
    """Exactly two F3s plus more convictions in total than two F3s + two Ms."""
    excluded = evaluate(
        inputs(
            degree_raw="F3", felony_degree=3, misdemeanor_degree=0,
            felony_count=2, third_degree_felony_count=2, total_conviction_count=5,
        ),
        PERIODS,
    )
    assert excluded.seal.outcome is Outcome.LIKELY_INELIGIBLE
    reason = next(
        r for r in excluded.seal.reasons
        if r.code == "third_degree_felony_count_excluded"
    )
    assert "two plus two misdemeanour" in reason.text


def test_f3_second_clause_not_triggered_at_exactly_four():
    """Two F3s and two misdemeanours is the boundary, not over it."""
    result = evaluate(
        inputs(
            degree_raw="F3", felony_degree=3, misdemeanor_degree=0,
            felony_count=2, third_degree_felony_count=2, total_conviction_count=4,
        ),
        PERIODS,
    )
    # First clause still diverges at two felonies, so this is a review, not a bar.
    assert result.seal.outcome is Outcome.NEEDS_REVIEW


def test_f3_with_unknown_counts_is_needs_review():
    result = evaluate(
        inputs(
            degree_raw="F3", felony_degree=3, misdemeanor_degree=0,
            felony_count=None, third_degree_felony_count=None,
            total_conviction_count=None,
        ),
        PERIODS,
    )
    assert result.seal.outcome is Outcome.NEEDS_REVIEW
    assert "conviction_counts" in {m.field for m in inputs(
        degree_raw="F3", felony_degree=3, misdemeanor_degree=0,
        felony_count=None, third_degree_felony_count=None,
        total_conviction_count=None,
    ).missing()}


def test_non_f3_felony_ignores_the_count_rule():
    """The limit is specific to third-degree felonies."""
    result = evaluate(
        inputs(
            degree_raw="F5", felony_degree=5, misdemeanor_degree=0,
            felony_count=4, third_degree_felony_count=0, total_conviction_count=4,
        ),
        PERIODS,
    )
    assert result.seal.outcome is Outcome.LIKELY_ELIGIBLE


# ---------------------------------------------------------------------------
# waiting periods — R.C. 2953.32(B)(1)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "degree,fel,mis,seal_months,expunge_months",
    [
        ("MM", 0, 5, 6, 6),
        ("M1", 0, 1, 12, 12),
        ("F5", 5, 0, 12, 132),
        ("F4", 4, 0, 12, 132),
        ("F3", 3, 0, 36, 156),
    ],
)
def test_waiting_period_earliest_dates(degree, fel, mis, seal_months, expunge_months):
    discharge = date(2020, 3, 10)
    result = evaluate(
        inputs(
            degree_raw=degree,
            felony_degree=fel,
            misdemeanor_degree=mis,
            final_discharge_date=discharge,
            current_date=date(2019, 1, 1),  # before every clock, so both are pending
        ),
        PERIODS,
    )
    assert result.seal.earliest_date == add_months_round_down(discharge, seal_months)
    assert result.expunge.earliest_date == add_months_round_down(
        discharge, expunge_months
    )


def test_waiting_period_not_elapsed_is_ineligible_with_a_date():
    result = evaluate(
        inputs(final_discharge_date=date(2026, 6, 1), current_date=AS_OF), PERIODS
    )
    assert result.seal.outcome is Outcome.LIKELY_INELIGIBLE
    assert result.seal.earliest_date == date(2027, 6, 1)
    assert any(r.code == "waiting_period_not_elapsed" for r in result.seal.reasons)


@pytest.mark.parametrize(
    "degree,fel,seal_months,expunge_months",
    [("F5", 5, 12, 132), ("F4", 4, 12, 132), ("F3", 3, 36, 156)],
)
def test_felony_expungement_is_ten_years_after_the_sealing_date(
    degree, fel, seal_months, expunge_months
):
    """R.C. 2953.32(B)(1)(b)(iii) derives it; it is not a flat period."""
    discharge = date(2015, 1, 15)
    result = evaluate(
        inputs(
            degree_raw=degree, felony_degree=fel, misdemeanor_degree=0,
            felony_count=1, third_degree_felony_count=1 if degree == "F3" else 0,
            total_conviction_count=1,
            final_discharge_date=discharge, current_date=date(2016, 1, 1),
        ),
        PERIODS,
    )
    assert result.seal.earliest_date == add_months_round_down(discharge, seal_months)
    # The derived date and the flat configured period agree in the plain case.
    assert result.expunge.earliest_date == add_months_round_down(
        discharge, expunge_months
    )


def test_2921_43_record_pushes_felony_expungement_to_seventeen_years():
    """The seven-year sealing rule carries into expungement via the +10 offset.

    OJPC answer 9 says not to apply the seven-year rule *as* the expungement
    period, and it is not applied that way: the expungement date is ten years
    after whatever (B)(1)(a) sets the sealing date to, which here is seven
    years.
    """
    discharge = date(2015, 1, 15)
    result = evaluate(
        inputs(
            degree_raw="F5", felony_degree=5, misdemeanor_degree=0,
            felony_count=1, third_degree_felony_count=0, total_conviction_count=1,
            record_includes_2921_43=True,
            final_discharge_date=discharge, current_date=date(2016, 1, 1),
        ),
        PERIODS,
    )
    assert result.seal.earliest_date == add_months_round_down(discharge, 84)
    assert result.expunge.earliest_date == add_months_round_down(discharge, 84 + 120)


def test_registry_clock_carries_into_felony_expungement():
    """Chapter 2950 has no expungement period of its own, but it moves sealing."""
    result = evaluate(
        inputs(
            degree_raw="F5", felony_degree=5, misdemeanor_degree=0,
            felony_count=1, third_degree_felony_count=0, total_conviction_count=1,
            applicant_subject_to_chapter_2950_requirements=True,
            registry_requirements_end_date=date(2024, 5, 1),
            final_discharge_date=date(2010, 1, 1), current_date=AS_OF,
        ),
        PERIODS,
    )
    assert result.seal.earliest_date == date(2029, 5, 1)
    assert result.expunge.earliest_date == date(2039, 5, 1)


def test_misdemeanour_expungement_stays_a_flat_period():
    """(B)(1)(b)(i) and (ii) are flat; only felonies derive from sealing."""
    discharge = date(2015, 1, 15)
    result = evaluate(
        inputs(final_discharge_date=discharge, current_date=date(2015, 6, 1)),
        PERIODS,
    )
    assert result.expunge.earliest_date == add_months_round_down(discharge, 12)


def test_rc_2921_43_seven_year_rule_applies_to_sealing_only():
    """The spec is explicit that expungement gets no seven-year rule."""
    discharge = date(2020, 1, 1)
    result = evaluate(
        inputs(
            final_discharge_date=discharge,
            record_includes_2921_43=True,
            current_date=date(2021, 1, 1),
        ),
        PERIODS,
    )
    assert result.seal.earliest_date == add_months_round_down(discharge, 84)
    assert result.expunge.earliest_date == add_months_round_down(discharge, 12)


def test_registry_period_replaces_the_ordinary_one_even_when_earlier():
    """(B)(1)(a)(i) and (ii) open "Except as otherwise provided in ... (iv)".

    So the registry period displaces the ordinary one rather than running
    alongside it. Taking the later of the two would tell an applicant to wait
    when the statute has already made them eligible.
    """
    result = evaluate(
        inputs(
            final_discharge_date=date(2024, 1, 1),
            applicant_subject_to_chapter_2950_requirements=True,
            registry_requirements_end_date=date(2015, 1, 1),
            current_date=date(2026, 10, 23),
        ),
        PERIODS,
    )
    assert result.seal.earliest_date == date(2020, 1, 1)
    assert result.seal.outcome is Outcome.LIKELY_ELIGIBLE


def test_minor_misdemeanour_keeps_six_months_despite_registry():
    """(B)(1)(a)(v) carries no "except as provided in (iv)" carve-out."""
    discharge = date(2024, 1, 1)
    result = evaluate(
        inputs(
            degree_raw="MM", misdemeanor_degree=5,
            final_discharge_date=discharge,
            applicant_subject_to_chapter_2950_requirements=True,
            registry_requirements_end_date=date(2030, 1, 1),
            current_date=date(2026, 10, 23),
        ),
        PERIODS,
    )
    assert result.seal.earliest_date == add_months_round_down(discharge, 6)


def test_competing_2921_43_and_registry_periods_are_unresolved():
    """Nothing in the section says which of (iii) and (iv) governs."""
    result = evaluate(
        inputs(
            applicant_subject_to_chapter_2950_requirements=True,
            registry_requirements_end_date=date(2015, 1, 1),
            record_includes_2921_43=True,
        ),
        PERIODS,
    )
    assert result.seal.outcome is Outcome.NEEDS_REVIEW
    assert result.seal.earliest_date is None
    assert any(r.code == "competing_waiting_periods" for r in result.seal.reasons)


def test_registry_clock_is_measured_from_registration_end():
    result = evaluate(
        inputs(
            is_sexually_oriented_offense_under_rc_2950_01=False,
            applicant_subject_to_chapter_2950_requirements=True,
            registry_requirements_end_date=date(2024, 5, 1),
            final_discharge_date=date(2010, 1, 1),
            current_date=AS_OF,
        ),
        PERIODS,
    )
    # The later of the two clocks governs.
    assert result.seal.earliest_date == date(2029, 5, 1)
    assert result.seal.outcome is Outcome.LIKELY_INELIGIBLE


# ---------------------------------------------------------------------------
# unknown facts must never read as a legal conclusion
# ---------------------------------------------------------------------------


def test_unknown_degree_is_needs_review_not_ineligible():
    result = evaluate(inputs(degree_raw=None, felony_degree=None, misdemeanor_degree=None), PERIODS)
    assert result.seal.outcome is Outcome.NEEDS_REVIEW
    assert result.expunge.outcome is Outcome.NEEDS_REVIEW


def test_missing_discharge_date_is_needs_review():
    result = evaluate(inputs(final_discharge_date=None), PERIODS)
    assert result.seal.outcome is Outcome.NEEDS_REVIEW
    assert any(r.code == "discharge_date_missing" for r in result.seal.reasons)


def test_outstanding_fine_is_not_a_statutory_bar():
    """R.C. 2953.32 never makes an unpaid fine an eligibility condition.

    Its only fee reference is the application fee, and the grant conditions in
    (D)(2) do not mention one. What an outstanding sentence obligation bears on
    is whether final discharge has occurred, so this is review required, not a
    bar -- and the earliest date is withheld, because a date computed from a
    discharge that may not have happened would read as authoritative.
    """
    result = evaluate(
        inputs(outstanding_fine_or_fee_that_is_penalty_for_conviction=True),
        PERIODS,
    )
    assert result.seal.outcome is Outcome.NEEDS_REVIEW
    assert result.seal.earliest_date is None
    codes = {r.code for r in result.seal.reasons}
    assert "discharge_not_established" in codes
    assert "outstanding_penalty" not in codes


def test_unknown_money_owed_is_needs_review():
    result = evaluate(
        inputs(outstanding_fine_or_fee_that_is_penalty_for_conviction=None), PERIODS
    )
    assert result.seal.outcome is Outcome.NEEDS_REVIEW


def test_unknown_pending_charges_is_needs_review():
    result = evaluate(inputs(has_pending_criminal_charges=None), PERIODS)
    assert result.seal.outcome is Outcome.NEEDS_REVIEW


def test_registrable_without_end_date_is_needs_review():
    result = evaluate(
        inputs(
            applicant_subject_to_chapter_2950_requirements=True,
            registry_requirements_end_date=None,
        ),
        PERIODS,
    )
    assert result.seal.outcome is Outcome.NEEDS_REVIEW
    assert any(r.code == "registry_end_date_missing" for r in result.seal.reasons)


def test_definite_exclusion_outranks_unknown_facts():
    """An F1 is excluded whether or not the other facts are known."""
    result = evaluate(
        inputs(
            degree_raw="F1",
            felony_degree=1,
            misdemeanor_degree=0,
            has_pending_criminal_charges=None,
            victim_under_13_in_offense_circumstances=None,
        ),
        PERIODS,
    )
    assert result.seal.outcome is Outcome.LIKELY_INELIGIBLE


def other(**overrides) -> EligibilityInputs:
    """A charge that ended without a conviction, past every gate."""
    return inputs(
        **{
            "outcome": "dismissed",
            "same_act_produced_other_disposition": False,
            "case_has_conviction": False,
            "final_discharge_date": None,
            "total_conviction_count": 0,
            **overrides,
        }
    )


@pytest.mark.parametrize("outcome", ["dismissed", "acquitted"])
def test_an_acquittal_or_dismissal_has_no_waiting_period(outcome):
    result = evaluate(other(outcome=outcome), [])
    for remedy in (result.seal, result.expunge):
        assert remedy.outcome is Outcome.LIKELY_ELIGIBLE
        assert remedy.earliest_date is None
        assert "not promised" in remedy.explanation


@pytest.mark.parametrize(
    ("reported", "expected"),
    [
        (date(2024, 10, 23), Outcome.LIKELY_ELIGIBLE),
        (date(2024, 10, 24), Outcome.LIKELY_INELIGIBLE),
        (None, Outcome.NEEDS_REVIEW),
    ],
)
def test_a_no_bill_waits_two_years_from_the_report(reported, expected):
    charge = other(outcome="ignored", no_bill_report_date=reported)
    result = evaluate(charge, [])
    assert result.seal.outcome is expected
    assert result.expunge.outcome is expected
    asked = "no_bill_report_date" in {m.field for m in charge.missing()}
    assert asked is (reported is None)


F3 = {"degree_raw": "F3", "felony_degree": 3, "misdemeanor_degree": 0}


@pytest.mark.parametrize(
    ("facts", "code"),
    [
        ({"statute_chapter": "4511"}, "traffic_33"),
        ({"is_felony_offense_of_violence": True}, "violence_33"),
        (
            {
                "is_sexually_oriented_offense_under_rc_2950_01": True,
                "applicant_subject_to_chapter_2950_requirements": True,
            },
            "registry_33",
        ),
        ({"victim_under_13_in_offense_circumstances": True}, "under_13_33"),
        (
            {"degree_raw": "F2", "felony_degree": 2, "misdemeanor_degree": 0},
            "felony_degree_33",
        ),
        # No degree limit, unlike R.C. 2953.32.
        (
            {
                "statute_chapter": "2919",
                "statute_section": "25",
                "degree_raw": "M4",
                "misdemeanor_degree": 4,
            },
            "domestic_violence_33",
        ),
        ({"statute_chapter": "2919", "statute_section": "27"}, "domestic_violence_33"),
    ],
)
def test_the_expungement_list_bars_dismissals_only(facts, code):
    """(C)(1) names dismissed and no-billed cases, and never limits sealing."""
    dismissed = evaluate(other(**facts), [])
    assert dismissed.seal.outcome is Outcome.LIKELY_ELIGIBLE
    assert dismissed.expunge.outcome is Outcome.LIKELY_INELIGIBLE
    assert [r.code for r in dismissed.expunge.reasons] == [code]
    acquitted = evaluate(other(outcome="acquitted", **facts), [])
    assert acquitted.expunge.outcome is Outcome.LIKELY_ELIGIBLE


def test_what_2953_33_does_not_carry_over_from_2953_32():
    theft_in_office = other(statute_chapter="2921", statute_section="41")
    nonsupport = other(
        statute_chapter="2919",
        statute_section="21",
        is_nonsupport_statute=True,
        victim_under_13_in_offense_circumstances=True,
    )
    for charge in (theft_in_office, nonsupport):
        assert evaluate(charge, []).expunge.outcome is Outcome.LIKELY_ELIGIBLE


@pytest.mark.parametrize(
    ("felonies", "third_degree", "total", "expected"),
    [
        (0, 0, 9, Outcome.LIKELY_ELIGIBLE),
        (1, 1, 3, Outcome.LIKELY_ELIGIBLE),
        (1, 0, 9, Outcome.LIKELY_ELIGIBLE),
        # Could reach the limit, depending on which convictions are "prior".
        (1, 1, 4, Outcome.NEEDS_REVIEW),
        (2, 0, 2, Outcome.NEEDS_REVIEW),
        (None, None, None, Outcome.NEEDS_REVIEW),
    ],
)
def test_the_third_degree_limit(felonies, third_degree, total, expected):
    charge = other(
        **F3,
        felony_count=felonies,
        third_degree_felony_count=third_degree,
        total_conviction_count=total,
    )
    assert evaluate(charge, []).expunge.outcome is expected
    assert evaluate(charge, []).seal.outcome is Outcome.LIKELY_ELIGIBLE
    assert bool(charge.missing()) is (expected is Outcome.NEEDS_REVIEW)


def test_pending_charges_hold_a_non_conviction():
    blocked = evaluate(other(has_pending_criminal_charges=True), [])
    assert blocked.seal.outcome is Outcome.LIKELY_INELIGIBLE
    assert blocked.seal.reasons[0].code == "pending_charges"
    unknown = evaluate(other(has_pending_criminal_charges=None), [])
    assert unknown.seal.outcome is Outcome.NEEDS_REVIEW


@pytest.mark.parametrize(
    ("facts", "code", "gap"),
    [
        ({"outcome": "unknown"}, "outcome_unknown", "outcome"),
        ({"outcome": "other"}, "outcome_not_covered", "outcome_review"),
        (
            {"case_has_conviction": True},
            "same_case_conviction",
            "same_case_disposition_review",
        ),
        (
            {"case_has_conviction": None},
            "same_case_conviction",
            "same_case_disposition_review",
        ),
    ],
)
def test_the_gates_in_front_of_2953_33(facts, code, gap):
    """Each one stops the answer and names itself as the only open question."""
    charge = other(**facts)
    result = evaluate(charge, [])
    for remedy in (result.seal, result.expunge):
        assert remedy.outcome is Outcome.NEEDS_REVIEW
        assert [r.code for r in remedy.reasons] == [code]
    assert [m.field for m in charge.missing()] == [gap]


def test_non_conviction_with_a_sibling_disposition_goes_to_attorney_review():
    """The law team's gate: R.C. 2953.61 ties charges from one act together."""
    result = evaluate(
        inputs(outcome="dismissed", same_act_produced_other_disposition=True),
        PERIODS,
    )
    assert result.seal.outcome is Outcome.NEEDS_REVIEW
    assert any(
        r.code == "same_act_multiple_dispositions" for r in result.seal.reasons
    )
    assert result.seal.reasons[0].citation == "R.C. 2953.61"


def test_non_conviction_with_the_same_act_question_open_is_not_closed_out():
    """Unknown routes to review too: only a clean no reaches R.C. 2953.33."""
    result = evaluate(inputs(outcome="acquitted"), PERIODS)
    assert result.seal.outcome is Outcome.NEEDS_REVIEW
    cond = result.seal.conditions[-1]
    assert cond.code == "same_act_multiple_dispositions"
    assert cond.status is ConditionStatus.UNKNOWN
    assert cond.phase == "scope"


def test_missing_lists_the_unresolved_fields():
    gaps = {m.field for m in inputs(final_discharge_date=None, degree_raw=None).missing()}
    assert "final_discharge_date" in gaps
    assert "degree" in gaps


def test_every_outcome_carries_a_citation():
    """CLAUDE.md: the system must explain its reasoning, not emit a verdict."""
    for case in (
        inputs(),
        inputs(degree_raw="F1", felony_degree=1, misdemeanor_degree=0),
        inputs(final_discharge_date=None),
        inputs(statute_chapter="4511"),
    ):
        result = evaluate(case, PERIODS)
        for remedy in (result.seal, result.expunge):
            assert remedy.reasons, f"{remedy.outcome} had no reasons"
            for reason in remedy.reasons:
                assert reason.citation, f"{reason.code} had no citation"


# ---------------------------------------------------------------------------
# decision-logic transparency (conditions + explanation)
# ---------------------------------------------------------------------------


def _by_code(conditions):
    return {c.code: c for c in conditions}


def test_failed_exclusion_is_a_failed_condition_with_matching_reason():
    result = evaluate(
        inputs(degree_raw="F1", felony_degree=1, misdemeanor_degree=0),
        PERIODS,
    )
    assert result.seal.outcome is Outcome.LIKELY_INELIGIBLE
    assert any(r.code == "felony_degree_excluded" for r in result.seal.reasons)
    cond = _by_code(result.seal.conditions)["felony_degree_excluded"]
    assert cond.status is ConditionStatus.FAILED
    assert "ineligible" in result.seal.explanation.lower()
    # Later phases are not invented after a decisive exclusion.
    assert "waiting_period_elapsed" not in _by_code(result.seal.conditions)
    assert "waiting_period_not_elapsed" not in _by_code(result.seal.conditions)


def test_cleared_exclusions_appear_as_passed_when_eligible():
    result = evaluate(inputs(), PERIODS)
    assert result.seal.outcome is Outcome.LIKELY_ELIGIBLE
    by_code = _by_code(result.seal.conditions)
    assert by_code["felony_degree_excluded"].status is ConditionStatus.PASSED
    assert by_code["traffic_excluded"].status is ConditionStatus.PASSED
    assert by_code["waiting_period_elapsed"].status is ConditionStatus.PASSED
    assert "no modeled statutory bar" in result.seal.explanation.lower()
    assert result.seal.as_dict()["conditions"]
    assert result.seal.as_dict()["explanation"]


def test_unknown_exclusion_is_not_treated_as_failed():
    result = evaluate(
        inputs(victim_under_13_in_offense_circumstances=None),
        PERIODS,
    )
    cond = _by_code(result.seal.conditions)["under_13_excluded"]
    assert cond.status is ConditionStatus.UNKNOWN
    assert cond.status is not ConditionStatus.FAILED
    assert result.seal.outcome is Outcome.NEEDS_REVIEW
    assert "could not be determined" in result.seal.explanation.lower()


def test_waiting_period_not_elapsed_is_failed_condition():
    result = evaluate(inputs(final_discharge_date=date(2026, 1, 1)), PERIODS)
    assert result.seal.outcome is Outcome.LIKELY_INELIGIBLE
    assert result.seal.earliest_date is not None
    cond = _by_code(result.seal.conditions)["waiting_period_not_elapsed"]
    assert cond.status is ConditionStatus.FAILED
    assert "not yet eligible" in result.seal.explanation.lower()


def test_sealing_only_not_applicable_on_seal_remedy():
    result = evaluate(inputs(), PERIODS)
    seal_cond = _by_code(result.seal.conditions)["sealing_only_category"]
    assert seal_cond.status is ConditionStatus.NOT_APPLICABLE
    expunge_cond = _by_code(result.expunge.conditions)["sealing_only_category"]
    assert expunge_cond.status is ConditionStatus.PASSED


def test_explanation_matches_outcome_for_each_remedy():
    cases = (
        inputs(),
        inputs(degree_raw="F1", felony_degree=1, misdemeanor_degree=0),
        inputs(final_discharge_date=date(2026, 1, 1)),
        inputs(victim_under_13_in_offense_circumstances=None),
        inputs(outcome="dismissed"),
    )
    for case in cases:
        result = evaluate(case, PERIODS)
        for remedy in (result.seal, result.expunge):
            assert remedy.explanation
            if remedy.outcome is Outcome.LIKELY_ELIGIBLE:
                assert "no modeled statutory bar" in remedy.explanation.lower()
            elif remedy.outcome is Outcome.LIKELY_INELIGIBLE and remedy.earliest_date:
                assert "not yet eligible" in remedy.explanation.lower()
            elif remedy.outcome is Outcome.LIKELY_INELIGIBLE:
                assert "ineligible" in remedy.explanation.lower()
            else:
                assert (
                    "could not be determined" in remedy.explanation.lower()
                    or "requires review" in remedy.explanation.lower()
                    or "not a conviction" in remedy.explanation.lower()
                )


# ---------------------------------------------------------------------------
# database integration
# ---------------------------------------------------------------------------


@pytest.fixture
def db() -> sqlite3.Connection:
    connection = connect(":memory:")
    apply_schema(connection)
    ensure_rules_ready(connection)
    yield connection
    connection.close()


def _client(connection: sqlite3.Connection, name: str = "Synthetic Client") -> int:
    return int(
        connection.execute(
            "INSERT INTO clients (full_name) VALUES (?) RETURNING id", (name,)
        ).fetchone()[0]
    )


def _charge(
    connection: sqlite3.Connection,
    client_id: int,
    *,
    case_number: str,
    statute: str,
    degree: str,
    discharge: str | None,
    money_owed: int | None = 0,
    outcome: str = "convicted",
) -> int:
    case_id = int(
        connection.execute(
            """
            INSERT INTO cases (client_id, court, case_number, status, case_category)
            VALUES (?, 'Hamilton County', ?, 'closed', 'criminal') RETURNING id
            """,
            (client_id, case_number),
        ).fetchone()[0]
    )
    return int(
        connection.execute(
            """
            INSERT INTO charges
                (case_id, raw_offense_text, raw_statute_code, degree, outcome,
                 final_discharge_date, money_owed)
            VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id
            """,
            (case_id, statute, statute, degree, outcome, discharge, money_owed),
        ).fetchone()[0]
    )


def _fact(
    connection: sqlite3.Connection,
    client_id: int,
    name: str,
    value: str,
    charge_id: int | None = None,
    status: str = "staff_confirmed",
) -> None:
    connection.execute(
        """
        INSERT INTO facts
            (client_id, charge_id, fact_name, value, status, recorded_by)
        VALUES (?, ?, ?, ?, ?, 'test')
        """,
        (client_id, charge_id, name, value, status),
    )


def _resolve(connection: sqlite3.Connection, client_id: int, charge_ids) -> None:
    """Supply the human facts the engine cannot scrape."""
    _fact(connection, client_id, "pending_charges_elsewhere", "false")
    for charge_id in charge_ids:
        _fact(connection, client_id, "victim_under_13", "false", charge_id)
        _fact(connection, client_id, "registry_subject", "false", charge_id)
        # R.C. 2953.16(B): a charge caught by (A)(1)(a) is a question until an
        # attorney rules the exception out, so a test that wants a settled
        # record has to answer it like any other human fact.
        _fact(connection, client_id, "traffic_exception", "true", charge_id)
    connection.commit()
    map_charges_to_offenses(connection)


def test_seed_is_idempotent(db):
    from eligibility.seed import seed_ruleset

    first = seed_ruleset(db)
    second = seed_ruleset(db)
    assert first == second
    assert db.execute("SELECT COUNT(*) FROM rulesets").fetchone()[0] == 1


def test_seeded_ruleset_is_not_published(db):
    """An unreviewed ruleset must not satisfy the published gate."""
    from eligibility import RulesetUnavailable, select_ruleset

    with pytest.raises(RulesetUnavailable):
        select_ruleset(db, require_published=True)

    ruleset = select_ruleset(db, require_published=False)
    assert ruleset["status"] == "in_review"
    assert ruleset["approved_by"] is None


def test_unmapped_statute_is_needs_review_not_eligible(db):
    """A statute absent from the ruleset is never assumed unflagged."""
    client_id = _client(db)
    charge_id = _charge(
        db,
        client_id,
        case_number="B-900",
        statute="9999-99",
        degree="M1",
        discharge="2010-01-01",
    )
    _resolve(db, client_id, [charge_id])
    payload = evaluate_client(
        db, client_id=client_id, as_of_date=AS_OF, require_published=False
    )
    entry = payload["charges"][0]
    assert entry["default"]["seal"]["outcome"] == Outcome.NEEDS_REVIEW.value
    assert "charge_offenses" in {m["field"] for m in entry["missing_facts"]}


def test_end_to_end_mixed_record(db):
    client_id = _client(db)
    theft = _charge(
        db, client_id, case_number="B-001", statute="2913-02",
        degree="M1", discharge="2015-01-15",
    )
    ovi = _charge(
        db, client_id, case_number="B-002", statute="4511-19",
        degree="M1", discharge="2016-03-01",
    )
    dv = _charge(
        db, client_id, case_number="B-003", statute="2919-25",
        degree="M4", discharge="2018-06-30",
    )
    _resolve(db, client_id, [theft, ovi, dv])

    payload = evaluate_client(
        db, client_id=client_id, as_of_date=AS_OF, require_published=False
    )
    by_id = {entry["charge_id"]: entry for entry in payload["charges"]}

    assert by_id[theft]["default"]["seal"]["outcome"] == Outcome.LIKELY_ELIGIBLE.value
    assert by_id[theft]["default"]["expunge"]["outcome"] == Outcome.LIKELY_ELIGIBLE.value

    assert by_id[ovi]["default"]["seal"]["outcome"] == Outcome.LIKELY_INELIGIBLE.value
    assert any(
        r["code"] == "traffic_excluded"
        for r in by_id[ovi]["default"]["seal"]["reasons"]
    )

    # The seeded domestic_violence flag has to make DV M4 sealing-only.
    assert by_id[dv]["default"]["seal"]["outcome"] == Outcome.LIKELY_ELIGIBLE.value
    assert by_id[dv]["default"]["expunge"]["outcome"] == Outcome.LIKELY_INELIGIBLE.value
    assert any(
        r["code"] == "sealing_only_category"
        for r in by_id[dv]["default"]["expunge"]["reasons"]
    )

    assert payload["legal_validation_pending"] is True


def test_evaluation_is_persisted_for_audit(db):
    client_id = _client(db)
    charge_id = _charge(
        db, client_id, case_number="B-010", statute="2913-02",
        degree="M1", discharge="2015-01-15",
    )
    _resolve(db, client_id, [charge_id])
    payload = evaluate_client(
        db, client_id=client_id, as_of_date=AS_OF, require_published=False,
        run_by="pytest",
    )

    row = db.execute(
        """
        SELECT engine_version, as_of_date, input_sha256, run_by
        FROM evaluations WHERE id = ?
        """,
        (payload["evaluation_id"],),
    ).fetchone()
    assert row["as_of_date"] == AS_OF.isoformat()
    assert row["input_sha256"] == payload["input_sha256"]
    assert row["run_by"] == "pytest"

    remedies = {
        r["remedy"]
        for r in db.execute(
            "SELECT remedy FROM evaluation_results WHERE evaluation_id = ?",
            (payload["evaluation_id"],),
        )
    }
    assert remedies == {"seal", "expunge"}


def test_same_inputs_hash_identically(db):
    client_id = _client(db)
    charge_id = _charge(
        db, client_id, case_number="B-011", statute="2913-02",
        degree="M1", discharge="2015-01-15",
    )
    _resolve(db, client_id, [charge_id])
    first = evaluate_client(
        db, client_id=client_id, as_of_date=AS_OF, require_published=False
    )
    second = evaluate_client(
        db, client_id=client_id, as_of_date=AS_OF, require_published=False
    )
    assert first["input_sha256"] == second["input_sha256"]


def test_two_felonies_leaves_the_f3_to_the_attorney(db):
    """Two felonies is the disputed zone, so the engine must not decide it."""
    client_id = _client(db)
    f3 = _charge(
        db, client_id, case_number="B-020", statute="2913-02",
        degree="F3", discharge="2010-01-01",
    )
    f5 = _charge(
        db, client_id, case_number="B-021", statute="2913-31",
        degree="F5", discharge="2010-01-01",
    )
    _resolve(db, client_id, [f3, f5])
    payload = evaluate_client(
        db, client_id=client_id, as_of_date=AS_OF, require_published=False
    )
    by_id = {entry["charge_id"]: entry for entry in payload["charges"]}
    assert by_id[f3]["default"]["seal"]["outcome"] == Outcome.NEEDS_REVIEW.value
    assert any(
        r["code"] == "third_degree_felony_count_excluded_unknown"
        for r in by_id[f3]["default"]["seal"]["reasons"]
    )


def test_discretionary_clump_reports_both_scenarios(db):
    """R.C. 2953.32(A)(1)(i): the court may decline same-proceeding grouping."""
    client_id = _client(db)
    f3 = _charge(
        db, client_id, case_number="B-030", statute="2913-02",
        degree="F3", discharge="2010-01-01",
    )
    f5 = _charge(
        db, client_id, case_number="B-031", statute="2913-31",
        degree="F5", discharge="2010-01-01",
    )
    _resolve(db, client_id, [f3, f5])

    group_id = int(
        db.execute(
            """
            INSERT INTO clump_groups (client_id, basis, created_by)
            VALUES (?, 'same_proceeding_3_months', 'test') RETURNING id
            """,
            (client_id,),
        ).fetchone()[0]
    )
    for charge_id in (f3, f5):
        db.execute(
            "INSERT INTO clump_members (clump_group_id, charge_id) VALUES (?, ?)",
            (group_id, charge_id),
        )
    db.commit()

    payload = evaluate_client(
        db, client_id=client_id, as_of_date=AS_OF, require_published=False
    )
    entry = next(e for e in payload["charges"] if e["charge_id"] == f3)
    assert "scenarios" in entry
    # Grouped: one felony, so the F3 survives. Not grouped: two, so it does not.
    assert entry["scenarios"]["clumped"]["seal"]["outcome"] == Outcome.LIKELY_ELIGIBLE.value
    assert (
        entry["scenarios"]["not_clumped"]["seal"]["outcome"]
        == Outcome.NEEDS_REVIEW.value
    )


def test_unknown_degree_anywhere_blocks_the_felony_count(db):
    """A count built on unknown degrees is not a count."""
    client_id = _client(db)
    f3 = _charge(
        db, client_id, case_number="B-040", statute="2913-02",
        degree="F3", discharge="2010-01-01",
    )
    mystery = _charge(
        db, client_id, case_number="B-041", statute="2913-31",
        degree="unknown", discharge="2010-01-01",
    )
    _resolve(db, client_id, [f3, mystery])
    payload = evaluate_client(
        db, client_id=client_id, as_of_date=AS_OF, require_published=False
    )
    by_id = {entry["charge_id"]: entry for entry in payload["charges"]}
    assert by_id[f3]["default"]["seal"]["outcome"] == Outcome.NEEDS_REVIEW.value
    assert "conviction_counts" in {m["field"] for m in by_id[f3]["missing_facts"]}


def test_statutory_degree_fills_a_docket_that_printed_none(db):
    """The real failure this exists for: a docket with no F/M token.

    B 1700608 prints 'AGGRAVATED ROBBERY 2911-01A1 ORCN' and no degree, which
    left every charge on it unassessable. R.C. 2911.01(C) fixes the degree, so
    the ruleset can supply it.
    """
    client_id = _client(db)
    charge_id = _charge(
        db,
        client_id,
        case_number="SYN-DEG-1",
        statute="2911-01A1",
        degree=None,
        discharge="2015-01-01",
    )
    map_charges_to_offenses(db)

    inputs, _ = load_charge_inputs(db, client_id=client_id, ruleset_id=1)[0]
    assert inputs.charge_id == charge_id
    assert inputs.degree_raw == "F1"
    assert inputs.degree_source == "ruleset"
    assert inputs.degree_citation == "R.C. 2911.01(C)"
    # The gap the docket left is closed.
    assert "degree" not in {gap.field for gap in inputs.missing()}


def test_a_statute_that_varies_is_never_derived(db):
    """Theft turns on value, so no degree may be inferred from the section."""
    client_id = _client(db)
    _charge(
        db,
        client_id,
        case_number="SYN-DEG-2",
        statute="2913-02",
        degree=None,
        discharge="2015-01-01",
    )
    map_charges_to_offenses(db)

    inputs, _ = load_charge_inputs(db, client_id=client_id, ruleset_id=1)[0]
    assert inputs.degree_raw is None
    assert inputs.felony_degree is None and inputs.misdemeanor_degree is None
    # Read-and-varies is reported as such, which is not the same as a statute
    # nobody has read: that one leaves source and citation None. The reviewer
    # gets told which fact would settle the degree rather than just that one
    # is missing.
    assert inputs.degree_source == "ruleset_varies"
    assert inputs.degree_citation == "R.C. 2913.02(B)"
    gaps = {gap.field: gap for gap in inputs.missing()}
    assert "degree" in gaps
    assert "value of the property" in gaps["degree"].prompt


def test_a_reviewer_supplied_degree_closes_the_varies_gap(db):
    """Item 1 of the law team's answers, end to end.

    Theft turns on the value and type of the property, so neither the docket
    nor the ruleset can fix the degree. The recommendation is to read it off
    the judgment of conviction, which is what this fact carries.
    """
    client_id = _client(db)
    charge_id = _charge(
        db,
        client_id,
        case_number="SYN-DEG-3",
        statute="2913-02",
        degree=None,
        discharge="2015-01-01",
    )
    _fact(db, client_id, "degree", "M1", charge_id)
    db.commit()
    map_charges_to_offenses(db)

    inputs, _ = load_charge_inputs(db, client_id=client_id, ruleset_id=1)[0]
    assert inputs.degree_raw == "M1"
    assert inputs.misdemeanor_degree == 1 and inputs.felony_degree == 0
    # Provenance: an entered degree must never read as one the court printed.
    assert inputs.degree_source == "reviewer"
    assert "degree" not in {gap.field for gap in inputs.missing()}


def test_a_reviewer_supplied_degree_outranks_the_docket(db):
    """The judgment of conviction is the better authority on degree.

    A scraped docket token can be wrong, and the attorney answering this is
    reading the document that fixed the degree in the first place. Recorded as
    'reviewer' so the override is visible rather than silent.
    """
    client_id = _client(db)
    charge_id = _charge(
        db,
        client_id,
        case_number="SYN-DEG-4",
        statute="2913-02",
        degree="F3",
        discharge="2015-01-01",
    )
    _fact(db, client_id, "degree", "M1", charge_id)
    db.commit()
    map_charges_to_offenses(db)

    inputs, _ = load_charge_inputs(db, client_id=client_id, ruleset_id=1)[0]
    assert inputs.degree_raw == "M1"
    assert inputs.degree_source == "reviewer"


def test_a_degree_fact_recorded_as_unknown_leaves_the_gap_open(db):
    """status='unknown' is an answer of 'we could not tell', not a degree."""
    client_id = _client(db)
    charge_id = _charge(
        db,
        client_id,
        case_number="SYN-DEG-5",
        statute="2913-02",
        degree=None,
        discharge="2015-01-01",
    )
    _fact(db, client_id, "degree", None, charge_id, status="unknown")
    db.commit()
    map_charges_to_offenses(db)

    inputs, _ = load_charge_inputs(db, client_id=client_id, ruleset_id=1)[0]
    assert inputs.degree_raw is None
    assert inputs.degree_source == "ruleset_varies"
    assert "degree" in {gap.field for gap in inputs.missing()}


def test_a_degree_fact_on_another_charge_does_not_leak(db):
    """A degree is per-charge: one judgment cannot settle a different count."""
    client_id = _client(db)
    answered = _charge(
        db, client_id, case_number="SYN-DEG-6", statute="2913-02",
        degree=None, discharge="2015-01-01",
    )
    untouched = _charge(
        db, client_id, case_number="SYN-DEG-7", statute="2913-02",
        degree=None, discharge="2015-01-01",
    )
    _fact(db, client_id, "degree", "M1", answered)
    db.commit()
    map_charges_to_offenses(db)

    loaded = {
        pair[0].charge_id: pair[0]
        for pair in load_charge_inputs(db, client_id=client_id, ruleset_id=1)
    }
    assert loaded[answered].degree_raw == "M1"
    assert loaded[untouched].degree_raw is None
    assert "degree" in {gap.field for gap in loaded[untouched].missing()}


def test_a_client_level_degree_fact_is_inert(db):
    """A degree belongs to one judgment, so it cannot be a client-wide answer.

    The API refuses to write one. This covers a row inserted another way:
    it must be ignored, not spread across every charge on the record.
    """
    client_id = _client(db)
    _charge(
        db, client_id, case_number="SYN-DEG-8", statute="2913-02",
        degree=None, discharge="2015-01-01",
    )
    _fact(db, client_id, "degree", "F1", None)
    db.commit()
    map_charges_to_offenses(db)

    inputs, _ = load_charge_inputs(db, client_id=client_id, ruleset_id=1)[0]
    assert inputs.degree_raw is None
    assert inputs.degree_source == "ruleset_varies"
    assert "degree" in {gap.field for gap in inputs.missing()}


def test_a_reviewer_can_confirm_sexual_motivation(db):
    """Item 4. R.C. 2903.04(A) is sexually oriented only on the case facts.

    What is asked is whether the court records establish it, which a reviewer
    can read off the judgment, plea or verdict. The tool never evaluates the
    underlying conduct against the R.C. 2950.01 standard itself.
    """
    client_id = _client(db)
    charge_id = _charge(
        db,
        client_id,
        case_number="SYN-SM-1",
        statute="2903-04A",
        degree="F1",
        discharge="2015-01-01",
    )
    _fact(db, client_id, "sexual_motivation", "true", charge_id)
    db.commit()
    map_charges_to_offenses(db)

    inputs, _ = load_charge_inputs(db, client_id=client_id, ruleset_id=1)[0]
    assert inputs.sexually_oriented_needs_fact_check is True
    assert inputs.is_sexually_oriented_offense_under_rc_2950_01 is True
    assert "sexual_motivation" not in {gap.field for gap in inputs.missing()}


def test_a_reviewer_can_rule_out_sexual_motivation(db):
    """'No' has to be recordable as False, not left as unknown."""
    client_id = _client(db)
    charge_id = _charge(
        db,
        client_id,
        case_number="SYN-SM-2",
        statute="2903-04A",
        degree="F1",
        discharge="2015-01-01",
    )
    _fact(db, client_id, "sexual_motivation", "false", charge_id)
    db.commit()
    map_charges_to_offenses(db)

    inputs, _ = load_charge_inputs(db, client_id=client_id, ruleset_id=1)[0]
    assert inputs.is_sexually_oriented_offense_under_rc_2950_01 is False
    assert "sexual_motivation" not in {gap.field for gap in inputs.missing()}


def test_an_unanswered_sexual_motivation_stays_unknown(db):
    """No fact means no conclusion. The charge keeps asking."""
    client_id = _client(db)
    _charge(
        db,
        client_id,
        case_number="SYN-SM-3",
        statute="2903-04A",
        degree="F1",
        discharge="2015-01-01",
    )
    map_charges_to_offenses(db)

    inputs, _ = load_charge_inputs(db, client_id=client_id, ruleset_id=1)[0]
    assert inputs.is_sexually_oriented_offense_under_rc_2950_01 is None
    assert "sexual_motivation" in {gap.field for gap in inputs.missing()}


def test_a_non_conviction_is_not_asked_rc_2953_32_questions(db):
    """R.C. 2953.33 asks for less, and for nothing until the gate is answered."""
    client_id = _client(db)
    _charge(
        db,
        client_id,
        case_number="SYN-ACQUITTED",
        statute="2913-02",
        degree="M1",
        discharge=None,
        outcome="acquitted",
    )
    map_charges_to_offenses(db)

    inputs, _ = load_charge_inputs(db, client_id=client_id, ruleset_id=1)[0]
    gaps = inputs.missing()
    assert [g.field for g in gaps] == ["same_act_other_disposition"]
    assert gaps[0].citation == "R.C. 2953.61"

    settled = replace(inputs, same_act_produced_other_disposition=False)
    assert [g.field for g in settled.missing()] == ["pending_charges_elsewhere"]
    answered = replace(settled, has_pending_criminal_charges=False)
    assert answered.missing() == []
    assert evaluate(answered, []).seal.outcome is Outcome.LIKELY_ELIGIBLE


def test_the_rest_of_the_case_is_read_from_the_record(db):
    """A conviction or an unread outcome beside a dismissal is not missed."""
    client_id = _client(db)
    for number, outcome in enumerate(("dismissed", "acquitted"), 1):
        _charge(
            db,
            client_id,
            case_number=f"SYN-SIBLING-{number}",
            statute="2913-02",
            degree="F3",
            discharge=None,
            outcome=outcome,
        )
    dismissed_case = db.execute(
        "SELECT id FROM cases WHERE case_number = 'SYN-SIBLING-1'"
    ).fetchone()[0]

    def loaded():
        return load_charge_inputs(db, client_id=client_id, ruleset_id=1)[0][0]

    assert loaded().case_has_conviction is False
    assert loaded().prior_felonies_within_limit is True
    sibling = db.execute(
        """
        INSERT INTO charges (case_id, count_number, raw_offense_text, degree, outcome)
        VALUES (?, 2, 'SYNTHETIC', 'M1', 'unknown') RETURNING id
        """,
        (dismissed_case,),
    ).fetchone()[0]
    assert loaded().case_has_conviction is None
    # It may be one more conviction, so the count is not complete either.
    assert loaded().prior_felonies_within_limit is None
    db.execute("UPDATE charges SET outcome = 'convicted' WHERE id = ?", (sibling,))
    assert loaded().case_has_conviction is True


def test_a_conviction_still_gets_the_full_question_set(db):
    """The suppression must be confined to non-convictions."""
    client_id = _client(db)
    _charge(
        db,
        client_id,
        case_number="SYN-CONVICTED",
        statute="2913-02",
        degree="M1",
        discharge=None,
        outcome="convicted",
    )
    map_charges_to_offenses(db)

    inputs, _ = load_charge_inputs(db, client_id=client_id, ruleset_id=1)[0]
    fields = {g.field for g in inputs.missing()}
    assert "outcome" not in fields
    assert {"final_discharge_date", "victim_under_13"} <= fields


def test_an_unread_statute_is_distinguishable_from_one_that_varies(db):
    """Nobody-read-it and read-and-it-derives must not look the same.

    Both leave degree unknown, but only one of them can tell a reviewer what
    to go and find. Collapsing them would throw away the research.
    """
    client_id = _client(db)
    _charge(
        db,
        client_id,
        case_number="SYN-DEG-UNREAD",
        statute="9999-99",
        degree=None,
        discharge="2015-01-01",
    )
    map_charges_to_offenses(db)

    inputs, _ = load_charge_inputs(db, client_id=client_id, ruleset_id=1)[0]
    assert inputs.degree_raw is None
    assert inputs.degree_source is None
    assert inputs.degree_note is None
    gaps = {gap.field: gap for gap in inputs.missing()}
    assert "degree" in gaps
    assert "The statute derives it" not in gaps["degree"].prompt


def test_a_newly_classified_statute_supplies_its_degree(db):
    """Burglary (A)(1) is F2 under R.C. 2911.12(D), so the docket need not say so.

    Guards the statutory read: the ruleset now classifies every section it
    carries, and a charge whose docket omitted the degree is assessable from
    the statute alone.
    """
    client_id = _client(db)
    _charge(
        db,
        client_id,
        case_number="SYN-DEG-BURGLARY",
        statute="2911-12A1",
        degree=None,
        discharge="2015-01-01",
    )
    map_charges_to_offenses(db)

    inputs, _ = load_charge_inputs(db, client_id=client_id, ruleset_id=1)[0]
    assert inputs.degree_raw == "F2"
    assert inputs.felony_degree == 2
    assert inputs.degree_source == "ruleset"
    assert inputs.degree_citation == "R.C. 2911.12(D)"
    assert "degree" not in {gap.field for gap in inputs.missing()}


def test_docket_degree_beats_the_statutory_one(db):
    """What the court printed wins, and is recorded as having come from it."""
    client_id = _client(db)
    _charge(
        db,
        client_id,
        case_number="SYN-DEG-3",
        statute="2911-01A1",
        degree="F2",
        discharge="2015-01-01",
    )
    map_charges_to_offenses(db)

    inputs, _ = load_charge_inputs(db, client_id=client_id, ruleset_id=1)[0]
    assert inputs.degree_raw == "F2"
    assert inputs.degree_source == "docket"


def test_mapping_upgrades_to_a_subsection_row(db):
    """Robbery is F2 or F3 by division, so the subsection row is the useful one.

    A charge mapped before the ruleset gained subsection rows must be moved
    onto the exact one, or the research never reaches it.
    """
    client_id = _client(db)
    charge_id = _charge(
        db,
        client_id,
        case_number="SYN-DEG-4",
        statute="2911-02A2",
        degree=None,
        discharge="2015-01-01",
    )
    # Force the pre-research state: mapped to the whole-section row.
    section_row = db.execute(
        "SELECT id FROM offenses WHERE section = '2911.02' AND subsection = ''"
    ).fetchone()[0]
    db.execute("DELETE FROM charge_offenses WHERE charge_id = ?", (charge_id,))
    db.execute(
        "INSERT INTO charge_offenses (charge_id, offense_id) VALUES (?, ?)",
        (charge_id, section_row),
    )
    db.commit()

    map_charges_to_offenses(db)

    inputs, _ = load_charge_inputs(db, client_id=client_id, ruleset_id=1)[0]
    assert inputs.degree_raw == "F2", "R.C. 2911.02(B) makes (A)(2) a second-degree felony"
    assert inputs.degree_source == "ruleset"
