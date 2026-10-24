"""Build typed eligibility inputs straight from SQLite.

Deliberately not built on ohio_catala_input_data.gather_client_data. That
gatherer produces one wide DataFrame with JSON columns, which is the right
shape for analysis and export but the wrong shape for a per-charge typed
record — mapping it row-by-row is what produced the whole-column assignment
bug in the original Decision_Logic/eligibility.py. It also drags pandas into
the request path. The gatherer keeps its job (inspection, CSV export); this
module feeds the engine.
"""

from __future__ import annotations

import re
import sqlite3
from dataclasses import replace
from datetime import date, datetime
from typing import Any, Optional

from .inputs import DEGREE_MAP, EligibilityInputs
from .rules import WaitingPeriod

_STATUTE = re.compile(r"^\s*(\d+)\s*[-.]\s*(\d+)\s*([A-Za-z0-9]*)\s*$")


def split_statute_code(
    raw: Optional[str],
) -> tuple[Optional[str], Optional[str], str]:
    """Split charges.raw_statute_code into (chapter, section, subsection).

    '2911-01A1' -> ('2911', '01', 'A1'). Section stays a string so a leading
    zero survives, matching offenses.section being TEXT.
    """
    if not raw:
        return None, None, ""
    match = _STATUTE.match(str(raw))
    if match is None:
        return None, None, ""
    return match.group(1), match.group(2), match.group(3).upper()


