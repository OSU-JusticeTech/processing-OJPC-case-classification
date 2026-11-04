"""
Ohio record-sealing / expungement data gatherer (no eligibility calculations).

Purpose
-------
Gather the database inputs for ONE client into a single pandas DataFrame:
one row per charge, with client/case/charge fields plus mapped offense data,
ruleset flags, waiting-period configuration, current facts, and clumping data.

This module intentionally does NOT calculate Catala inputs or eligibility.
It does not infer missing facts, resolve legal ambiguities, or decide whether
any charge can be sealed or expunged. Write those calculations separately.

Expected database:
  * Core tables: clients, cases, charges
  * Optional rules/fact tables: rulesets, offenses, charge_offenses,
    offense_flags, waiting_periods, current_facts (or facts), clump_groups,
    clump_members

Example:
    import sqlite3
    from ohio_catala_input_data import gather_client_data

    with sqlite3.connect("ohio_records.sqlite") as conn:
        df = gather_client_data(
            conn,
            client_id=123,
            as_of_date="2026-10-21",
            ruleset_version="2025-10",
        )
    df.to_csv("client_123_catala_inputs.csv", index=False)

Output:
  * A single DataFrame, one row per charge.
  * Client-wide facts and rule metadata are repeated on each charge row.
  * For a valid client with no charges, returns an empty DataFrame with the
    core output columns.
  * Variable-length table data is retained in clearly named JSON string
    columns (e.g. offense_flags_json, clump_memberships_json) where a clean
    one-to-many join would otherwise duplicate charge rows.
"""

from __future__ import annotations

import json
import sqlite3
from typing import Any, Optional

import pandas as pd


