"""Build a CHS-style eligibility workbook for the Submission upload flow.

Column layout matches the conviction_history / ExcelWriter CHS tables and the
fields the Submission upload parser expects (client header + conviction and
non-conviction case rows). This does not modify the Upload Spreadsheet UI.
"""

from __future__ import annotations

from datetime import date
from io import BytesIO
from typing import Any

from openpyxl import Workbook


def _yes_no(value: Any) -> str:
    if value is True or value == 1:
        return "Yes"
    if value is False or value == 0:
        return "No"
    return ""


# evaluation_results.outcome -> the words an attorney reads. Same vocabulary as
# the summary screen and EligibilityPanel, so the workbook and the UI cannot
# disagree about what was determined.
OUTCOME_TEXT = {
    "likely_eligible": "No statutory bar",
    "likely_ineligible": "Statutory bar",
    "needs_review": "Review required",
}

# A pending waiting period and a permanent bar are both 'likely_ineligible',
# and calling both of them a statutory bar is wrong in the one direction that
# matters: it reads as "this person can never apply" when the answer is "not
# yet". An earliest date is what separates them, because the engine only
# computes one where nothing bars the remedy outright.
NOT_YET_ELIGIBLE_TEXT = "Not yet eligible"


def outcome_label(outcome: str | None, earliest_date: str | None = None) -> str:
    """The reviewer-facing words for one determination.

    Mirrors OUTCOME_LABEL in frontend/src/pages/processing/EligibilityPanel.jsx.
    Changing one without the other makes the workbook and the screen disagree
    about the same evaluation.
    """
    if outcome == "likely_ineligible" and earliest_date:
        return NOT_YET_ELIGIBLE_TEXT
    return OUTCOME_TEXT.get(outcome or "", outcome or "")


def _determination_text(entry: dict[str, Any] | None) -> str:
    """The engine's determination for one charge, both remedies, with citations.

    Carries the citation into the workbook because the system advises and the
    attorney decides: a bare verdict in a filed artifact is not reviewable.
    Returns "Not evaluated" when no evaluation has been recorded, rather than
    inferring an answer from the disposition.
    """
    if not entry:
        return "Not evaluated"

    parts: list[str] = []
    for remedy, label in (("seal", "Seal"), ("expunge", "Expunge")):
        result = entry.get(remedy)
        if not result:
            continue
        text = outcome_label(result.get("outcome"), result.get("earliest_date"))
        if result.get("earliest_date"):
            text += f" (earliest {result['earliest_date']})"
        citations = result.get("citations") or []
        if citations:
            text += f" [{'; '.join(citations)}]"
        parts.append(f"{label}: {text}")
    return " | ".join(parts) or "Not evaluated"


