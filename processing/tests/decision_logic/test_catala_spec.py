"""Checks on the Catala spec that do not need the Catala compiler.

The spec is the normative statement of the rules, and the only thing that can
actually prove it is well-formed is `catala typecheck`, which runs in CI (see
the `catala-spec` job). That leaves a gap on a developer machine, where the
file can be edited freely and nothing complains until push.

These tests close the two gaps that have actually caused trouble:

1. Structural: a declared `internal` or `output` with no definition, or an
   identifier that is used but never declared. Both are compile errors, and
   both are cheap to catch here.
2. Drift: a reviewer-supplied fact that the engine consults and the spec does
   not model. That already happened once - three of the law team's findings
   reached `rules.py` while the spec went on describing an earlier version of
   the rules, which makes the spec quietly untrustworthy to the person reading
   it to validate the law.

Neither test says the spec is legally correct. Only OJPC and the law students
can say that.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

SPEC_DIR = Path(__file__).resolve().parents[2] / "src" / "decision_logic"
# Convictions (R.C. 2953.32) and everything else (R.C. 2953.33).
CONVICTIONS, NON_CONVICTIONS = SPEC_PATHS = (
    SPEC_DIR / "ohio_record_eligibility.catala_en",
    SPEC_DIR / "ohio_non_conviction_eligibility.catala_en",
)


def _code(path: Path) -> str:
    """A spec with comments stripped, so prose cannot be read as code."""
    text = path.read_text(encoding="utf-8")
    return "\n".join(line.split("#", 1)[0] for line in text.splitlines())


# Catala keywords, builtins and the module/scope names. Anything outside this
# set has to be a declared name.
RESERVED = frozenset(
    {
        "Module", "Ohio_record_eligibility", "OhioRecordEligibility", "catala",
        "Ohio_non_conviction_eligibility", "OhioNonConvictionEligibility",
        "declaration", "scope", "definition", "equals", "content",
        "input", "internal", "output",
        "boolean", "integer", "date", "decimal", "money", "duration",
        "if", "then", "else", "and", "or", "not", "true", "false",
        "of", "day", "month", "year",
        "Date", "add_round_down",
    }
)


@pytest.fixture(scope="module", params=SPEC_PATHS, ids=lambda p: p.stem)
def spec_code(request) -> str:
    return _code(request.param)


@pytest.fixture(scope="module")
def declarations(spec_code: str) -> dict[str, str]:
    found: dict[str, str] = {}
    for kind, name in re.findall(
        r"^\s*(input|internal|output)\s+(\w+)\s+content", spec_code, re.M
    ):
        assert name not in found, f"{name} is declared twice"
        found[name] = kind
    assert found, "no declarations parsed - has the spec's syntax changed?"
    return found


@pytest.fixture(scope="module")
def definitions(spec_code: str) -> list[str]:
    return re.findall(r"^\s*definition\s+(\w+)\s+equals", spec_code, re.M)


def test_every_internal_and_output_is_defined(declarations, definitions):
    """A declared value with no definition does not typecheck."""
    missing = [
        name
        for name, kind in declarations.items()
        if kind in ("internal", "output") and definitions.count(name) == 0
    ]
    assert not missing, f"declared but never defined: {sorted(missing)}"


def test_nothing_is_defined_twice(declarations, definitions):
    duplicated = sorted({n for n in definitions if definitions.count(n) > 1})
    assert not duplicated, f"defined more than once: {duplicated}"


def test_inputs_are_not_defined(declarations, definitions):
    """An input comes from the caller; defining one would shadow it."""
    defined_inputs = sorted(
        {n for n in definitions if declarations.get(n) == "input"}
    )
    assert not defined_inputs, f"inputs with definitions: {defined_inputs}"


def test_every_definition_has_a_declaration(declarations, definitions):
    undeclared = sorted({n for n in definitions if n not in declarations})
    assert not undeclared, f"defined without a declaration: {undeclared}"


def test_every_identifier_used_is_declared(spec_code, declarations):
    """Catches a typo'd or renamed reference, which is a compile error."""
    body = re.sub(
        r"^\s*(input|internal|output)\s+\w+\s+content.*$", "", spec_code, flags=re.M
    )
    used = set(re.findall(r"\b([a-zA-Z_]\w*)\b", body))
    unknown = sorted(used - RESERVED - set(declarations))
    assert not unknown, f"used but not declared: {unknown}"


# --- drift: the spec has to model what the engine asks a reviewer -----------

# Each reviewer-answerable fact in the engine, paired with the substring that
# identifies the concept in the spec. The names differ by design: the spec is
# written in the statute's vocabulary and the engine in the database's. Pairing
# them here is what makes the correspondence checkable instead of assumed.
REVIEWER_FACTS = {
    "degree": "felony_degree",
    "sexual_motivation": "sexually_oriented",
    "traffic_exception": "traffic_exception_ruled_out",
    "municipal_dv_similarity": "municipal_ordinance_similar_to_domestic_violence",
    "same_act_other_disposition": "same_act_produced_other_disposition",
    "victim_under_13": "victim_under_13_in_offense_circumstances",
    "registry_subject": "chapter_2950_requirements",
    "registry_end_date": "registry_requirements_end_date",
    "pending_charges_elsewhere": "has_pending_criminal_charges",
    "no_bill_report_date": "no_bill_report_date",
}


@pytest.mark.parametrize(("engine_fact", "spec_name"), sorted(REVIEWER_FACTS.items()))
def test_spec_models_every_reviewer_fact(engine_fact, spec_name):
    assert any(spec_name in _code(path) for path in SPEC_PATHS), (
        f"the engine asks a reviewer for {engine_fact!r}, but the spec has no "
        f"{spec_name!r}. Either model it in the spec or stop asking for it."
    )


def test_reviewer_fact_list_matches_the_api():
    """If the API gains a reviewer fact, this mapping has to gain a row.

    Without this, a new fact could be added to the API and the spec would fall
    behind silently, which is the exact failure this file exists to prevent.
    """
    from api.server import BOOLEAN_FACTS, DATE_FACTS, ENUM_FACTS

    api_facts = set(BOOLEAN_FACTS) | set(DATE_FACTS) | set(ENUM_FACTS)
    assert api_facts == set(REVIEWER_FACTS), (
        "REVIEWER_FACTS is out of step with the API's accepted facts. "
        f"only in the API: {sorted(api_facts - set(REVIEWER_FACTS))}; "
        f"only here: {sorted(set(REVIEWER_FACTS) - api_facts)}"
    )


def test_non_conviction_is_routed_out_of_scope():
    """R.C. 2953.32 governs convictions; 2953.33 is a separate scope.

    A dismissal must not be answered under this module's rules at all, so the
    conviction test has to gate both verdicts and precede the explanation code.
    """
    spec_code = _code(CONVICTIONS)
    assert "charge_is_conviction" in spec_code
    for verdict in ("sealing_possible", "expungement_possible"):
        block = re.search(
            rf"definition {verdict} equals(.*?)(?=\n\s*(?:definition|#|\Z))",
            spec_code,
            re.S,
        )
        assert block, f"could not find the {verdict} definition"
        assert "charge_is_conviction" in block.group(1), (
            f"{verdict} does not test charge_is_conviction, so a non-conviction "
            "would be answered under R.C. 2953.32"
        )
