"""The flowchart on the Law Rules page has to say what the engine does.

Each chart is walked for thousands of generated charges and compared with
`rules.evaluate`: same conditions in the same order, same answer, same date. If
this fails after an engine change, the chart in eligibility/flowchart.py needs
the same change. Do not loosen the comparison to get it passing.
"""

from __future__ import annotations

import random
from dataclasses import fields, replace
from datetime import date

import pytest

from eligibility.flowchart import (
    NEXT,
    build_flowchart,
    build_non_conviction_flowchart,
    flowchart_payload,
    walk,
)
from eligibility.inputs import DEGREE_MAP, EligibilityInputs
from eligibility.rules import ConditionStatus, WaitingPeriod, evaluate
from eligibility.seed import load_seed_file

TRI = (True, False, None)
BOTH = (True, False)
DATES = (None, date(2005, 1, 31), date(2015, 6, 1), date(2022, 2, 28), date(2026, 8, 1))
COUNTS = (None, 0, 1, 2, 3, 5)

# Every input that can change an answer, with the values worth trying.
VARIED = {
    "statute_chapter": ("2913", "4511", "4513", "2919", "2921", None),
    "statute_section": ("02", "25", "41", None),
    "is_felony_offense_of_violence": TRI,
    "is_sexually_oriented_offense_under_rc_2950_01": TRI,
    "is_theft_in_office_statute": TRI,
    "is_domestic_violence_statute": TRI,
    "is_protection_order_statute": BOTH,
    "is_nonsupport_statute": BOTH,
    "record_includes_2921_43": BOTH,
    "is_substantially_similar_municipal_ordinance": TRI,
    "municipal_ordinance_similar_to_domestic_violence": TRI,
    "traffic_exception_ruled_out": TRI,
    "same_act_produced_other_disposition": TRI,
    "applicant_subject_to_chapter_2950_requirements": TRI,
    "registry_requirements_end_date": DATES,
    "victim_under_13_in_offense_circumstances": TRI,
    "outstanding_fine_or_fee_that_is_penalty_for_conviction": TRI,
    "has_pending_criminal_charges": TRI,
    "final_discharge_date": DATES,
    "felony_count": COUNTS,
    "third_degree_felony_count": COUNTS,
    "total_conviction_count": COUNTS,
    "outcome": ("convicted", "dismissed"),
    "case_has_conviction": TRI,
    "no_bill_report_date": DATES,
}
# Set together from one degree, because the loader never lets them disagree.
DEGREE_FIELDS = {"degree_raw", "felony_degree", "misdemeanor_degree"}
# Carried for display or provenance. The engine does not branch on them.
NOT_BRANCHED_ON = {
    "charge_id",
    "statute_subsection",
    "degree_source",
    "degree_citation",
    "degree_note",
    "case_category",
    "offense_mapped",
    "sexually_oriented_needs_fact_check",
    "current_date",
}

CLEAN = EligibilityInputs(
    charge_id=1,
    statute_chapter="2913",
    statute_section="02",
    is_felony_offense_of_violence=False,
    is_sexually_oriented_offense_under_rc_2950_01=False,
    is_substantially_similar_municipal_ordinance=False,
    applicant_subject_to_chapter_2950_requirements=False,
    victim_under_13_in_offense_circumstances=False,
    outstanding_fine_or_fee_that_is_penalty_for_conviction=False,
    has_pending_criminal_charges=False,
    final_discharge_date=date(2005, 1, 31),
    current_date=date(2026, 10, 23),
    felony_count=1,
    third_degree_felony_count=1,
    total_conviction_count=1,
    outcome="convicted",
    offense_mapped=True,
)


def _seed_periods() -> list[WaitingPeriod]:
    return [WaitingPeriod(**row) for row in load_seed_file()["waiting_periods"]]


def _without(*dropped: tuple[str, str]) -> list[WaitingPeriod]:
    return [p for p in _seed_periods() if (p.remedy, p.level) not in dropped]


RULESETS = {
    "bundled": _seed_periods(),
    "edited months": [
        replace(p, months=p.months + n) for n, p in enumerate(_seed_periods(), 1)
    ],
    "expungement gets the special periods": _seed_periods()
    + [
        WaitingPeriod("expunge", "registry", 90, "registry_end"),
        WaitingPeriod("expunge", "rc_2921_43", 100),
    ],
    "special periods removed": _without(("seal", "registry"), ("seal", "rc_2921_43")),
    "ordinary periods removed": _without(
        ("seal", "M"), ("expunge", "M"), ("expunge", "F3"), ("seal", "F4_F5")
    ),
    "no periods at all": [],
}


