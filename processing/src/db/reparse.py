"""Re-run the current parser over stored snapshots and report what changed.

Every scrape keeps the page it came from, verbatim, in `snapshots`. Nothing
reads those bytes again, which wastes the one asset that makes Clerk drift
survivable: when the site changes under us, the evidence for every case we
have already collected is still sitting in the database, and the question
"what would today's parser make of it?" is answerable offline.

That question is worth asking in three situations:

  - after changing the parser, to see what the change did to real pages
    rather than to the handful in tests/scraper/fixtures;
  - on a schedule, to catch the case where a stored record no longer
    matches its own source page;
  - after drift is found, to decide what has to be re-scraped. A case the
    parser still reads correctly does not need another request.

This module only reports. Nothing here writes to cases or charges: a
reparse that silently rewrote records would be the same class of problem
as a scrape that silently returned less.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass, field
from typing import Any

from scraper.hamilton_clerk import detect_courts, parse_summary_page


@dataclass(frozen=True)
class SnapshotReparse:
    """What today's parser makes of one stored page, next to what is stored."""

    snapshot_id: int
    retrieved_at: str
    case_id: int | None
    stored_case_number: str | None
    parsed_case_number: str | None
    status: str
    anomalies: tuple[str, ...] = ()
    parsed_charges: int = 0
    stored_charges: int = 0
    parsed_category: str = "unknown"
    stored_category: str | None = None
    findings: tuple[str, ...] = ()

    @property
    def clean(self) -> bool:
        return not self.findings


@dataclass
class ReparseReport:
    """The whole sweep. `ok` is what a scheduled run should exit on."""

    results: list[SnapshotReparse] = field(default_factory=list)
    skipped_unparsable: int = 0

    @property
    def ok(self) -> bool:
        return all(r.clean for r in self.results)

    @property
    def flagged(self) -> list[SnapshotReparse]:
        return [r for r in self.results if not r.clean]


def _linked_case(
    connection: sqlite3.Connection, snapshot_id: int
) -> dict[str, Any] | None:
    """The case this snapshot belongs to.

    `cases.snapshot_id` names the newest page for a case, so it only finds
    current snapshots. Charges carry the snapshot they were read from, which
    is how an older page still finds its way home.
    """
    row = connection.execute(
        """
        SELECT id, case_number, court, status, case_category
        FROM cases
        WHERE snapshot_id = ?
        """,
        (snapshot_id,),
    ).fetchone()
    if row is not None:
        return dict(row)

    row = connection.execute(
        """
        SELECT c.id, c.case_number, c.court, c.status, c.case_category
        FROM cases c
        JOIN charges ch ON ch.case_id = c.id
        WHERE ch.snapshot_id = ?
        LIMIT 1
        """,
        (snapshot_id,),
    ).fetchone()
    return dict(row) if row is not None else None


def _compare(
    *,
    parsed_charges: int,
    stored_charges: int,
    parsed_category: str,
    stored_category: str | None,
    anomalies: tuple[str, ...],
) -> tuple[str, ...]:
    """Differences worth a person's attention, in plain words."""
    findings: list[str] = []

    for anomaly in anomalies:
        findings.append(f"Fails its checks today: {anomaly}")

    # No case-number comparison here. The reparse hands the stored case
    # number to the parser as the one being asked for, so the invariant
    # above has already made exactly this check and reported it once.

    # Only a loss is reported. A page that now yields more charges than are
    # stored is the ordinary result of a staff edit or a partial first
    # ingest, and flagging it would bury the one that matters.
    if stored_charges and parsed_charges < stored_charges:
        findings.append(
            f"Reads {parsed_charges} "
            f"{'charge' if parsed_charges == 1 else 'charges'} from this page, "
            f"but {stored_charges} are stored. The parser may no longer "
            "understand the charge rows."
        )

    if stored_category and parsed_category != stored_category:
        findings.append(
            f"Stored as {stored_category}, but the page now reads as "
            f"{parsed_category}."
        )

    return tuple(findings)