def _parse_date(value: Any) -> Optional[date]:
    """Parse a stored date. Schema says ISO-8601; docket text is less reliable."""
    if value in (None, ""):
        return None
    text = str(value).strip()
    try:
        return date.fromisoformat(text)
    except ValueError:
        pass
    for fmt in ("%m/%d/%Y", "%Y/%m/%d", "%m-%d-%Y"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    return None


def _nullable_bool(value: Any) -> Optional[bool]:
    """0/1/NULL from the core schema. NULL stays unknown."""
    if value is None:
        return None
    return bool(value)


def _fact_bool(value: Any, status: Any) -> Optional[bool]:
    """A facts row value, honouring status='unknown'."""
    if status is not None and str(status).strip().lower() == "unknown":
        return None
    if value is None:
        return None
    normalized = str(value).strip().lower()
    if normalized in {"true", "t", "yes", "y", "1"}:
        return True
    if normalized in {"false", "f", "no", "n", "0"}:
        return False
    return None


def load_waiting_periods(
    connection: sqlite3.Connection, ruleset_id: int
) -> list[WaitingPeriod]:
    rows = connection.execute(
        """
        SELECT remedy, level, months, measured_from, citation
        FROM waiting_periods WHERE ruleset_id = ?
        """,
        (ruleset_id,),
    ).fetchall()
    return [
        WaitingPeriod(
            remedy=row["remedy"],
            level=row["level"],
            months=int(row["months"]),
            measured_from=row["measured_from"],
            citation=row["citation"],
        )
        for row in rows
    ]


def _flags_by_charge(
    connection: sqlite3.Connection, ruleset_id: int, client_id: int
) -> dict[int, dict[str, int]]:
    rows = connection.execute(
        """
        SELECT co.charge_id, f.flag, f.needs_fact_check
        FROM charge_offenses co
        JOIN charges ch ON ch.id = co.charge_id
        JOIN cases ca ON ca.id = ch.case_id
        JOIN offense_flags f ON f.offense_id = co.offense_id
        WHERE f.ruleset_id = ? AND ca.client_id = ?
        """,
        (ruleset_id, client_id),
    ).fetchall()
    out: dict[int, dict[str, int]] = {}
    for row in rows:
        out.setdefault(int(row["charge_id"]), {})[row["flag"]] = int(
            row["needs_fact_check"]
        )
    return out


def _mapped_charges(connection: sqlite3.Connection, client_id: int) -> set[int]:
    rows = connection.execute(
        """
        SELECT co.charge_id FROM charge_offenses co
        JOIN charges ch ON ch.id = co.charge_id
        JOIN cases ca ON ca.id = ch.case_id
        WHERE ca.client_id = ?
        """,
        (client_id,),
    ).fetchall()
    return {int(row["charge_id"]) for row in rows}


def _current_facts(
    connection: sqlite3.Connection, client_id: int
) -> dict[tuple[Optional[int], str], tuple[Any, Any]]:
    """(charge_id, fact_name) -> (value, status) from the current_facts view."""
    rows = connection.execute(
        """
        SELECT charge_id, fact_name, value, status
        FROM current_facts
        WHERE client_id = ?
        """,
        (client_id,),
    ).fetchall()
    out: dict[tuple[Optional[int], str], tuple[Any, Any]] = {}
    for row in rows:
        charge_id = row["charge_id"]
        key = (None if charge_id is None else int(charge_id), row["fact_name"])
        out[key] = (row["value"], row["status"])
    return out


def _lookup_fact(
    facts: dict[tuple[Optional[int], str], tuple[Any, Any]],
    name: str,
    charge_id: Optional[int] = None,
) -> Optional[bool]:
    """Charge-scoped fact, falling back to the client-level row."""
    if charge_id is not None and (charge_id, name) in facts:
        value, status = facts[(charge_id, name)]
        return _fact_bool(value, status)
    if (None, name) in facts:
        value, status = facts[(None, name)]
        return _fact_bool(value, status)
    return None


def _lookup_fact_date(
    facts: dict[tuple[Optional[int], str], tuple[Any, Any]],
    name: str,
    charge_id: Optional[int] = None,
) -> Optional[date]:
    for key in ((charge_id, name), (None, name)):
        if key in facts:
            value, status = facts[key]
            if status is not None and str(status).strip().lower() == "unknown":
                return None
            return _parse_date(value)
    return None


def _felony_counts(
    connection: sqlite3.Connection, client_id: int
) -> tuple[Optional[int], Optional[int], bool]:
    """Return (clumped_count, not_clumped_count, discretionary).

    R.C. 2953.32(A)(1)(i). A `same_act_or_time` group counts as one with no
    discretion. A `same_proceeding_3_months` group may be refused by the court,
    so the two counts can differ and both scenarios have to be reported.
    Returns (None, None, False) when any felony degree is unknown, because a
    count built on unknown degrees is not a count.
    """
    rows = connection.execute(
        """
        SELECT ch.id, ch.degree
        FROM charges ch JOIN cases ca ON ca.id = ch.case_id
        WHERE ca.client_id = ? AND ch.outcome = 'convicted'
        """,
        (client_id,),
    ).fetchall()

    if any(row["degree"] is None or row["degree"] == "unknown" for row in rows):
        return None, None, False

    felony_ids = {
        int(row["id"])
        for row in rows
        if row["degree"] in DEGREE_MAP and DEGREE_MAP[row["degree"]][0] > 0
    }
    if not felony_ids:
        return 0, 0, False

    group_rows = connection.execute(
        """
        SELECT cg.id, cg.basis, cm.charge_id
        FROM clump_groups cg
        JOIN clump_members cm ON cm.clump_group_id = cg.id
        WHERE cg.client_id = ?
        """,
        (client_id,),
    ).fetchall()

    mandatory: dict[int, set[int]] = {}
    discretionary: dict[int, set[int]] = {}
    for row in group_rows:
        charge_id = int(row["charge_id"])
        if charge_id not in felony_ids:
            continue
        target = mandatory if row["basis"] == "same_act_or_time" else discretionary
        target.setdefault(int(row["id"]), set()).add(charge_id)

    def count(groups: list[set[int]]) -> int:
        grouped: set[int] = set()
        total = 0
        for members in groups:
            usable = members - grouped
            if usable:
                total += 1
                grouped |= usable
        return total + len(felony_ids - grouped)

    mandatory_groups = [m for m in mandatory.values() if len(m) > 1]
    discretionary_groups = [m for m in discretionary.values() if len(m) > 1]

    clumped = count(mandatory_groups + discretionary_groups)
    not_clumped = count(mandatory_groups)
    return clumped, not_clumped, bool(discretionary_groups) and clumped != not_clumped


def load_charge_inputs(
    connection: sqlite3.Connection,
    *,
    client_id: int,
    ruleset_id: int,
    as_of_date: Optional[date] = None,
    case_id: Optional[int] = None,
) -> list[tuple[EligibilityInputs, Optional[EligibilityInputs]]]:
    """Build inputs for a client's charges.

    Each element is (default_inputs, alternate_inputs). `alternate_inputs` is
    not None only when a discretionary clump group makes the felony count
    ambiguous, in which case the caller reports both scenarios.
    """
    current = as_of_date or date.today()
    flags = _flags_by_charge(connection, ruleset_id, client_id)
    mapped = _mapped_charges(connection, client_id)
    facts = _current_facts(connection, client_id)
    clumped, not_clumped, discretionary = _felony_counts(connection, client_id)

    sql = """
        -- restitution_owed is deliberately not read: the Catala spec models
        -- only a fine or fee that is a penalty for the conviction, and whether
        -- outstanding restitution bars discharge is an open legal question.
        SELECT ch.id, ch.degree, ch.outcome, ch.raw_statute_code,
               ch.final_discharge_date, ch.money_owed,
               ca.case_category, ca.id AS case_id
        FROM charges ch JOIN cases ca ON ca.id = ch.case_id
        WHERE ca.client_id = ?
    """
    params: list[Any] = [client_id]
    if case_id is not None:
        sql += " AND ca.id = ?"
        params.append(case_id)
    sql += " ORDER BY ca.id, ch.count_number, ch.id"
    rows = connection.execute(sql, tuple(params)).fetchall()

    # R.C. 2921.43 is a record-level trigger for the 7-year sealing rule.
    record_has_2921_43 = any(
        "rc_2921_43" in flags.get(int(row["id"]), {}) for row in rows
    )

    out: list[tuple[EligibilityInputs, Optional[EligibilityInputs]]] = []
    for row in rows:
        charge_id = int(row["id"])
        chapter, section, subsection = split_statute_code(row["raw_statute_code"])
        charge_flags = flags.get(charge_id, {})
        degree = row["degree"]
        felony_degree, misdemeanor_degree = (
            DEGREE_MAP.get(degree, (None, None))
            if degree not in (None, "unknown")
            else (None, None)
        )

        sexually_oriented: Optional[bool] = None
        if "sexually_oriented" in charge_flags:
            # needs_fact_check=1 means the statute alone does not settle it; a
            # human must confirm sexual motivation or victim age (R.C. 2950.01).
            # The facts table has no fact_name for that yet, so it stays unknown
            # and the charge is reported as needs_review. See docs note.
            sexually_oriented = None if charge_flags["sexually_oriented"] else True
        elif charge_id in mapped:
            sexually_oriented = False

        offense_of_violence: Optional[bool] = None
        if "offense_of_violence" in charge_flags:
            offense_of_violence = (felony_degree or 0) > 0
        elif charge_id in mapped:
            offense_of_violence = False

        inputs = EligibilityInputs(
            charge_id=charge_id,
            statute_chapter=chapter,
            statute_section=section,
            statute_subsection=subsection,
            felony_degree=felony_degree,
            misdemeanor_degree=misdemeanor_degree,
            degree_raw=None if degree == "unknown" else degree,
            is_felony_offense_of_violence=offense_of_violence,
            is_sexually_oriented_offense_under_rc_2950_01=sexually_oriented,
            is_theft_in_office_statute="theft_in_office" in charge_flags,
            is_domestic_violence_statute="domestic_violence" in charge_flags,
            is_protection_order_statute="protection_order_violation" in charge_flags,
            is_nonsupport_statute=(chapter == "2919" and section == "21"),
            record_includes_2921_43=record_has_2921_43,
            # Municipal-ordinance similarity is a per-case legal judgement; the
            # scraper cannot supply it. False for ORC chapters, unknown only
            # where the docket shows a municipal code we cannot classify.
            is_substantially_similar_municipal_ordinance=False,
            applicant_subject_to_chapter_2950_requirements=_lookup_fact(
                facts, "registry_subject", charge_id
            ),
            registry_requirements_end_date=_lookup_fact_date(
                facts, "registry_end_date", charge_id
            ),
            victim_under_13_in_offense_circumstances=_lookup_fact(
                facts, "victim_under_13", charge_id
            ),
            outstanding_fine_or_fee_that_is_penalty_for_conviction=_nullable_bool(
                row["money_owed"]
            ),
            has_pending_criminal_charges=_lookup_fact(
                facts, "pending_charges_elsewhere", None
            ),
            final_discharge_date=_parse_date(row["final_discharge_date"]),
            current_date=current,
            has_two_or_more_felonies_any_degree_after_counting_rules=(
                None if clumped is None else clumped >= 2
            ),
            outcome=row["outcome"],
            case_category=row["case_category"],
            offense_mapped=charge_id in mapped,
            sexually_oriented_needs_fact_check=bool(
                charge_flags.get("sexually_oriented", 0)
            ),
        )

        alternate: Optional[EligibilityInputs] = None
        if discretionary and felony_degree == 3:
            alternate = replace(
                inputs,
                has_two_or_more_felonies_any_degree_after_counting_rules=(
                    not_clumped >= 2
                ),
            )
        out.append((inputs, alternate))

    return out
