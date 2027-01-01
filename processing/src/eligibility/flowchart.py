"""The decision logic as a flowchart, for people rather than for the engine.

`build_flowchart` draws what `rules.evaluate` does for one remedy: every
question it asks, every answer, and what each answer leads to. The Law Rules
page renders it so an attorney can follow the logic without reading Python.

Two properties keep the picture honest:

1. Waiting periods come from the ruleset being viewed, and nodes name the
   offence flags they turn on so the page can list the statutes that ruleset
   catches. A data edit therefore redraws the chart with nothing to update here.
2. Each question carries a `decide` function that answers it for a real charge.
   `walk` follows those answers from start to finish, and
   tests/eligibility/test_flowchart.py checks that the path it takes matches
   `rules.evaluate` over thousands of generated charges. Changing the engine
   without changing the chart fails that test.

What the test cannot check is the wording. A question can be phrased badly and
still branch correctly, so text changes here need a human read.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from typing import Any, Callable, Iterable, Optional

from .inputs import (
    EXCLUDED_TRAFFIC_CHAPTERS,
    NON_CONVICTION_OUTCOMES,
    EligibilityInputs,
)
from .rules import (
    NO_BILL_WAIT_MONTHS,
    PENDING_33_CITATION,
    SAME_ACT_CITATION,
    SAME_CASE_CITATION,
    WaitingPeriod,
    _felony_expungement_offset,
    _period,
    add_months_round_down,
    expungement_bars_33,
    or3,
)

YES, NO, UNKNOWN = "yes", "no", "unknown"
# Placeholder target meaning "leave this section for the next one".
NEXT = "@next"

LEVEL_TEXT = {
    "MM": "Minor misdemeanor",
    "M": "Misdemeanor (M1 to M4)",
    "F4_F5": "Fourth- or fifth-degree felony",
    "F3": "Third-degree felony",
}


@dataclass
class Walk:
    """What following the chart for one charge has established so far."""

    conditions: list[tuple[str, str]] = field(default_factory=list)
    bars: int = 0
    questions: int = 0
    blockers: int = 0
    earliest_date: Optional[date] = None
    outcome: Optional[str] = None
    # (node id, answer) in the order visited; answer is None off a decision.
    path: list[tuple[str, Optional[str]]] = field(default_factory=list)


Decide = Callable[[EligibilityInputs, Walk], str]


@dataclass
class Node:
    """One UML activity-diagram element.

    kind: start | decision | action | clear | bar | question | blocker | end
    """

    id: str
    kind: str
    text: str
    detail: str = ""
    citation: str = ""
    # decision: (answer, label, target). Everything else: one unlabelled target.
    branches: list[tuple[str, str, str]] = field(default_factory=list)
    # Offence flags whose statutes this node turns on, listed by the page.
    flags: tuple[str, ...] = ()
    # The (code, status) the engine reports when it passes this point.
    records: Optional[tuple[str, str]] = None
    outcome: Optional[str] = None
    decide: Optional[Decide] = None
    compute: Optional[Callable[[EligibilityInputs, Walk], date]] = None

    def as_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "kind": self.kind,
            "text": self.text,
            "detail": self.detail,
            "citation": self.citation,
            "flags": list(self.flags),
            "code": self.records[0] if self.records else None,
            "outcome": self.outcome,
        }


@dataclass
class Section:
    id: str
    title: str
    citation: str
    summary: str
    nodes: list[Node]


@dataclass
class Flowchart:
    remedy: str
    sections: list[Section]

    def nodes(self) -> dict[str, Node]:
        return {node.id: node for s in self.sections for node in s.nodes}

    def as_dict(self) -> dict[str, Any]:
        return {
            "remedy": self.remedy,
            "sections": [
                {
                    "id": s.id,
                    "title": s.title,
                    "citation": s.citation,
                    "summary": s.summary,
                    "nodes": [n.as_dict() for n in s.nodes],
                    "edges": [
                        {
                            "from": n.id,
                            "to": None if target == NEXT else target,
                            "answer": answer,
                            "label": label,
                        }
                        for n in s.nodes
                        for answer, label, target in n.branches
                    ],
                }
                for s in self.sections
            ],
        }


def months_text(months: int) -> str:
    if months and months % 12 == 0:
        years = months // 12
        return f"{months} months ({years} {'year' if years == 1 else 'years'})"
    return f"{months} {'month' if months == 1 else 'months'}"


def _tri(value: Optional[bool]) -> str:
    return UNKNOWN if value is None else (YES if value else NO)


# ---------------------------------------------------------------------------
# node builders
# ---------------------------------------------------------------------------


def _ask(
    id: str,
    text: str,
    decide: Decide,
    *,
    yes: str,
    no: str,
    unknown: Optional[str] = None,
    yes_label: str = "Yes",
    no_label: str = "No",
    unknown_label: str = "Cannot tell",
    detail: str = "",
    citation: str = "",
    flags: tuple[str, ...] = (),
) -> Node:
    branches = [(YES, yes_label, yes), (NO, no_label, no)]
    if unknown is not None:
        branches.append((UNKNOWN, unknown_label, unknown))
    return Node(
        id, "decision", text, detail, citation, branches, flags, decide=decide
    )


def _result(
    id: str, kind: str, text: str, code: str, status: str, detail: str = ""
) -> Node:
    return Node(
        id, kind, text, detail, branches=[("", "", NEXT)], records=(code, status)
    )


def _outcomes(
    prefix: str, code: str, *, clear: str, bar: str, question: str
) -> list[Node]:
    """The three ways an exclusion can come out. The order is fixed."""
    return [
        _result(f"{prefix}.clear", "clear", clear, code, "passed"),
        _result(f"{prefix}.bar", "bar", bar, code, "failed"),
        _result(f"{prefix}.question", "question", question, code, "unknown"),
    ]


# ---------------------------------------------------------------------------
# sections
# ---------------------------------------------------------------------------


def _scope_section() -> Section:
    cite = "R.C. 2953.32; R.C. 2953.33"
    return Section(
        "scope",
        "Is this charge covered at all?",
        "R.C. 2953.32",
        "R.C. 2953.32 governs convictions. Anything else has its own chart.",
        [
            Node(
                "start",
                "start",
                "One charge from the record",
                branches=[("", "", "scope.conviction")],
            ),
            _ask(
                "scope.conviction",
                "Did this charge end in a conviction?",
                lambda i, w: YES if i.is_conviction else NO,
                yes=NEXT,
                no="scope.other",
                detail="Read from the disposition on the docket. A dismissal, "
                "an acquittal, an ignored charge or an unread disposition all "
                "go to the non-conviction chart.",
                citation=cite,
            ),
            Node(
                "scope.other",
                "end",
                "Use the non-conviction chart",
                "A charge that did not end in a conviction is decided under "
                "R.C. 2953.33, which has its own chart.",
                "R.C. 2953.33",
            ),
        ],
    )


def _exclusion_sections() -> list[Section]:
    chapters = ", ".join(sorted(EXCLUDED_TRAFFIC_CHAPTERS))

    def felony_degree(i: EligibilityInputs, w: Walk) -> str:
        return _tri(None if i.felony_degree is None else i.felony_degree in (1, 2))

    def counts_known(i: EligibilityInputs, w: Walk) -> str:
        counts = (
            i.felony_count,
            i.third_degree_felony_count,
            i.total_conviction_count,
        )
        return NO if None in counts else YES

    def other_felonies(i: EligibilityInputs, w: Walk) -> str:
        others = i.felony_count - 1
        return "none" if others <= 0 else ("one" if others == 1 else "more")

    def traffic_caught(i: EligibilityInputs, w: Walk) -> str:
        return _tri(
            or3(
                i.excluded_traffic_chapter,
                i.is_substantially_similar_municipal_ordinance,
            )
        )

    def domestic_violence(i: EligibilityInputs, w: Walk) -> str:
        return _tri(or3(i.domestic_violence_statute, i.municipal_dv_similarity))

    def sexually_oriented(i: EligibilityInputs, w: Walk) -> str:
        return _tri(i.is_sexually_oriented_offense_under_rc_2950_01)

    def registered(i: EligibilityInputs, w: Walk) -> str:
        return _tri(i.applicant_subject_to_chapter_2950_requirements)

    so_detail = (
        "Cannot tell when the statute is not in this ruleset, or when it "
        "depends on the case facts and nobody has recorded whether the court "
        "records establish sexual motivation or a qualifying victim age."
    )
    exception_detail = (
        "An attorney answers this. Yes means the exception does not help this "
        "charge, so the bar applies. No is read as the exception applying, "
        "which clears the bar. Leave it unanswered if nobody has checked."
    )

    return [
        Section(
            "felony_degree",
            "First- and second-degree felonies",
            "R.C. 2953.32(A)(1)(f)",
            "The most serious felonies cannot be sealed or expunged.",
            [
                _ask(
                    "felony_degree.ask",
                    "Is it a first- or second-degree felony?",
                    felony_degree,
                    yes="felony_degree.bar",
                    no="felony_degree.clear",
                    unknown="felony_degree.question",
                    unknown_label="Degree unknown",
                    detail="The degree comes from the judgment of conviction if "
                    "a reviewer entered it, then the docket, then the statute "
                    "itself where the statute fixes one degree.",
                    citation="R.C. 2953.32(A)(1)(f)",
                ),
                *_outcomes(
                    "felony_degree",
                    "felony_degree_excluded",
                    clear="No bar: not an F1 or F2",
                    bar="Barred: F1 and F2 are excluded",
                    question="Open question: what is the degree?",
                ),
            ],
        ),
        Section(
            "third_degree",
            "Third-degree felony limit",
            "R.C. 2953.32(A)(1)(h), (A)(3)",
            "A third-degree felony is limited by the applicant's other "
            "convictions, counted after the (A)(3) grouping rules.",
            [
                _ask(
                    "third_degree.ask",
                    "Is it a third-degree felony?",
                    lambda i, w: YES if i.felony_degree == 3 else NO,
                    yes="third_degree.counts",
                    no="third_degree.clear",
                    no_label="No, or degree unknown",
                    detail="An unknown degree is already an open question from "
                    "the step before, so it is not raised twice.",
                    citation="R.C. 2953.32(A)(1)(h)",
                ),
                _ask(
                    "third_degree.counts",
                    "Are the applicant's conviction counts established?",
                    counts_known,
                    yes="third_degree.two",
                    no="third_degree.no_counts",
                    detail="Three counts are needed: felonies, third-degree "
                    "felonies and all convictions. Convictions from the same act, "
                    "or from related acts in one proceeding, can count as one. "
                    "No count is given while any conviction's degree is unknown.",
                    citation="R.C. 2953.32(A)(3)",
                ),
                _ask(
                    "third_degree.two",
                    "Exactly two third-degree felonies, and more than four "
                    "convictions in total?",
                    lambda i, w: YES
                    if i.third_degree_felony_count == 2
                    and i.total_conviction_count > 4
                    else NO,
                    yes="third_degree.bar",
                    no="third_degree.others",
                    detail="Four is the two third-degree felonies plus two "
                    "misdemeanors.",
                    citation="R.C. 2953.32(A)(1)(h), second clause",
                ),
                Node(
                    "third_degree.others",
                    "decision",
                    "How many other felony convictions are there?",
                    "The statute bars a third-degree felony where there is more "
                    "than one other felony conviction.",
                    "R.C. 2953.32(A)(1)(h), first clause",
                    [
                        ("none", "None", "third_degree.clear"),
                        ("one", "One", "third_degree.diverge"),
                        ("more", "Two or more", "third_degree.bar"),
                    ],
                    decide=other_felonies,
                ),
                _result(
                    "third_degree.clear",
                    "clear",
                    "No bar: the limit is not reached",
                    "third_degree_felony_count_excluded",
                    "passed",
                ),
                _result(
                    "third_degree.bar",
                    "bar",
                    "Barred: too many other convictions",
                    "third_degree_felony_count_excluded",
                    "failed",
                ),
                _result(
                    "third_degree.no_counts",
                    "question",
                    "Open question: count the convictions",
                    "third_degree_felony_count_excluded",
                    "unknown",
                ),
                _result(
                    "third_degree.diverge",
                    "question",
                    "Open question: the readings of the statute differ",
                    "third_degree_felony_count_excluded",
                    "unknown",
                    "Read literally, one other felony is not more than one, so "
                    "there is no bar. A broader reading bars any two felonies. "
                    "OJPC advises that practitioners do not agree, so the tool "
                    "leaves it to the attorney.",
                ),
            ],
        ),
        Section(
            "traffic",
            "Traffic offences",
            "R.C. 2953.32(A)(1)(a); R.C. 2953.16(B)",
            "Five traffic chapters are excluded once the exception has been "
            "ruled out.",
            [
                _ask(
                    "traffic.ask",
                    f"Is it under Chapter {chapters}, or a substantially "
                    "similar municipal ordinance?",
                    traffic_caught,
                    yes="traffic.exception",
                    no="traffic.clear",
                    unknown="traffic.exception_unsure",
                    detail="The five chapters are named by the statute, so they "
                    "are fixed in the program rather than taken from the "
                    "ruleset's traffic flag. Other chapters of Title 45, such "
                    "as 4513, are not excluded.",
                    citation="R.C. 2953.32(A)(1)(a)",
                ),
                _ask(
                    "traffic.exception",
                    "Has the R.C. 2953.16(B) exception been ruled out?",
                    lambda i, w: _tri(i.traffic_exception_ruled_out),
                    yes="traffic.bar",
                    no="traffic.clear",
                    unknown="traffic.question",
                    unknown_label="Not answered",
                    detail=exception_detail,
                    citation="R.C. 2953.16(B)",
                ),
                _ask(
                    "traffic.exception_unsure",
                    "Would the exception clear it anyway?",
                    lambda i, w: YES
                    if i.traffic_exception_ruled_out is False
                    else NO,
                    yes="traffic.clear",
                    no="traffic.question",
                    no_label="No, or not answered",
                    detail="It is unclear whether the ordinance is similar "
                    "enough. If the exception applies, that no longer matters.",
                    citation="R.C. 2953.16(B)",
                ),
                *_outcomes(
                    "traffic",
                    "traffic_excluded",
                    clear="No bar from the traffic chapters",
                    bar="Barred: excluded traffic offence",
                    question="Open question: attorney confirms the exception",
                ),
            ],
        ),
        Section(
            "theft",
            "Theft in office",
            "R.C. 2953.32(A)(1)(e)",
            "Theft in office under R.C. 2921.41 is excluded.",
            [
                _ask(
                    "theft.ask",
                    "Is it theft in office under R.C. 2921.41?",
                    lambda i, w: _tri(i.theft_in_office),
                    yes="theft.bar",
                    no="theft.clear",
                    unknown="theft.question",
                    detail="Uses the ruleset's classification of the statute, "
                    "then the statute number. Cannot tell when the statute "
                    "code cannot be read.",
                    citation="R.C. 2953.32(A)(1)(e)",
                    flags=("theft_in_office",),
                ),
                *_outcomes(
                    "theft",
                    "theft_in_office",
                    clear="No bar: not theft in office",
                    bar="Barred: theft in office",
                    question="Open question: read the statute code",
                ),
            ],
        ),
        Section(
            "violence",
            "Felony offences of violence",
            "R.C. 2953.32(A)(1)(b); R.C. 2901.01",
            "A felony offence of violence is excluded, unless it is sexually "
            "oriented. Then the next step governs instead.",
            [
                _ask(
                    "violence.ask",
                    "Is it a felony and an offence of violence?",
                    lambda i, w: _tri(i.is_felony_offense_of_violence),
                    yes="violence.sexual",
                    no="violence.clear",
                    unknown="violence.sexual_unsure",
                    detail="The statute must carry the offence-of-violence flag "
                    "in this ruleset and the charge must be a felony. A "
                    "misdemeanor, or a flagged charge whose degree is unknown, "
                    "counts as No. Cannot tell when the statute is not in the "
                    "ruleset.",
                    citation="R.C. 2953.32(A)(1)(b); R.C. 2901.01(A)(9)",
                    flags=("offense_of_violence",),
                ),
                _ask(
                    "violence.sexual",
                    "Is it also a sexually oriented offence?",
                    sexually_oriented,
                    yes="violence.clear",
                    no="violence.bar",
                    unknown="violence.question",
                    detail="If so, the registration rule in the next step "
                    "decides. " + so_detail,
                    citation="R.C. 2950.01",
                    flags=("sexually_oriented",),
                ),
                _ask(
                    "violence.sexual_unsure",
                    "Is it known to be a sexually oriented offence?",
                    lambda i, w: YES
                    if i.is_sexually_oriented_offense_under_rc_2950_01
                    else NO,
                    yes="violence.clear",
                    no="violence.question",
                    no_label="No, or cannot tell",
                    detail="If it is, the registration rule in the next step "
                    "decides and this exclusion drops away.",
                    citation="R.C. 2950.01",
                    flags=("sexually_oriented",),
                ),
                *_outcomes(
                    "violence",
                    "violence_excluded",
                    clear="No bar from this exclusion",
                    bar="Barred: felony offence of violence",
                    question="Open question: classify the offence",
                ),
            ],
        ),
        Section(
            "registry",
            "Sexually oriented offences",
            "R.C. 2953.32(A)(1)(c); R.C. 2950.01",
            "Excluded for as long as the applicant has Chapter 2950 "
            "registration requirements.",
            [
                _ask(
                    "registry.ask",
                    "Is it a sexually oriented offence?",
                    sexually_oriented,
                    yes="registry.subject",
                    no="registry.clear",
                    unknown="registry.subject_unsure",
                    detail=so_detail,
                    citation="R.C. 2950.01",
                    flags=("sexually_oriented",),
                ),
                _ask(
                    "registry.subject",
                    "Is the applicant subject to Chapter 2950 registration?",
                    registered,
                    yes="registry.bar",
                    no="registry.clear",
                    unknown="registry.question",
                    unknown_label="Not answered",
                    detail="A reviewer supplies this. The docket does not show it.",
                    citation="R.C. 2953.32(A)(1)(c)",
                ),
                _ask(
                    "registry.subject_unsure",
                    "Is the applicant known not to be registered?",
                    lambda i, w: YES
                    if i.applicant_subject_to_chapter_2950_requirements is False
                    else NO,
                    yes="registry.clear",
                    no="registry.question",
                    no_label="No, or not answered",
                    detail="Without registration requirements this exclusion "
                    "cannot apply, whatever the offence turns out to be.",
                    citation="R.C. 2953.32(A)(1)(c)",
                ),
                *_outcomes(
                    "registry",
                    "registry_sex_offense_excluded",
                    clear="No bar from this exclusion",
                    bar="Barred while registration lasts",
                    question="Open question: offence type or registration",
                ),
            ],
        ),
        Section(
            "under_13",
            "Victim under 13",
            "R.C. 2953.32(A)(1)(d)",
            "Turns on the facts of the case, not on a list of offences.",
            [
                _ask(
                    "under_13.nonsupport",
                    "Is it non-support under R.C. 2919.21?",
                    lambda i, w: YES if i.is_nonsupport_statute else NO,
                    yes="under_13.clear",
                    no="under_13.ask",
                    detail="Non-support is the one offence this exclusion "
                    "carves out. An unreadable statute code counts as No.",
                    citation="R.C. 2953.32(A)(1)(d)",
                ),
                _ask(
                    "under_13.ask",
                    "Did the offence involve a victim under 13?",
                    lambda i, w: _tri(i.victim_under_13_in_offense_circumstances),
                    yes="under_13.bar",
                    no="under_13.clear",
                    unknown="under_13.question",
                    unknown_label="Not answered",
                    detail="A reviewer supplies this from the case file.",
                    citation="R.C. 2953.32(A)(1)(d)",
                ),
                *_outcomes(
                    "under_13",
                    "under_13_excluded",
                    clear="No bar from this exclusion",
                    bar="Barred: victim under 13",
                    question="Open question: victim's age",
                ),
            ],
        ),
        Section(
            "domestic_violence",
            "Domestic violence",
            "R.C. 2953.32(A)(1)(g)",
            "Excluded unless it is a third- or fourth-degree misdemeanor.",
            [
                _ask(
                    "domestic_violence.degree_known",
                    "Is the offence degree known?",
                    lambda i, w: NO if i.misdemeanor_degree is None else YES,
                    yes="domestic_violence.low",
                    no="domestic_violence.question",
                    detail="Asked first for every charge, so an unknown degree "
                    "leaves this exclusion open even when the charge is not "
                    "domestic violence.",
                    citation="R.C. 2953.32(A)(1)(g)",
                ),
                _ask(
                    "domestic_violence.low",
                    "Is it a third- or fourth-degree misdemeanor?",
                    lambda i, w: YES if i.misdemeanor_degree in (3, 4) else NO,
                    yes="domestic_violence.clear",
                    no="domestic_violence.ask",
                    detail="An M3 or M4 is not excluded here. If it is domestic "
                    "violence it can be sealed but not expunged.",
                    citation="R.C. 2953.32(A)(1)(g), (A)(2)(a)",
                ),
                _ask(
                    "domestic_violence.ask",
                    "Is it domestic violence under R.C. 2919.25 or a "
                    "substantially similar municipal ordinance?",
                    domestic_violence,
                    yes="domestic_violence.bar",
                    no="domestic_violence.clear",
                    unknown="domestic_violence.question",
                    detail="Either one is enough for Yes. Cannot tell when the "
                    "statute code cannot be read, or when the docket shows a "
                    "municipal ordinance and nobody has compared it with "
                    "R.C. 2919.25.",
                    citation="R.C. 2953.32(A)(1)(g)",
                    flags=("domestic_violence",),
                ),
                *_outcomes(
                    "domestic_violence",
                    "domestic_violence_degree_excluded",
                    clear="No bar from this exclusion",
                    bar="Barred: domestic violence, not M3 or M4",
                    question="Open question: degree or ordinance",
                ),
            ],
        ),
    ]


def _sealing_only_section(remedy: str) -> Section:
    cite = "R.C. 2953.32(A)(2)"
    code = "sealing_only_category"
    if remedy == "seal":
        nodes = [
            Node(
                "sealing_only.skip",
                "action",
                "Skip: this only limits expungement",
                "Switch to the expungement chart to see this step in full.",
                cite,
                [("", "", NEXT)],
                records=(code, "not_applicable"),
            )
        ]
    else:
        nodes = [
            _ask(
                "sealing_only.protection",
                "Is it a protection order violation under R.C. 2919.27?",
                lambda i, w: YES if i.is_protection_order_statute else NO,
                yes="sealing_only.bar",
                no="sealing_only.degree_known",
                detail="An unreadable statute code counts as No here.",
                citation="R.C. 2953.32(A)(2)(b)",
                flags=("protection_order_violation",),
            ),
            _ask(
                "sealing_only.degree_known",
                "Is the offence degree known?",
                lambda i, w: NO if i.misdemeanor_degree is None else YES,
                yes="sealing_only.low",
                no="sealing_only.question",
                citation="R.C. 2953.32(A)(2)(a)",
            ),
            _ask(
                "sealing_only.low",
                "Is it a third- or fourth-degree misdemeanor?",
                lambda i, w: YES if i.misdemeanor_degree in (3, 4) else NO,
                yes="sealing_only.ask",
                no="sealing_only.clear",
                citation="R.C. 2953.32(A)(2)(a)",
            ),
            _ask(
                "sealing_only.ask",
                "Is it domestic violence under R.C. 2919.25?",
                lambda i, w: _tri(i.domestic_violence_statute),
                yes="sealing_only.bar",
                no="sealing_only.clear",
                unknown="sealing_only.question",
                detail="R.C. 2919.25 itself only. Whether a similar municipal "
                "ordinance is also sealing-only is an open question for OJPC, "
                "and the tool does not answer it.",
                citation="R.C. 2953.32(A)(2)(a)",
                flags=("domestic_violence",),
            ),
            *_outcomes(
                "sealing_only",
                code,
                clear="Not limited to sealing",
                bar="Barred: can be sealed, not expunged",
                question="Open question: degree or statute",
            ),
        ]
    return Section(
        "sealing_only",
        "Offences that can only be sealed",
        cite,
        "Two kinds of offence can be sealed but never expunged.",
        nodes,
    )


def _bar_check_section(cite: str = "R.C. 2953.32(A)") -> Section:
    return Section(
        "bar_check",
        "Did anything bar it?",
        cite,
        "Every exclusion is checked before this point, so all the bars are "
        "reported together.",
        [
            _ask(
                "bar_check.ask",
                "Did any step above record a bar?",
                lambda i, w: YES if w.bars else NO,
                yes="bar_check.end",
                no=NEXT,
                detail="One definite bar settles it, even if other questions "
                "are still open.",
            ),
            Node(
                "bar_check.end",
                "end",
                "Likely ineligible: barred by statute",
                "The waiting period and pending charges are not checked, because "
                "they could not change this answer.",
                outcome="likely_ineligible",
            ),
        ],
    )


def _in_reading_order(entry: str, nodes: list[Node]) -> list[Node]:
    """Entry first, then outward, dropping what this ruleset never reaches.

    A ruleset with no periods at all, for example, has no date to compare.
    """
    by_id = {node.id: node for node in nodes}
    order = [entry]
    for id in order:
        for _, _, target in by_id[id].branches:
            if target != NEXT and target not in order:
                order.append(target)
    return [by_id[id] for id in order]


def _waiting_section(remedy: str, periods: list[WaitingPeriod]) -> Section:
    nodes: list[Node] = []
    cite = "R.C. 2953.32(B)(1)"

    def question(id: str, text: str, code: str, detail: str = "") -> str:
        nodes.append(_result(f"waiting.{id}", "question", text, code, "unknown", detail))
        return f"waiting.{id}"

    def level_is(*levels: str) -> Decide:
        return lambda i, w: YES if i.waiting_period_level in levels else NO

    def clock(prefix: str, clock_remedy: str, levels: tuple[str, ...], then: str) -> str:
        """Draw one waiting-period clock and return the id it starts at.

        Mirrors one pass of rules._waiting_period_result. Felony expungement
        draws the sealing clock and continues from it, which is the recursion
        in the engine.
        """
        base = f"waiting.{prefix}"
        noun = "sealing" if clock_remedy == "seal" else "expungement"
        registry = _period(periods, clock_remedy, "registry")
        seven_year = _period(periods, clock_remedy, "rc_2921_43")

        def level_answer(i: EligibilityInputs, w: Walk) -> str:
            return i.waiting_period_level

        includes_2921_43: Decide = (
            lambda i, w: YES if i.record_includes_2921_43 else NO
        )

        def from_discharge(months: int):
            return lambda i, w: add_months_round_down(i.final_discharge_date, months)

        ordinary = f"{base}.level"
        nodes.append(
            _ask(
                f"{base}.registered",
                "Is the applicant subject to Chapter 2950 registration?",
                lambda i, w: YES
                if i.applicant_subject_to_chapter_2950_requirements
                else NO,
                yes=f"{base}.minor" if "MM" in levels else f"{base}.both",
                no=f"{base}.seven",
                no_label="No, or not answered",
                detail="An unanswered question does not stop the clock here. It "
                "is raised as an open question only when the offence may be "
                "sexually oriented.",
                citation="R.C. 2953.32(B)(1)(a)(iv)",
            )
        )
        if "MM" in levels:
            nodes.append(
                _ask(
                    f"{base}.minor",
                    "Is it a minor misdemeanor?",
                    level_is("MM"),
                    yes=f"{base}.seven",
                    no=f"{base}.both",
                    detail="Registration does not replace the period for a minor "
                    "misdemeanor.",
                    citation="R.C. 2953.32(B)(1)(a)(v)",
                )
            )
        nodes.append(
            _ask(
                f"{base}.both",
                "Does the record also include a R.C. 2921.43 conviction?",
                includes_2921_43,
                yes=question(
                    f"{prefix}.competing",
                    "Open question: two special periods apply",
                    "competing_waiting_periods",
                    "The statute does not say whether the registration period or "
                    "the R.C. 2921.43 period governs when both could apply.",
                ),
                no=f"{base}.end_known" if registry else ordinary,
                no_label="No"
                if registry
                else f"No (this ruleset sets no registration period for {noun})",
                citation="R.C. 2953.32(B)(1)(a)(iii), (iv)",
                flags=("rc_2921_43",),
            )
        )
        if registry:
            nodes.append(
                _ask(
                    f"{base}.end_known",
                    "Is the date registration ends known?",
                    lambda i, w: NO
                    if i.registry_requirements_end_date is None
                    else YES,
                    yes=f"{base}.registry",
                    no=question(
                        f"{prefix}.no_end",
                        "Open question: when does registration end?",
                        "registry_end_date_missing",
                    ),
                    citation=registry.citation or "R.C. 2953.32(B)(1)(a)(iv)",
                )
            )
            nodes.append(
                Node(
                    f"{base}.registry",
                    "action",
                    f"Registration end date + {months_text(registry.months)}",
                    "This replaces the ordinary period.",
                    registry.citation or "",
                    [("", "", then)],
                    compute=lambda i, w: add_months_round_down(
                        i.registry_requirements_end_date, registry.months
                    ),
                )
            )
        nodes.append(
            _ask(
                f"{base}.seven",
                "Does the record include a R.C. 2921.43 conviction?",
                includes_2921_43,
                yes=f"{base}.seven_period" if seven_year else ordinary,
                no=ordinary,
                yes_label="Yes"
                if seven_year
                else f"Yes (this ruleset sets no special period for {noun})",
                detail="Any charge on the record counts, not only this one.",
                citation="R.C. 2953.32(B)(1)(a)(iii)",
                flags=("rc_2921_43",),
            )
        )
        if seven_year:
            nodes.append(
                Node(
                    f"{base}.seven_period",
                    "action",
                    f"Final discharge + {months_text(seven_year.months)}",
                    "The R.C. 2921.43 period, whatever the level of this charge.",
                    seven_year.citation or "",
                    [("", "", then)],
                    compute=from_discharge(seven_year.months),
                )
            )
        branches = []
        level_nodes = []
        for level in levels:
            period = _period(periods, clock_remedy, level)
            if period is None:
                target = question(
                    f"{prefix}.unset_{level}",
                    f"Open question: no {noun} period set",
                    "waiting_period_not_configured",
                    f"This ruleset has no {noun} waiting period for "
                    f"{LEVEL_TEXT[level].lower()}.",
                )
            else:
                target = f"{base}.period_{level}"
                level_nodes.append(
                    Node(
                        target,
                        "action",
                        f"Final discharge + {months_text(period.months)}",
                        f"{LEVEL_TEXT[level]}, {noun}.",
                        period.citation or "",
                        [("", "", then)],
                        compute=from_discharge(period.months),
                    )
                )
            branches.append((level, LEVEL_TEXT[level], target))
        nodes.append(
            Node(
                ordinary,
                "decision",
                "Which offence level?",
                f"Sets the ordinary {noun} period.",
                cite,
                branches,
                decide=level_answer,
            )
        )
        nodes.extend(level_nodes)
        return f"{base}.registered"

    elapsed = "waiting.elapsed"
    nodes.append(
        _ask(
            "waiting.level_known",
            "Is the offence degree known?",
            lambda i, w: NO if i.waiting_period_level is None else YES,
            yes="waiting.discharge_known",
            no=question(
                "no_level",
                "Open question: no degree, so no waiting period",
                "waiting_period_indeterminate",
            ),
            citation=cite,
        )
    )
    discharge_target = "waiting.felony" if remedy == "expunge" else "waiting.seal.registered"
    nodes.append(
        _ask(
            "waiting.discharge_known",
            "Is the final discharge date known?",
            lambda i, w: NO if i.final_discharge_date is None else YES,
            yes=discharge_target,
            no=question(
                "no_discharge",
                "Open question: when was final discharge?",
                "discharge_date_missing",
            ),
            detail="The clock starts at final discharge, not at conviction.",
            citation=cite,
        )
    )
    if remedy == "seal":
        clock("seal", "seal", ("MM", "M", "F4_F5", "F3"), elapsed)
        summary = "One period applies, measured from final discharge or from the end of registration."
    else:
        summary = (
            "A misdemeanor has its own expungement period. A felony is measured "
            "from the date it could first have been sealed."
        )
        nodes.append(
            _ask(
                "waiting.felony",
                "Is it a felony (F3, F4 or F5)?",
                level_is("F3", "F4_F5"),
                yes="waiting.felony_seal.registered",
                no="waiting.misdemeanor.registered",
                yes_label="Yes: find its sealing date first",
                no_label="No: misdemeanor",
                citation="R.C. 2953.32(B)(1)(b)",
            )
        )
        offsets = {
            level: _felony_expungement_offset(periods, level)
            for level in ("F4_F5", "F3")
        }

        def offset_node(level: str) -> str:
            months = offsets[level]
            if months is None:
                return question(
                    f"no_offset_{level}",
                    "Open question: no expungement period set",
                    "expungement_offset_not_configured",
                    "This ruleset does not set both a sealing and an expungement "
                    f"period for {LEVEL_TEXT[level].lower()}.",
                )
            id = f"waiting.offset_{level}"
            nodes.append(
                Node(
                    id,
                    "action",
                    f"Sealing date + {months_text(months)}",
                    "Felony expungement opens this long after the charge could "
                    "first be sealed, so any special sealing period carries "
                    "forward into it.",
                    "R.C. 2953.32(B)(1)(b)(iii)",
                    [("", "", elapsed)],
                    compute=lambda i, w: add_months_round_down(
                        w.earliest_date, months
                    ),
                )
            )
            return id

        if offsets["F3"] == offsets["F4_F5"] and offsets["F3"] is not None:
            after_seal = offset_node("F3")
        else:
            after_seal = "waiting.offset_level"
            nodes.append(
                Node(
                    after_seal,
                    "decision",
                    "Which felony level?",
                    "",
                    "R.C. 2953.32(B)(1)(b)(iii)",
                    [
                        (level, LEVEL_TEXT[level], offset_node(level))
                        for level in ("F4_F5", "F3")
                    ],
                    decide=lambda i, w: i.waiting_period_level,
                )
            )
        clock("felony_seal", "seal", ("F4_F5", "F3"), after_seal)
        clock("misdemeanor", "expunge", ("MM", "M"), elapsed)

    nodes.append(
        _ask(
            elapsed,
            "Has that date arrived?",
            lambda i, w: YES if i.current_date >= w.earliest_date else NO,
            yes="waiting.clear",
            no="waiting.running",
            detail="Compared with the date the record is being assessed for, "
            "which is today unless someone picks another.",
            citation=cite,
        )
    )
    nodes.append(
        _result(
            "waiting.clear",
            "clear",
            "Waiting period is over",
            "waiting_period_elapsed",
            "passed",
        )
    )
    nodes.append(
        _result(
            "waiting.running",
            "blocker",
            "Not yet: the waiting period is still running",
            "waiting_period_not_elapsed",
            "failed",
        )
    )
    return Section(
        "waiting",
        "Waiting period",
        cite,
        summary,
        _in_reading_order("waiting.level_known", nodes),
    )


def _penalty_section() -> Section:
    return Section(
        "penalty",
        "Unpaid fines from the sentence",
        "R.C. 2953.32(B)(1)",
        "Not a bar in itself. It puts the final discharge date in doubt, and "
        "with it the start of the waiting period.",
        [
            _ask(
                "penalty.ask",
                "Is a fine or fee that is part of the sentence still unpaid?",
                lambda i, w: _tri(
                    i.outstanding_fine_or_fee_that_is_penalty_for_conviction
                ),
                yes="penalty.unpaid",
                no="penalty.clear",
                unknown="penalty.question",
                unknown_label="Not answered",
                detail="Court costs are not part of a sentence. Where that line "
                "falls is still an open question for OJPC.",
                citation="R.C. 2953.32(B)(1)",
            ),
            _result(
                "penalty.clear",
                "clear",
                "Discharge date stands",
                "outstanding_penalty",
                "passed",
            ),
            _result(
                "penalty.unpaid",
                "question",
                "Open question: has final discharge happened?",
                "discharge_not_established",
                "unknown",
                "If the answer comes out as needs review, the earliest date is "
                "left off, because it would rest on a discharge that may not "
                "have happened.",
            ),
            _result(
                "penalty.question",
                "question",
                "Open question: is anything unpaid?",
                "outstanding_penalty_unknown",
                "unknown",
            ),
        ],
    )


def _pending_section(cite: str = "R.C. 2953.32(D)(1)(b), (D)(2)") -> Section:
    return Section(
        "pending",
        "Pending criminal charges",
        cite,
        "Nothing can be granted while the applicant has a criminal case open.",
        [
            _ask(
                "pending.ask",
                "Does the applicant have pending criminal charges?",
                lambda i, w: _tri(i.has_pending_criminal_charges),
                yes="pending.blocked",
                no="pending.clear",
                unknown="pending.question",
                unknown_label="Not answered",
                detail="Anywhere, not only in this county. A reviewer supplies it.",
                citation=cite,
            ),
            _result(
                "pending.clear", "clear", "No pending charges", "pending_charges", "passed"
            ),
            _result(
                "pending.blocked",
                "blocker",
                "Not yet: charges are pending",
                "pending_charges",
                "failed",
            ),
            _result(
                "pending.question",
                "question",
                "Open question: any pending charges?",
                "pending_charges",
                "unknown",
            ),
        ],
    )


def _verdict_section(remedy: str) -> Section:
    noun = "sealing" if remedy == "seal" else "expungement"
    return Section(
        "verdict",
        "The answer",
        "R.C. 2953.32",
        "A definite obstacle outranks an open question, and an open question "
        "outranks eligibility.",
        [
            _ask(
                "verdict.blocked",
                "Is the waiting period running, or are charges pending?",
                lambda i, w: YES if w.blockers else NO,
                yes="verdict.not_yet",
                no="verdict.open",
            ),
            _ask(
                "verdict.open",
                "Did any step leave an open question?",
                lambda i, w: YES if w.questions else NO,
                yes="verdict.review",
                no="verdict.eligible",
                detail="Every open question counts, from every step above.",
            ),
            Node(
                "verdict.not_yet",
                "end",
                "Likely ineligible for now",
                "Shown with the earliest date, when there is one, and with any "
                "open question that could still prevent it.",
                outcome="likely_ineligible",
            ),
            Node(
                "verdict.review",
                "end",
                "Needs review",
                "Lists each open question. A missing fact is never treated as a "
                "reason to say no.",
                outcome="needs_review",
            ),
            Node(
                "verdict.eligible",
                "end",
                f"Likely eligible for {noun}",
                "No bar was found and the waiting period is over. Rehabilitation "
                "and the State's interest are for the court, and the attorney "
                "makes the final determination.",
                outcome="likely_eligible",
            ),
        ],
    )


# ---------------------------------------------------------------------------
# R.C. 2953.33: charges that did not end in a conviction
# ---------------------------------------------------------------------------


def _scope_section_33() -> Section:
    def stop(id: str, text: str, detail: str, cite: str, *record: str) -> Node:
        return Node(
            id,
            "end",
            f"Needs review: {text}",
            detail,
            cite,
            records=(record[0], record[1]),
            outcome="needs_review",
        )

    def passed(id: str, text: str, code: str, target: str) -> Node:
        return Node(
            id,
            "clear",
            text,
            branches=[("", "", target)],
            records=(code, "passed"),
        )

    return Section(
        "scope33",
        "Can R.C. 2953.33 answer for this charge?",
        "R.C. 2953.33(A), R.C. 2953.61",
        "How the charge ended, and whether anything it is tied to ended "
        "differently.",
        [
            Node(
                "scope33.start",
                "start",
                "One charge that is not a conviction",
                branches=[("", "", "scope33.known")],
            ),
            _ask(
                "scope33.known",
                "Is it recorded how the charge ended?",
                lambda i, w: NO if i.outcome == "unknown" else YES,
                yes="scope33.covered",
                no="scope33.unknown",
                detail="The tool reads acquittals, dismissals and no bills from "
                "the docket. Any other wording is left for a person, because it "
                "may be a conviction.",
                citation="R.C. 2953.32; R.C. 2953.33",
            ),
            stop(
                "scope33.unknown",
                "how did it end?",
                "Someone reads the disposition and sets the outcome.",
                "R.C. 2953.32; R.C. 2953.33",
                "outcome_unknown",
                "unknown",
            ),
            _ask(
                "scope33.covered",
                "Was it an acquittal, a dismissal or a no bill?",
                lambda i, w: YES if i.outcome in NON_CONVICTION_OUTCOMES else NO,
                yes="scope33.covered_yes",
                no="scope33.not_covered",
                detail="Pardons have conditions to check. A verdict of not guilty "
                "by reason of insanity is not covered: State v. Johnson, "
                "2026-Ohio-5072.",
                citation="R.C. 2953.33(A)",
            ),
            stop(
                "scope33.not_covered",
                "another kind of disposition",
                "An attorney decides which section governs it.",
                "R.C. 2953.33(A)",
                "outcome_not_covered",
                "unknown",
            ),
            passed(
                "scope33.covered_yes",
                "R.C. 2953.33 governs",
                "outcome_covered",
                "scope33.same_act",
            ),
            _ask(
                "scope33.same_act",
                "Did the same act also produce a different disposition on "
                "another charge?",
                lambda i, w: _tri(i.same_act_produced_other_disposition),
                yes="scope33.same_act_yes",
                no="scope33.same_act_no",
                unknown="scope33.same_act_unknown",
                unknown_label="Not answered",
                detail="This includes charges filed under another case number. "
                "If the dispositions differ, none of the charges can be sealed "
                "until all of them can.",
                citation=SAME_ACT_CITATION,
            ),
            stop(
                "scope33.same_act_yes",
                "the charges are tied together",
                "An attorney decides whether all of them can be sealed.",
                SAME_ACT_CITATION,
                "same_act_multiple_dispositions",
                "failed",
            ),
            stop(
                "scope33.same_act_unknown",
                "check the related charges",
                "Nobody has established whether a related charge ended "
                "differently.",
                SAME_ACT_CITATION,
                "same_act_multiple_dispositions",
                "unknown",
            ),
            passed(
                "scope33.same_act_no",
                "No related charge ended differently",
                "same_act_multiple_dispositions",
                "scope33.same_case",
            ),
            _ask(
                "scope33.same_case",
                "Did another charge in this case end in a conviction?",
                lambda i, w: _tri(i.case_has_conviction),
                yes="scope33.same_case_yes",
                no="scope33.same_case_no",
                unknown="scope33.same_case_unknown",
                detail="Read from the record. Cannot tell when another charge in "
                "the case has no settled outcome.",
                citation=SAME_CASE_CITATION,
            ),
            stop(
                "scope33.same_case_yes",
                "the case includes a conviction",
                "A case cannot be sealed in part, so an attorney looks at the "
                "whole case.",
                SAME_CASE_CITATION,
                "same_case_conviction",
                "failed",
            ),
            stop(
                "scope33.same_case_unknown",
                "another charge has no outcome",
                "Record how the other charges in the case ended first.",
                SAME_CASE_CITATION,
                "same_case_conviction",
                "unknown",
            ),
            passed(
                "scope33.same_case_no",
                "No conviction in this case",
                "same_case_conviction",
                NEXT,
            ),
        ],
    )


# code -> (question, short name, offence flags). The order is the engine's.
_BARS_33 = {
    "traffic_33": ("Is it a listed traffic offence?", "traffic", ()),
    "violence_33": (
        "Is it a felony offence of violence that is not sexually oriented?",
        "violence",
        ("offense_of_violence", "sexually_oriented"),
    ),
    "registry_33": (
        "Is it sexually oriented, with the applicant subject to Chapter 2950?",
        "registry",
        ("sexually_oriented",),
    ),
    "under_13_33": ("Did it involve a victim under 13?", "victim under 13", ()),
    "felony_degree_33": (
        "Is it a first- or second-degree felony?",
        "F1 or F2",
        (),
    ),
    "domestic_violence_33": (
        "Is it domestic violence or a protection order violation?",
        "domestic violence or protection order",
        ("domestic_violence", "protection_order_violation"),
    ),
    "third_degree_33": (
        "Is it a third-degree felony, with too many prior convictions?",
        "prior convictions",
        (),
    ),
}


def _bars_section_33() -> Section:
    def decide(code: str) -> Decide:
        return lambda i, w: _tri(
            next(fired for c, fired, _, _ in expungement_bars_33(i) if c == code)
        )

    rules = {
        code: (cite, text)
        for code, _, cite, text in expungement_bars_33(EligibilityInputs(0))
    }
    codes = list(_BARS_33)
    nodes = [
        _ask(
            "bars33.acquitted",
            "Was the person found not guilty?",
            lambda i, w: YES if i.outcome == "acquitted" else NO,
            yes="bars33.skip",
            no=f"bars33.{codes[0]}",
            detail="The list names dismissed and no-billed cases, not acquittals.",
            citation="R.C. 2953.33(C)(1)",
        ),
        _result(
            "bars33.skip",
            "clear",
            "The list does not apply",
            "expungement_bars_33",
            "not_applicable",
        ),
    ]
    for code, following in zip(codes, [*codes[1:], None]):
        question, name, flags = _BARS_33[code]
        cite, text = rules[code]
        target = f"bars33.{following}" if following else NEXT
        nodes.append(
            _ask(
                f"bars33.{code}",
                question,
                decide(code),
                yes=f"bars33.{code}.bar",
                no=f"bars33.{code}.clear",
                unknown=f"bars33.{code}.question",
                detail=text,
                citation=cite,
                flags=flags,
            )
            if code != "third_degree_33"
            else Node(
                f"bars33.{code}",
                "decision",
                question,
                text
                + " The limit is more than one prior felony, or exactly one prior "
                "felony that is an F3 plus more than three prior convictions in "
                "total. The tool answers No only when the limit could not be met "
                "even if every conviction counted as prior. Otherwise an "
                "attorney decides.",
                cite,
                [
                    (NO, "No", f"bars33.{code}.clear"),
                    (UNKNOWN, "Possibly", f"bars33.{code}.question"),
                ],
                decide=decide(code),
            )
        )
        outcomes = [
            ("clear", f"No bar: {name}", "passed"),
            ("bar", f"Cannot be expunged: {name}", "failed"),
            ("question", f"Open question: {name}", "unknown"),
        ]
        for kind, label, status in outcomes:
            if code == "third_degree_33" and kind == "bar":
                continue
            nodes.append(
                Node(
                    f"bars33.{code}.{kind}",
                    kind,
                    label,
                    branches=[("", "", target)],
                    records=(code, status),
                )
            )
    return Section(
        "bars33",
        "Offences that cannot be expunged",
        "R.C. 2953.33(C)(1)",
        "These limit expungement of a dismissed or no-billed charge. They do not "
        "limit sealing.",
        nodes,
    )


def _sealing_bars_section_33() -> Section:
    return Section(
        "bars33",
        "Offences that cannot be expunged",
        "R.C. 2953.33(C)(1)",
        "No offence is barred from sealing once it ends without a conviction.",
        [
            _result(
                "bars33.sealing",
                "clear",
                "The list does not limit sealing",
                "expungement_bars_33",
                "not_applicable",
            )
        ],
    )


def _no_bill_section_33() -> Section:
    cite = "R.C. 2953.33(A)(2)"

    def ends(i: EligibilityInputs) -> Optional[date]:
        if i.no_bill_report_date is None:
            return None
        return add_months_round_down(i.no_bill_report_date, NO_BILL_WAIT_MONTHS)

    def over(i: EligibilityInputs, w: Walk) -> str:
        end = ends(i)
        return UNKNOWN if end is None else (YES if i.current_date >= end else NO)

    running = _result(
        "no_bill.running",
        "blocker",
        "Not yet: the two years are running",
        "no_bill_wait",
        "failed",
    )
    done = _result(
        "no_bill.done", "clear", "The two years are over", "no_bill_wait", "passed"
    )
    running.compute = done.compute = lambda i, w: ends(i)
    return Section(
        "no_bill",
        "Waiting period",
        cite,
        "Acquittals and dismissals have no waiting period. A no bill has two "
        "years.",
        [
            _ask(
                "no_bill.ask",
                "Did the grand jury return a no bill?",
                lambda i, w: YES if i.outcome == "ignored" else NO,
                yes="no_bill.over",
                no=NEXT,
                detail="The docket may show this as an ignored charge.",
                citation=cite,
            ),
            _ask(
                "no_bill.over",
                "Have two years passed since it was reported to the court?",
                over,
                yes="no_bill.done",
                no="no_bill.running",
                unknown="no_bill.question",
                unknown_label="Date unknown",
                detail="Counted from the day the foreperson or deputy "
                "foreperson reported the no bill.",
                citation=cite,
            ),
            done,
            running,
            _result(
                "no_bill.question",
                "question",
                "Open question: when was it reported?",
                "no_bill_wait",
                "unknown",
            ),
        ],
    )


def _verdict_section_33(remedy: str) -> Section:
    section = _verdict_section(remedy)
    section.citation = "R.C. 2953.33(B)(4)"
    for node in section.nodes:
        if node.id == "verdict.eligible":
            node.detail = (
                "Approval is not promised. The judge weighs the applicant's "
                "interest against the government's need to keep the record, and "
                "the attorney makes the final determination."
            )
    return section


# ---------------------------------------------------------------------------
# build and walk
# ---------------------------------------------------------------------------


def build_flowchart(remedy: str, periods: Iterable[WaitingPeriod]) -> Flowchart:
    """The chart for one remedy under one ruleset's waiting periods."""
    return Flowchart(
        remedy,
        [
            _scope_section(),
            *_exclusion_sections(),
            _sealing_only_section(remedy),
            _bar_check_section(),
            _waiting_section(remedy, list(periods)),
            _penalty_section(),
            _pending_section(),
            _verdict_section(remedy),
        ],
    )