def reparse_snapshot(
    connection: sqlite3.Connection, snapshot_row: sqlite3.Row
) -> SnapshotReparse | None:
    """Reparse one snapshot. None when the page holds no case summary.

    A stored page with no summary table is not a problem: `not_found`,
    `blocked` and error pages are kept as evidence too.
    """
    snapshot_id = int(snapshot_row["id"])
    raw = snapshot_row["raw_content"]
    case = _linked_case(connection, snapshot_id)
    stored_case_number = case["case_number"] if case else None

    if not raw:
        return None

    # Reparsing has no request to compare against, so the case number we are
    # already holding stands in. That is what makes the mismatch check
    # meaningful here: it catches a page filed under the wrong case.
    case_number = stored_case_number or ""
    court_keys = detect_courts(case_number) if case_number else []
    result = parse_summary_page(
        raw,
        case_number=case_number,
        court_keys=court_keys,
        retrieved_at=snapshot_row["retrieved_at"],
    )
    if not result.parsed:
        return None

    parsed_case_number = next(
        (
            value
            for label, value in result.fields
            if label.strip().rstrip(":").lower() == "case number"
        ),
        None,
    )

    stored_charges = 0
    if case:
        stored_charges = int(
            connection.execute(
                "SELECT COUNT(*) FROM charges WHERE case_id = ?", (case["id"],)
            ).fetchone()[0]
        )

    anomalies = tuple(result.anomalies)
    findings = _compare(
        parsed_charges=len(result.convictions),
        stored_charges=stored_charges,
        parsed_category=result.case_category,
        stored_category=case["case_category"] if case else None,
        anomalies=anomalies,
    )

    return SnapshotReparse(
        snapshot_id=snapshot_id,
        retrieved_at=snapshot_row["retrieved_at"],
        case_id=case["id"] if case else None,
        stored_case_number=stored_case_number,
        parsed_case_number=parsed_case_number,
        status=result.status,
        anomalies=anomalies,
        parsed_charges=len(result.convictions),
        stored_charges=stored_charges,
        parsed_category=result.case_category,
        stored_category=case["case_category"] if case else None,
        findings=findings,
    )


def reparse_all(
    connection: sqlite3.Connection,
    *,
    include_history: bool = False,
    limit: int | None = None,
) -> ReparseReport:
    """Sweep stored snapshots.

    By default only the page each case is currently showing, which is the
    question that matters most: does the record on screen still match its
    own source? `include_history` sweeps superseded pages too, useful after
    a parser change, noisier because an older page legitimately holds fewer
    charges than the case has now.
    """
    if include_history:
        sql = """
            SELECT id, retrieved_at, raw_content
            FROM snapshots
            ORDER BY id
        """
        params: tuple[Any, ...] = ()
    else:
        sql = """
            SELECT s.id, s.retrieved_at, s.raw_content
            FROM snapshots s
            JOIN cases c ON c.snapshot_id = s.id
            ORDER BY s.id
        """
        params = ()

    if limit is not None:
        sql += " LIMIT ?"
        params = params + (limit,)

    report = ReparseReport()
    for row in connection.execute(sql, params):
        outcome = reparse_snapshot(connection, row)
        if outcome is None:
            report.skipped_unparsable += 1
            continue
        report.results.append(outcome)
    return report


def format_report(report: ReparseReport) -> str:
    """Plain-text report. Written to be read by a person, not parsed."""
    lines: list[str] = []
    checked = len(report.results)
    lines.append(
        f"Reparsed {checked} stored "
        f"{'page' if checked == 1 else 'pages'}"
        + (
            f" ({report.skipped_unparsable} held no case summary)"
            if report.skipped_unparsable
            else ""
        )
    )
    lines.append("")

    if not checked:
        lines.append("Nothing to check: no stored snapshot belongs to a case yet.")
        return "\n".join(lines)

    if report.ok:
        lines.append(
            "Every stored record still matches the page it came from."
        )
        return "\n".join(lines)

    flagged = report.flagged
    lines.append(
        f"{len(flagged)} of {checked} no longer match their own source page:"
    )
    lines.append("")
    for item in flagged:
        label = item.stored_case_number or f"snapshot {item.snapshot_id}"
        lines.append(f"  {label}  (snapshot {item.snapshot_id}, {item.retrieved_at})")
        for finding in item.findings:
            lines.append(f"    - {finding}")
        lines.append("")
    lines.append(
        "These are reports, not changes: nothing in the database was touched."
    )
    return "\n".join(lines)