def build_chs_workbook(payload: dict[str, Any]) -> bytes:
    """Return .xlsx bytes for one validated case / client payload."""
    client = payload.get("client") or {}
    case = payload.get("case") or {}
    charges = payload.get("charges") or []
    compiler = payload.get("signed_by") or "OJPC Processing"
    # charge_id -> {"seal": {...}, "expunge": {...}} from the recorded
    # evaluation. Absent means the case has not been evaluated.
    determinations = payload.get("determinations") or {}
    provenance = payload.get("evaluation") or {}

    convictions = [
        c for c in charges if (c.get("outcome") or "").lower() == "convicted"
    ]
    non_convictions = [
        c
        for c in charges
        if (c.get("outcome") or "").lower()
        in {"dismissed", "acquitted", "ignored", "other"}
    ]
    # Unknown outcomes stay in non-conviction table for staff review.
    unknowns = [
        c
        for c in charges
        if (c.get("outcome") or "unknown").lower() == "unknown"
    ]
    non_convictions = non_convictions + unknowns

    wb = Workbook()
    ws = wb.active
    ws.title = "CHS"

    # Header block (approximate CHS layout used by ExcelWriter / upload).
    ws["A1"] = "CONVICTION HISTORY SPREADSHEET"
    ws["A3"] = "Name"
    ws["C3"] = client.get("full_name") or ""
    ws["E3"] = "DOB"
    ws["F3"] = client.get("date_of_birth") or ""
    ws["G3"] = "Compiled by"
    ws["H3"] = compiler
    ws["J3"] = "Date"
    ws["K3"] = date.today().isoformat()
    ws["A4"] = "Aliases"
    ws["C4"] = client.get("aliases") or ""
    ws["A5"] = "Notes"
    ws["C5"] = client.get("notes") or ""

    # Which rules produced the determinations below, and the caveat that goes
    # with them. Ohio sealing law changes often, so a workbook that outlives
    # the ruleset it was built from has to say which one that was.
    ws["A6"] = "Assessment"
    if provenance:
        pending = (
            " Ruleset is not attorney-approved; outcomes are provisional."
            if provenance.get("legal_validation_pending")
            else ""
        )
        ws["C6"] = (
            f"Ruleset {provenance.get('ruleset_version') or '?'} · "
            f"engine {provenance.get('engine_version') or '?'} · "
            f"assessed as of {provenance.get('as_of_date') or '?'} · "
            f"evaluation #{provenance.get('evaluation_id') or '?'}."
            " Decision support only; the attorney makes the final"
            f" determination.{pending}"
        )
    else:
        ws["C6"] = (
            "No eligibility evaluation recorded for this case. "
            "Validate and sign the case to produce one."
        )

    # Convictions table
    ws["A7"] = "CONVICTIONS"
    conv_headers = [
        "Court",
        "Case number",
        "Charge",
        "Degree",
        "Restitution owed?",
        "Money owed?",
        "Conviction Date",
        "Sentence",
        "Final Discharge Date",
        "Judge",
        "Eligible",
        "Notes",
    ]
    for col, header in enumerate(conv_headers, start=2):
        ws.cell(row=8, column=col, value=header)

    row = 9
    for charge in convictions:
        values = [
            case.get("court") or "",
            case.get("case_number") or "",
            charge.get("raw_offense_text") or "",
            charge.get("degree") or "",
            _yes_no(charge.get("restitution_owed")),
            _yes_no(charge.get("money_owed")),
            charge.get("disposition_date") or "",
            charge.get("sentence") or "",
            charge.get("final_discharge_date") or "",
            case.get("judge") or "",
            _determination_text(determinations.get(charge.get("id"))),
            charge.get("notes") or "",
        ]
        for col, value in enumerate(values, start=2):
            ws.cell(row=row, column=col, value=value)
        row += 1

    # Non-convictions table
    gap = max(row + 1, 15)
    ws.cell(row=gap, column=1, value="NON-CONVICTIONS")
    non_headers = [
        "Court",
        "Case number",
        "Charge",
        "Degree",
        "Dismissed?\nIgnored?\nEtc.",
        "Date of decision",
        "Judge",
        "Eligible",
        "Notes",
    ]
    header_row = gap + 1
    for col, header in enumerate(non_headers, start=2):
        ws.cell(row=header_row, column=col, value=header)

    data_row = header_row + 1
    for charge in non_convictions:
        values = [
            case.get("court") or "",
            case.get("case_number") or "",
            charge.get("raw_offense_text") or "",
            charge.get("degree") or "",
            charge.get("outcome") or charge.get("disposition_raw") or "",
            charge.get("disposition_date") or "",
            case.get("judge") or "",
            _determination_text(determinations.get(charge.get("id"))),
            charge.get("notes") or "",
        ]
        for col, value in enumerate(values, start=2):
            ws.cell(row=data_row, column=col, value=value)
        data_row += 1

    # Civil / no-charge cases still export a header so staff have a workbook.
    if not convictions and not non_convictions:
        ws.cell(row=9, column=2, value=case.get("court") or "")
        ws.cell(row=9, column=3, value=case.get("case_number") or "")
        ws.cell(
            row=9,
            column=4,
            value=(
                "Civil / no charge rows"
                if case.get("case_category") == "civil"
                else "No charges recorded"
            ),
        )

    buffer = BytesIO()
    wb.save(buffer)
    return buffer.getvalue()