# ===========================================================================
# CATAl INPUT OUTLINE / RULE-TO-HANDOUT MAP
# ===========================================================================
#
# These are a planning checklist, NOT executable legal rules. The page/step
# references below follow the October 2025 OJPC handout supplied with the
# project. Verify the current statute and the handout before production use.
#
# A. APPLICANT / RECORD SCOPE
#    Suggested input fields:
#      client_id, full_name, date_of_birth
#      case_id, court, case_number, case_status, case_category
#      charge_id, count_number, raw_offense_text, raw_statute_code, degree,
#      outcome, disposition_raw, disposition_date, sentence,
#      final_discharge_date, restitution_owed, money_owed
#    Handout mapping:
#      Header: "A guide for adult convictions"; Steps 1-4 overall.
#      The DOB is available but this function does not calculate age at
#      offense or determine whether transition provisions apply. The supplied
#      schema does not necessarily have offense_date.
#
# B. OFFENSE IDENTITY / LEGAL MAPPING
#    Suggested fields:
#      offense_id, offense_section, offense_subsection, offense_name,
#      mapping rows / mapping metadata if your schema stores it
#    Handout mapping:
#      Step 1: offenses that cannot be sealed or expunged; listed statutory
#      exclusions (including traffic, theft in office, offenses of violence,
#      sexually oriented offenses / Chapter 2950, victim under 13, DV,
#      protection-order violations).
#    Use reviewed statute/subsection mapping rather than raw text alone.
#
# C. OFFENSE EXCLUSION FLAGS
#    Suggested inputs are emitted as offense_flags_json, one item per
#    ruleset/offense flag, preserving needs_fact_check and note:
#      offense_of_violence, sexually_oriented, traffic, theft_in_office,
#      domestic_violence, protection_order_violation, rc_2921_43, etc.
#    Handout mapping:
#      Step 1: "WHAT OFFENSES CANNOT BE SEALED OR EXPUNGED?"
#    Important review notes from project discussion:
#      * Do not interpret a broad `traffic` flag as excluding every Title 45
#        offense. The supplied clarification identifies Chapters 4506, 4507,
#        4510, 4511, and 4549; statute/chapter-level mapping needs review.
#      * Domestic violence and protection-order violation have remedy-specific
#        treatment in the supplied clarifications (sealing may be allowed in
#        specified cases while expungement is not).
#      * Victim-under-13 exclusion has the nonsupport-of-dependents exception.
#      * Theft in office is an exclusion.
#      * Offense-of-violence and sexually-oriented definitions can depend on
#        statutory definitions / circumstances; preserve review flags.
#
# D. APPLICANT-WIDE CONVICTION COUNTS / CLUMPING
#    Suggested inputs:
#      all charges for the client (the DataFrame is already client-scoped);
#      each charge's degree and outcome; clump group identifiers and members;
#      any lawyer-entered clump decision, rationale, and review status if stored.
#    Handout mapping:
#      Step 1: third-degree felony exclusion thresholds; handout bullets refer
#      to the applicant's full record and conviction counts.
#    Legal issue:
#      The handout threshold language was flagged in the project as internally
#      difficult to reconcile. Do not silently decide how F3 counts/clumping
#      affect eligibility. This file only gathers source rows.
#
# E. VICTIM AGE / SUBSECTION / REGISTRY FACTS
#    Fact columns are pivoted into:
#      fact__<fact_name>__value, fact__<fact_name>__status,
#      fact__<fact_name>__source_note, and fact__<fact_name>__recorded_at.
#    Normalized nullable-Boolean columns are also emitted:
#      victim_under_13 (charge-level) and pending_charges (client-level).
#    Handout mapping:
#      Step 1: victim under 13 (except nonsupport); sexually-oriented offense
#      while subject to R.C. Chapter 2950 requirements.
#      Exact offense subsection can affect special treatment, including DV.
#    A missing fact is simply missing; it is not converted to False.
#
# F. DISCHARGE / WAITING PERIOD
#    Suggested fields:
#      final_discharge_date, sentence, restitution_owed, money_owed,
#      plus waiting-period rows emitted in waiting_periods_json.
#    Handout mapping:
#      Step 2: waiting periods (the specific waiting periods for sealing vs
#      expungement, and any offense-specific/special periods).
#      Step 3: completion of sentence / final discharge, including applicable
#      custody, supervision, and penalty fine/fee components.
#    The coarse schema fields do not distinguish court costs from penalty
#    fines/fees or fully document every sentence component; keep that gap
#    visible in your own Catala input logic.
#
# G. PENDING CHARGES
#    Suggested inputs:
#      case rows for the client plus pending_charges_elsewhere fact, if present.
#    Handout mapping:
#      Step 3: whether the applicant has pending criminal charges.
#    A list of cases is not by itself proof that there are no pending charges;
#    jurisdiction, search scope, and search date may need separate evidence.
#
# H. REHABILITATION AND INTEREST BALANCING
#    Suggested inputs:
#      explicit, reviewed applicant-assessment facts, if your schema adds them.
#    Handout mapping:
#      Step 4: rehabilitation to the satisfaction of the court and balancing
#      the applicant's interest against legitimate governmental needs.
#    These are judicial assessments, not facts this module should infer from
#    charge metadata. If not stored, no columns will be produced for them.
#
# I. SPECIAL STATUTORY RULES
#    Suggested inputs:
#      statute section/subsection, offense flags, rule citations/notes,
#      ruleset version and effective dates, remedy-specific waiting periods.
#    Handout mapping:
#      Step 2 plus Step 1 where the handout identifies special categories
#      (including R.C. 2921.43 and R.C. Chapter 2950).
#    The ruleset's own citation/notes are retained where available.
#
# J. RULE VERSION / AUDITABILITY
#    Suggested fields:
#      selected_ruleset_id, selected_ruleset_version, effective_from,
#      effective_to, status, approval metadata; flags/periods and their notes.
#    Handout mapping:
#      Supports all steps by recording which reviewed interpretation was used.
#    This function selects data only; it does not decide whether a ruleset is
#    legally correct or approved beyond selecting the requested/effective row.
#
# Suggested implementation approach:
#   1. Use the fields below as the raw Catala input record.
#   2. Add your own pure transformation functions from a DataFrame row to
#      typed Catala inputs.
#   3. Keep legal decisions in versioned rules and tests, not in this gatherer.
# ===========================================================================


CORE_COLUMNS = [
    "client_id", "full_name", "date_of_birth",
    "case_id", "court", "case_number", "case_status", "case_category",
    "charge_id", "count_number", "raw_offense_text", "raw_statute_code",
    "degree", "outcome", "disposition_raw", "disposition_date", "sentence",
    "final_discharge_date", "restitution_owed", "money_owed", "charge_notes",
    "charge_snapshot_id",
]


