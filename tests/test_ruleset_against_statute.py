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
#
# The sentence has three parts, and all three are the list. An earlier
# transcription stopped after the first, which made four correct flags look
# unauthorised.
#
# 1. Whole sections: "A violation of section 2903.01, ... or 2923.161".
RC_2901_01_A9A = frozenset({
    "2903.01", "2903.02", "2903.03", "2903.04", "2903.11", "2903.12",
    "2903.13", "2903.15", "2903.18", "2903.21", "2903.211", "2903.22",
    "2905.01", "2905.02", "2905.11", "2905.32", "2907.02", "2907.03",
    "2907.05", "2909.02", "2909.03", "2909.24", "2911.01", "2911.02",
    "2911.11", "2917.01", "2917.02", "2917.03", "2917.31", "2917.321",
    "2919.25", "2921.03", "2921.04", "2921.34", "2923.161",
})

# 2. Named divisions only: "of division (A)(1) of section 2903.34, of division
# (A)(1), (2), or (3) of section 2911.12, or of division (B)(1), (2), (3), or
# (4) of section 2919.22". Other divisions of these sections are not
# enumerated, so the flag must sit on the subsection rows, never the section.
RC_2901_01_A9A_DIVISIONS = {
    "2903.34": frozenset({"A1"}),
    "2911.12": frozenset({"A1", "A2", "A3"}),
    "2919.22": frozenset({"B1", "B2", "B3", "B4"}),
}

# 3. "or felonious sexual penetration in violation of former section 2907.12".
RC_2901_01_A9A_FORMER = frozenset({"2907.12"})

# R.C. 2901.01(A)(9)(e): "A violation of division (C) of section 959.131".
# A separate lettered division, but just as much a statute-identity rule.
RC_2901_01_A9E_DIVISIONS = {"959.131": frozenset({"C"})}

ENUMERATED_DIVISIONS = {**RC_2901_01_A9A_DIVISIONS, **RC_2901_01_A9E_DIVISIONS}
ENUMERATED_SECTIONS = (
    RC_2901_01_A9A | RC_2901_01_A9A_FORMER | frozenset(ENUMERATED_DIVISIONS)
)


def _seed() -> dict:
    return json.loads(SEED_PATH.read_text(encoding="utf-8"))


def _flagged_sections(flag: str) -> set[str]:
    return {
        offense["section"]
        for offense in _seed()["offenses"]
        if flag in (offense.get("flags") or {})
    }


def _flagged_rows(flag: str) -> set[tuple[str, str]]:
    return {
        (offense["section"], offense.get("subsection") or "")
        for offense in _seed()["offenses"]
        if flag in (offense.get("flags") or {})
    }


def test_no_offence_of_violence_flag_lacks_statutory_authority():
    """A flag the statute does not authorise is a bar the law does not impose.

    R.C. 2953.32(A)(1)(b) excludes a felony offence of violence, and
    R.C. 2901.01(A)(9)(a) and (e) are the statute-identity lists it means.
    Flagging a section the lists do not name tells an attorney their client is
    permanently barred when the statute does not say so, which is the worst
    direction for this tool to be wrong in. (A)(9)(c) can still reach other
    offences on the facts, but no flag can represent that.
    """
    unauthorised = _flagged_sections("offense_of_violence") - ENUMERATED_SECTIONS
    assert not unauthorised, (
        "these sections are flagged as an offence of violence but are not "
        f"named in R.C. 2901.01(A)(9)(a) or (e): {sorted(unauthorised)}. Either "
        "the flag is wrong or the enumeration in this file is out of date."
    )


def test_division_limited_sections_are_flagged_only_on_named_divisions():
    """2903.34, 2911.12, 2919.22 and 959.131 are enumerated by division.

    A whole-section flag would bar the divisions the statute leaves out, for
    example child endangering under 2919.22(B)(5), which is a sexually oriented
    offence and not an enumerated offence of violence.
    """
    rows = _flagged_rows("offense_of_violence")
    for section, divisions in ENUMERATED_DIVISIONS.items():
        flagged = {sub for sec, sub in rows if sec == section}
        assert flagged == set(divisions), (
            f"R.C. 2901.01(A)(9) names {section} divisions {sorted(divisions)}; "
            f"the ruleset flags {sorted(flagged)}"
        )


def test_every_enumerated_offence_of_violence_is_flagged():
    """The opposite failure: a bar the statute imposes and the tool misses.

    This direction is the dangerous one for a client, since it would report a
    charge as clear when R.C. 2953.32(A)(1)(b) bars it.
    """
    missed = ENUMERATED_SECTIONS - _flagged_sections("offense_of_violence")
    assert not missed, (
        "R.C. 2901.01(A)(9) names these sections as offences of violence "
        f"and the ruleset does not flag them: {sorted(missed)}"
    )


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