def build_non_conviction_flowchart(remedy: str) -> Flowchart:
    """The R.C. 2953.33 chart. No ruleset periods: its one wait is statutory."""
    bars = (
        [_bars_section_33(), _bar_check_section("R.C. 2953.33(C)(1)")]
        if remedy == "expunge"
        else [_sealing_bars_section_33()]
    )
    return Flowchart(
        remedy,
        [
            _scope_section_33(),
            *bars,
            _no_bill_section_33(),
            _pending_section(PENDING_33_CITATION),
            _verdict_section_33(remedy),
        ],
    )


def walk(chart: Flowchart, inputs: EligibilityInputs) -> Walk:
    """Follow the chart for one charge, the way a reader would."""
    state = Walk()
    for section in chart.sections:
        nodes = {node.id: node for node in section.nodes}
        current = section.nodes[0].id
        while current != NEXT:
            node = nodes[current]
            if node.records:
                state.conditions.append(node.records)
            state.bars += node.kind == "bar"
            state.questions += node.kind == "question"
            state.blockers += node.kind == "blocker"
            if node.compute:
                state.earliest_date = node.compute(inputs, state)
            if node.kind == "end":
                state.outcome = node.outcome
                state.path.append((node.id, None))
                return state
            answer = node.decide(inputs, state) if node.decide else ""
            state.path.append((node.id, answer or None))
            current = next(t for a, _, t in node.branches if a == answer)
    raise AssertionError("the chart ran out of sections without an answer")


def flowchart_payload(periods: Iterable[WaitingPeriod]) -> dict[str, Any]:
    periods = list(periods)
    charts = {}
    for remedy in ("seal", "expunge"):
        charts[remedy] = build_flowchart(remedy, periods).as_dict()
        charts[f"{remedy}_non_conviction"] = build_non_conviction_flowchart(
            remedy
        ).as_dict()
    return charts