def _table_exists(conn: sqlite3.Connection, name: str) -> bool:
    row = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type IN ('table', 'view') AND name = ?",
        (name,),
    ).fetchone()
    return row is not None


def _columns(conn: sqlite3.Connection, name: str) -> list[str]:
    # PRAGMA table_info cannot parameterize table names; name is internal schema
    # metadata discovered from sqlite_master, not caller-provided SQL.
    return [row[1] for row in conn.execute(f'PRAGMA table_info("{name}")').fetchall()]


def _rows(conn: sqlite3.Connection, sql: str, params: tuple = ()) -> list[dict[str, Any]]:
    return pd.read_sql_query(sql, conn, params=params).to_dict("records")


def _json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, default=str, sort_keys=True)


def _as_nullable_bool(value: Any, status: Any = None) -> Optional[bool]:
    """Convert a stored yes/no-style fact to True/False; preserve unknowns as None."""
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return None
    if status is not None and str(status).strip().lower() == "unknown":
        return None

    normalized = str(value).strip().lower()
    if normalized in {"true", "t", "yes", "y", "1"}:
        return True
    if normalized in {"false", "f", "no", "n", "0"}:
        return False
    return None


def _current_fact_bool(
    fact_rows: list[dict[str, Any]],
    fact_name: str,
    charge_id: Optional[int] = None,
) -> Optional[bool]:
    """
    Read a boolean fact from current facts.

    Charge-scoped facts use the matching charge row, with a client-level value
    as fallback. Client-wide facts use only charge_id=NULL. If conflicting
    values exist in the supplied rows, return None rather than guessing.
    """
    matching = [
        row for row in fact_rows
        if str(row.get("fact_name")) == fact_name
    ]

    if charge_id is None:
        matching = [
            row for row in matching
            if row.get("charge_id") is None or pd.isna(row.get("charge_id"))
        ]
    else:
        charge_matches = [
            row for row in matching
            if row.get("charge_id") is not None
            and not pd.isna(row.get("charge_id"))
            and int(row.get("charge_id")) == int(charge_id)
        ]
        if charge_matches:
            matching = charge_matches
        else:
            matching = [
                row for row in matching
                if row.get("charge_id") is None or pd.isna(row.get("charge_id"))
            ]

    values = {
        _as_nullable_bool(row.get("value"), row.get("status"))
        for row in matching
    }
    values.discard(None)
    if len(values) == 1:
        # A value is usable only if there is no explicit unknown/conflicting
        # current fact for the same scope.
        has_unknown = any(
            _as_nullable_bool(row.get("value"), row.get("status")) is None
            for row in matching
        )
        return None if has_unknown else next(iter(values))
    return None


def _choose_ruleset(
    conn: sqlite3.Connection,
    as_of_date: Optional[str],
    ruleset_version: Optional[str],
) -> Optional[dict[str, Any]]:
    if not _table_exists(conn, "rulesets"):
        return None

    columns = _columns(conn, "rulesets")
    if "version" not in columns or "status" not in columns:
        return None

    where = []
    params: list[Any] = []
    if ruleset_version:
        where.append("version = ?")
        params.append(ruleset_version)
    if "status" in columns:
        where.append("status = 'published'")
    if as_of_date and "effective_from" in columns:
        where.append("date(effective_from) <= date(?)")
        params.append(as_of_date)
    if as_of_date and "effective_to" in columns:
        where.append("(effective_to IS NULL OR date(effective_to) >= date(?))")
        params.append(as_of_date)

    order = " ORDER BY date(effective_from) DESC, id DESC" if "effective_from" in columns and "id" in columns else ""
    sql = 'SELECT * FROM rulesets'
    if where:
        sql += " WHERE " + " AND ".join(where)
    sql += order + " LIMIT 1"
    found = _rows(conn, sql, tuple(params))
    return found[0] if found else None


def _add_json_column(frame: pd.DataFrame, column: str, values: dict[int, list[dict]]) -> pd.DataFrame:
    if frame.empty:
        if column not in frame.columns:
            frame[column] = pd.Series(dtype="object")
        return frame
    frame[column] = frame["charge_id"].map(lambda charge_id: _json(values.get(int(charge_id), [])))
    return frame


