"""The ruleset's offence classifications against the statutory enumerations.

R.C. 2953.32's statute-identity exclusions each name a closed list. Those
lists are the one part of the ruleset that can be checked mechanically rather
than argued about, so they are checked here: a flag on a section the statute
does not name is a bar the tool applies and the law does not.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

SEED_PATH = SRC_DIR / "eligibility" / "seed" / "ruleset_2025_10.json"

# R.C. 2901.01(A)(9)(a), transcribed from codes.ohio.gov (effective 2023-10-03,
# HB 33 of the 135th GA). This is the enumeration R.C. 2953.32(A)(1)(b) turns
# on. Transcribe, do not paraphrase: the list is the rule.
RC_2901_01_A9A = frozenset({
    "2903.01", "2903.02", "2903.03", "2903.04", "2903.11", "2903.12",
    "2903.13", "2903.15", "2903.18", "2903.21", "2903.211", "2903.22",
    "2905.01", "2905.02", "2905.11", "2905.32", "2907.02", "2907.03",
    "2907.05", "2909.02", "2909.03", "2909.24", "2911.01", "2911.02",
    "2911.11", "2917.01", "2917.02", "2917.03", "2917.31", "2917.321",
    "2919.25", "2921.03", "2921.04", "2921.34", "2923.161",
})

# Sections the seed flags as an offence of violence that (A)(9)(a) does not
# name. Each is a bar the tool currently applies without statutory authority
# at the section level, and each is recorded here rather than quietly removed,
# because removing the flag asserts the opposite (that the offence is NOT one
# of violence) and R.C. 2901.01(A)(9)(c) can still catch any of them on the
# facts of the case. Changing a legal rule needs the law students and OJPC,
# not a unilateral edit. See docs/eligibility-validation.md.
#
# This set must only ever shrink. A new entry means a new wrong bar.
KNOWN_UNAUTHORISED_VIOLENCE_FLAGS = frozenset({
    # Patient abuse. Not enumerated. Degree is F4, or F3 with a prior.
    "2903.34",
    # Repealed; no current text to check against. Convictions under the former
    # section can still sit on an old record.
    "2907.12",
    # Burglary. (A)(9)(a) names 2911.01, 2911.02 and 2911.11, not 2911.12.
    # Only (A)(3) is affected in practice: (A)(1) and (A)(2) are F2 and so are
    # barred by R.C. 2953.32(A)(1)(f) regardless.
    "2911.12",
    # Endangering children. Not enumerated. (B)(2)-(B)(4) are felonies, so the
    # flag changes the answer there.
    "2919.22",
})


def _seed() -> dict:
    return json.loads(SEED_PATH.read_text(encoding="utf-8"))


def _flagged_sections(flag: str) -> set[str]:
    return {
        offense["section"]
        for offense in _seed()["offenses"]
        if flag in (offense.get("flags") or {})
    }


def test_no_new_offence_of_violence_flag_lacks_statutory_authority():
    """A flag the statute does not authorise is a bar the law does not impose.

    R.C. 2953.32(A)(1)(b) excludes a felony offence of violence, and
    R.C. 2901.01(A)(9)(a) is the list it means. Flagging a section the list
    does not name tells an attorney their client is permanently barred when
    the statute does not say so, which is the worst direction for this tool
    to be wrong in.
    """
    flagged = _flagged_sections("offense_of_violence")
    unauthorised = flagged - RC_2901_01_A9A
    unexpected = unauthorised - KNOWN_UNAUTHORISED_VIOLENCE_FLAGS
    assert not unexpected, (
        "these sections are flagged as an offence of violence but are not "
        f"named in R.C. 2901.01(A)(9)(a): {sorted(unexpected)}. Either the "
        "flag is wrong or the enumeration in this file is out of date. Do not "
        "add to KNOWN_UNAUTHORISED_VIOLENCE_FLAGS to make this pass."
    )


def test_every_enumerated_offence_of_violence_is_flagged():
    """The opposite failure: a bar the statute imposes and the tool misses.

    This direction is the dangerous one for a client, since it would report a
    charge as clear when R.C. 2953.32(A)(1)(b) bars it.
    """
    flagged = _flagged_sections("offense_of_violence")
    missed = RC_2901_01_A9A - flagged
    assert not missed, (
        "R.C. 2901.01(A)(9)(a) names these sections as offences of violence "
        f"and the ruleset does not flag them: {sorted(missed)}"
    )


def test_the_known_exception_list_has_not_grown():
    """Pins the size, so an addition cannot slip in with an unrelated change."""
    assert len(KNOWN_UNAUTHORISED_VIOLENCE_FLAGS) == 4


def test_theft_in_office_is_only_rc_2921_41():
    """R.C. 2953.32(A)(1)(e) names one section, so the flag must name one too."""
    assert _flagged_sections("theft_in_office") == {"2921.41"}


def test_the_sealing_only_statutes_are_the_two_the_statute_names():
    """R.C. 2953.32(A)(2)(a) is R.C. 2919.25 and (A)(2)(b) is R.C. 2919.27.

    OJPC confirmed only two sealing-only categories exist, so a third flagged
    statute here would be inventing one.
    """
    assert _flagged_sections("domestic_violence") == {"2919.25"}
    assert _flagged_sections("protection_order_violation") == {"2919.27"}


def test_the_rc_2921_43_waiting_period_statute_is_only_that_section():
    """R.C. 2953.32(B)(1)(a)(iii) keys the seven-year rule to one section."""
    assert _flagged_sections("rc_2921_43") == {"2921.43"}