def _charges(count: int = 6000):
    """Mostly clean charges with a few facts changed.

    Uniformly random facts would bar nearly everything before the waiting
    period, and most of the chart would go unvisited.
    """
    # Three facts have to line up for this one, so it is not left to chance.
    yield replace(
        CLEAN,
        degree_raw="F3",
        felony_degree=3,
        misdemeanor_degree=0,
        felony_count=2,
        third_degree_felony_count=2,
        total_conviction_count=5,
    )
    rng = random.Random(2953)
    for _ in range(count):
        degree = rng.choice([*DEGREE_MAP, "F3", "F4", "F5", "MM", None])
        felony, misdemeanor = DEGREE_MAP.get(degree, (None, None))
        changed = rng.sample(sorted(VARIED), rng.randint(0, 5))
        yield replace(
            CLEAN,
            degree_raw=degree,
            felony_degree=felony,
            misdemeanor_degree=misdemeanor,
            **{name: rng.choice(VARIED[name]) for name in changed},
        )


def _every_answer(chart):
    nodes = chart.nodes().values()
    return {
        (node.id, answer or None) for node in nodes for answer, _, _ in node.branches
    } | {(node.id, None) for node in nodes if node.kind == "end"}


@pytest.mark.parametrize("remedy", ["seal", "expunge"])
def test_the_non_conviction_chart_and_the_engine_agree(remedy):
    chart = build_non_conviction_flowchart(remedy)
    unused = _every_answer(chart)
    rng = random.Random(295333)
    outcomes = ("dismissed", "ignored", "acquitted", "dismissed", "ignored", "other", "unknown")
    for charge in _charges():
        # Mostly past the gates, or the rest of the chart would go unvisited.
        charge = replace(
            charge,
            outcome=rng.choice(outcomes),
            same_act_produced_other_disposition=rng.choice((False,) * 6 + TRI),
            case_has_conviction=rng.choice((False,) * 6 + TRI),
            no_bill_report_date=rng.choice(DATES),
        )
        engine = getattr(evaluate(charge, []), remedy)
        drawn = walk(chart, charge)
        assert drawn.conditions == [
            (c.code, c.status.value) for c in engine.conditions
        ], charge
        assert drawn.outcome == engine.outcome.value, charge
        assert drawn.earliest_date == engine.earliest_date, charge
        unused -= set(drawn.path)
    assert not unused, "answers on the chart that no charge ever takes"


@pytest.mark.parametrize("name", RULESETS)
@pytest.mark.parametrize("remedy", ["seal", "expunge"])
def test_the_chart_and_the_engine_agree(remedy, name):
    periods = RULESETS[name]
    chart = build_flowchart(remedy, periods)
    unused = _every_answer(chart)

    for charge in _charges():
        if not charge.is_conviction:
            path = walk(chart, charge).path
            assert path[-1] == ("scope.other", None)
            unused -= set(path)
            continue
        engine = getattr(evaluate(charge, periods), remedy)
        drawn = walk(chart, charge)
        assert drawn.conditions == [
            (c.code, c.status.value) for c in engine.conditions
        ], charge
        assert drawn.outcome == engine.outcome.value, charge
        withheld = engine.outcome.value == "needs_review" and any(
            c.code == "discharge_not_established" for c in engine.conditions
        )
        if not withheld:
            settled = not any(
                c.phase == "waiting_period"
                and c.status is ConditionStatus.UNKNOWN
                and not c.code.startswith(("discharge_not", "outstanding"))
                for c in engine.conditions
            )
            assert (drawn.earliest_date if settled else None) == engine.earliest_date
        unused -= set(drawn.path)

    if name == "no periods at all":
        # Without a waiting period nothing can come out as eligible.
        unused -= {("verdict.open", "no"), ("verdict.eligible", None)}
    assert not unused, "answers on the chart that no charge ever takes"


def test_every_engine_input_is_exercised_above():
    """A new fact has to be tried here, or listed as one that cannot matter."""
    known = set(VARIED) | DEGREE_FIELDS | NOT_BRANCHED_ON
    assert {f.name for f in fields(EligibilityInputs)} == known


@pytest.mark.parametrize("name", RULESETS)
@pytest.mark.parametrize("remedy", ["seal", "expunge"])
def test_every_arrow_lands_somewhere(remedy, name):
    for section in [
        *build_flowchart(remedy, RULESETS[name]).sections,
        *build_non_conviction_flowchart(remedy).sections,
    ]:
        ids = [node.id for node in section.nodes]
        assert len(ids) == len(set(ids))
        targets = {t for n in section.nodes for _, _, t in n.branches}
        assert targets <= {*ids, NEXT}
        # Nothing but the entry may be unreachable.
        assert set(ids[1:]) <= targets
        assert all(n.branches for n in section.nodes if n.kind != "end")


def test_the_waiting_periods_shown_are_the_rulesets_own():
    periods = [
        replace(p, months=30) if (p.remedy, p.level) == ("seal", "M") else p
        for p in _seed_periods()
    ]
    texts = {
        n["id"]: n["text"]
        for s in flowchart_payload(periods)["seal"]["sections"]
        for n in s["nodes"]
    }
    assert texts["waiting.seal.period_M"] == "Final discharge + 30 months"
    assert texts["waiting.seal.period_F3"] == "Final discharge + 36 months (3 years)"