def gather_client_data(
    conn: sqlite3.Connection,
    client_id: int,
    as_of_date: Optional[str] = None,
    ruleset_version: Optional[str] = None,
) -> pd.DataFrame:
    """
    Return all currently modeled database inputs for one client as one DataFrame.

    No eligibility decisions are made. The optional as_of_date and
    ruleset_version only select the ruleset configuration to include.
    """
    required = {"clients", "cases", "charges"}
    missing = sorted(name for name in required if not _table_exists(conn, name))
    if missing:
        raise RuntimeError("Missing required core tables: " + ", ".join(missing))

    client_exists = conn.execute(
        "SELECT 1 FROM clients WHERE id = ?", (int(client_id),)
    ).fetchone()
    if client_exists is None:
        raise ValueError(f"No client found with clients.id={client_id}.")

    # Core data: one row per charge, with applicant and case context repeated.
    # These are source fields only; no outcome or waiting-period logic is applied.
    frame = pd.read_sql_query(
        """
        SELECT
            cl.id AS client_id,
            cl.full_name,
            cl.date_of_birth,
            ca.id AS case_id,
            ca.court,
            ca.case_number,
            ca.status AS case_status,
            ca.case_category,
            ch.id AS charge_id,
            ch.count_number,
            ch.raw_offense_text,
            ch.raw_statute_code,
            ch.degree,
            ch.outcome,
            ch.disposition_raw,
            ch.disposition_date,
            ch.sentence,
            ch.final_discharge_date,
            ch.restitution_owed,
            ch.money_owed,
            ch.notes AS charge_notes,
            ch.snapshot_id AS charge_snapshot_id
        FROM charges ch
        JOIN cases ca ON ca.id = ch.case_id
        JOIN clients cl ON cl.id = ca.client_id
        WHERE cl.id = ?
        ORDER BY ca.id, ch.count_number, ch.id
        """,
        conn,
        params=(int(client_id),),
    )

    # A client may have no charges. Return a valid empty frame, not an error.
    if frame.empty:
        frame = pd.DataFrame(columns=CORE_COLUMNS)

    # Add a compact client-wide case list to every row. This helps your own
    # pending-charge logic without treating case status as a legal conclusion.
    case_rows = _rows(
        conn,
        """
        SELECT id AS case_id, court, case_number, status AS case_status,
               case_category
        FROM cases WHERE client_id = ?
        ORDER BY id
        """,
        (int(client_id),),
    )
    cases_json = _json(case_rows)
    frame["client_cases_json"] = cases_json

    # Keep all statute mappings for a charge rather than assuming there is
    # exactly one mapping. `charge_offenses` may be absent in a partial DB.
    offense_map: dict[int, list[dict]] = {}
    if _table_exists(conn, "charge_offenses") and _table_exists(conn, "offenses"):
        offense_rows = _rows(
            conn,
            """
            SELECT co.charge_id, o.id AS offense_id, o.section AS offense_section,
                   o.subsection AS offense_subsection, o.name AS offense_name
            FROM charge_offenses co
            JOIN offenses o ON o.id = co.offense_id
            """,
        )
        for item in offense_rows:
            offense_map.setdefault(int(item["charge_id"]), []).append(
                {k: v for k, v in item.items() if k != "charge_id"}
            )
    frame = _add_json_column(frame, "offense_mappings_json", offense_map)

    # Select a ruleset only to gather its configuration; this does not endorse
    # its legal interpretation. Keep the complete row for auditability.
    selected_ruleset = _choose_ruleset(conn, as_of_date, ruleset_version)
    frame["selected_ruleset_json"] = _json(selected_ruleset) if selected_ruleset else None
    frame["selected_ruleset_version"] = (
        selected_ruleset.get("version") if selected_ruleset else None
    )
    ruleset_id = selected_ruleset.get("id") if selected_ruleset else None

    # Offense flags: preserve all flags, notes, and needs_fact_check markers.
    flag_map: dict[int, list[dict]] = {}
    if ruleset_id is not None and _table_exists(conn, "offense_flags"):
        flag_cols = _columns(conn, "offense_flags")
        if {"offense_id", "ruleset_id", "flag"}.issubset(flag_cols):
            flags = _rows(
                conn,
                "SELECT * FROM offense_flags WHERE ruleset_id = ?",
                (ruleset_id,),
            )
            # Link each flag to the charge through its offense mapping.
            charge_offense_ids: dict[int, list[int]] = {}
            if _table_exists(conn, "charge_offenses"):
                for item in _rows(conn, "SELECT charge_id, offense_id FROM charge_offenses"):
                    charge_offense_ids.setdefault(int(item["charge_id"]), []).append(int(item["offense_id"]))
            for charge, offense_ids in charge_offense_ids.items():
                for flag in flags:
                    if int(flag["offense_id"]) in offense_ids:
                        flag_map.setdefault(charge, []).append(
                            {k: v for k, v in flag.items() if k not in {"ruleset_id", "offense_id"}}
                            | {"offense_id": flag["offense_id"]}
                        )
    frame = _add_json_column(frame, "offense_flags_json", flag_map)

    # Waiting periods are configuration rows, not computed dates. Keep every
    # row for the selected ruleset so Catala mapping can choose remedy/level.
    waiting_period_rows: list[dict] = []
    if ruleset_id is not None and _table_exists(conn, "waiting_periods"):
        waiting_period_rows = _rows(
            conn, "SELECT * FROM waiting_periods WHERE ruleset_id = ?", (ruleset_id,)
        )
    waiting_json = _json(waiting_period_rows)
    frame["waiting_periods_json"] = waiting_json

    # Facts: use current_facts view if available, otherwise select latest fact
    # rows from `facts` when the expected timestamp/id columns are present.
    fact_rows: list[dict] = []
    if _table_exists(conn, "current_facts"):
        fact_rows = _rows(
            conn,
            """
            SELECT * FROM current_facts
            WHERE client_id = ? AND (charge_id IS NULL OR charge_id IN (
                SELECT ch.id FROM charges ch JOIN cases ca ON ca.id = ch.case_id
                WHERE ca.client_id = ?
            ))
            """,
            (int(client_id), int(client_id)),
        )
    elif _table_exists(conn, "facts"):
        fact_columns = set(_columns(conn, "facts"))
        if {"client_id", "fact_name"}.issubset(fact_columns):
            raw_facts = _rows(
                conn,
                "SELECT * FROM facts WHERE client_id = ?",
                (int(client_id),),
            )
            # If a current_facts view was not installed, retain all fact history
            # as JSON rather than guessing which record is current.
            fact_rows = raw_facts

    # Put each fact's value/status/provenance in separate, readable columns.
    # Client-level facts (charge_id NULL) repeat across all charge rows.
    # Charge-level facts are only attached to their matching charge row.
    fact_names = sorted({str(row.get("fact_name")) for row in fact_rows if row.get("fact_name") is not None})
    for fact_name in fact_names:
        safe_name = "".join(ch if ch.isalnum() else "_" for ch in fact_name)
        for source_key, suffix in (
            ("value", "value"),
            ("status", "status"),
            ("source_note", "source_note"),
            ("recorded_at", "recorded_at"),
        ):
            col = f"fact__{safe_name}__{suffix}"
            values_by_charge: dict[Optional[int], Any] = {}
            for item in fact_rows:
                if str(item.get("fact_name")) != fact_name:
                    continue
                charge_id_value = item.get("charge_id")
                charge_key = None if charge_id_value is None or pd.isna(charge_id_value) else int(charge_id_value)
                # Prefer the row from the current_facts view as already-current.
                values_by_charge[charge_key] = item.get(source_key)
            def get_fact_value(charge_id: Any) -> Any:
                charge_key = None if pd.isna(charge_id) else int(charge_id)
                if charge_key in values_by_charge:
                    return values_by_charge[charge_key]
                return values_by_charge.get(None)
            if not frame.empty:
                frame[col] = frame["charge_id"].map(get_fact_value)
            else:
                frame[col] = pd.Series(dtype="object")
    frame["all_fact_rows_json"] = _json(fact_rows)

    # Normalized Catala-facing facts:
    #   * victim_under_13 is charge-specific (with client-level fallback).
    #   * pending_charges is client-level and therefore repeats on every row.
    # Unknown, missing, or conflicting facts remain None; they are not treated
    # as False. When only raw historical `facts` rows are available, this
    # gatherer does not guess which historical value is current.
    if not _table_exists(conn, "current_facts") and _table_exists(conn, "facts"):
        # The raw facts table may contain history. Only use a fact when there is
        # exactly one record for the relevant scope; otherwise preserve unknown.
        pass

    current_fact_rows = fact_rows
    if not _table_exists(conn, "current_facts") and _table_exists(conn, "facts"):
        # Avoid silently choosing among historical versions in the raw table.
        # Single-record facts are still safe to expose as normalized columns.
        safe_rows = []
        for fact_name in ("victim_under_13", "pending_charges_elsewhere"):
            candidates = [
                row for row in fact_rows
                if str(row.get("fact_name")) == fact_name
            ]
            scopes: dict[Optional[int], list[dict[str, Any]]] = {}
            for row in candidates:
                raw_charge_id = row.get("charge_id")
                scope = None if raw_charge_id is None or pd.isna(raw_charge_id) else int(raw_charge_id)
                scopes.setdefault(scope, []).append(row)
            for rows_for_scope in scopes.values():
                if len(rows_for_scope) == 1:
                    safe_rows.append(rows_for_scope[0])
        current_fact_rows = safe_rows

    if frame.empty:
        frame["victim_under_13"] = pd.Series(dtype="boolean")
        frame["pending_charges"] = pd.Series(dtype="boolean")
    else:
        frame["victim_under_13"] = pd.array(
            [
                _current_fact_bool(current_fact_rows, "victim_under_13", int(charge_id))
                for charge_id in frame["charge_id"]
            ],
            dtype="boolean",
        )
        pending_value = _current_fact_bool(
            current_fact_rows, "pending_charges_elsewhere", None
        )
        frame["pending_charges"] = pd.array(
            [pending_value] * len(frame),
            dtype="boolean",
        )

    # Clumping data is retained as JSON so one-to-many memberships do not
    # multiply the one-row-per-charge output.
    clump_rows: list[dict] = []
    if _table_exists(conn, "clump_members") and _table_exists(conn, "clump_groups"):
        member_cols = set(_columns(conn, "clump_members"))
        group_cols = set(_columns(conn, "clump_groups"))
        if {"charge_id", "clump_group_id"}.issubset(member_cols):
            select_group = ", ".join(
                f"cg.{col} AS group_{col}" for col in group_cols if col != "id"
            )
            sql = (
                "SELECT cm.charge_id, cm.clump_group_id"
                + (", " + select_group if select_group else "")
                + " FROM clump_members cm JOIN clump_groups cg ON cg.id = cm.clump_group_id"
            )
            clump_rows = _rows(conn, sql)
    clumps_by_charge: dict[int, list[dict]] = {}
    for item in clump_rows:
        charge = int(item["charge_id"])
        clumps_by_charge.setdefault(charge, []).append(
            {k: v for k, v in item.items() if k != "charge_id"}
        )
    frame = _add_json_column(frame, "clump_memberships_json", clumps_by_charge)
    frame["all_clump_rows_json"] = _json(clump_rows)

    # Useful metadata; these are not legal conclusions.
    frame["gathered_client_id"] = int(client_id)
    frame["gathered_as_of_date"] = as_of_date
    frame["gathered_ruleset_version_requested"] = ruleset_version

    # Consistent, readable column order: core first, then gathered inputs.
    leading = [col for col in CORE_COLUMNS if col in frame.columns]
    rest = [col for col in frame.columns if col not in leading]
    return frame[leading + rest]


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Gather one client's database inputs into one DataFrame.")
    parser.add_argument("database", help="Path to SQLite database")
    parser.add_argument("client_id", type=int, help="clients.id")
    parser.add_argument("--as-of-date", default=None, help="ISO date, e.g. 2026-10-21")
    parser.add_argument("--ruleset-version", default=None, help="Optional rulesets.version")
    parser.add_argument("--csv", default=None, help="Optional output CSV path")
    args = parser.parse_args()

    with sqlite3.connect(args.database) as connection:
        data = gather_client_data(
            connection,
            client_id=args.client_id,
            as_of_date=args.as_of_date,
            ruleset_version=args.ruleset_version,
        )

    print(f"Rows: {len(data)} (one row per charge)")
    print(f"Columns: {len(data.columns)}")
    if args.csv:
        data.to_csv(args.csv, index=False)
        print(f"Wrote: {args.csv}")
    else:
        print(data.to_string(index=False))
