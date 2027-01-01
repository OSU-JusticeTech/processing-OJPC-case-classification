"""Reading made-up court forms: what is found, where, and what is refused."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))

import court_forms as forms

from documents.extract import extract_findings, history_findings, worth_reading
from documents.reader import (
    UnreadableDocument,
    ocr_available,
    read_pages,
    render_page,
)
from scraper.hamilton_docs import CourtDocumentMeta, HistoryRow, parse_case_history

needs_ocr = pytest.mark.skipif(not ocr_available(), reason="no OCR on this Python")
both_kinds = pytest.mark.parametrize(
    "make", [forms.typed, pytest.param(forms.scan, marks=needs_ocr)]
)


def meta(filed="08/12/2019", case=forms.CASE, doc_id="1", available=True):
    return CourtDocumentMeta(
        doc_id, filed, "Entry", "", "1", "x.pdf", case, "Y", None, available
    )


def found(content, about=None):
    pages, _ = read_pages(content)
    return extract_findings(pages, about or meta())


def values(findings):
    return {(f["count_number"], f["field"]): f["value"] for f in findings}


@both_kinds
def test_sentencing_entry(make):
    assert values(found(make(forms.SENTENCING))) == {
        (None, "judge"): "PAT Q EXAMPLE",
        (1, "raw_statute_code"): "2913-02A1",
        (1, "degree"): "F5",
        (1, "outcome"): "convicted",
        (1, "disposition_date"): "2019-08-08",
        # The 11 months is what a violation would bring, not the sentence.
        (1, "sentence"): "COMMUNITY CONTROL: 3 Yrs CLASS 'A' PROBATION. THE "
        "DEFENDANT IS TO PAY A FINE OF $ 250.00 AND PAY COURT COSTS THROUGH "
        "THE PROBATION DEPARTMENT.",
        (2, "raw_statute_code"): "2913-31A3",
        (2, "degree"): "F5",
        # Listed under "found guilty of", and dismissed.
        (2, "outcome"): "dismissed",
    }


@both_kinds
def test_highlight_covers_the_words_it_claims(make):
    sentence = next(
        f for f in found(make(forms.SENTENCING)) if f["field"] == "sentence"
    )
    rows = [i for i, row in enumerate(forms.SENTENCING) if row and "3 Yrs" in row[0][1]]
    assert sentence["page"] == 1
    assert len(sentence["boxes"]) == 3
    top = sentence["boxes"][0]
    expected = (0.7 + rows[0] * 0.29) / 10.96 if make is forms.scan else (
        (792 - (740 - rows[0] * 20) - 8) / 792
    )
    assert abs(top["y0"] - expected) < 0.01
    assert 0 < top["x0"] < top["x1"] < 1


@both_kinds
def test_indictment_with_a_wrapped_degree(make):
    assert values(found(make(forms.INDICTMENT))) == {
        (1, "raw_statute_code"): "2913-02A1",
        (1, "degree"): "F4",
        (2, "raw_statute_code"): "2913-31A3",
        (2, "degree"): "F5",
    }


@both_kinds
def test_termination_gives_the_discharge_date(make):
    assert values(found(make(forms.TERMINATION), meta(filed="03/14/2022"))) == {
        (1, "final_discharge_date"): "2022-03-14"
    }


@both_kinds
def test_an_acquitted_count_is_not_a_conviction(make):
    got = values(found(make(forms.TRIAL)))
    outcomes = {count: v for (count, field), v in got.items() if field == "outcome"}
    assert outcomes == {1: "acquitted", 2: "acquitted", 3: "convicted"}
    sentences = {count: v for (count, field), v in got.items() if field == "sentence"}
    assert sentences == {
        3: "CONFINEMENT: 4 Yrs DEPARTMENT OF CORRECTIONS THE DEFENDANT IS TO "
        "PAY THE COURT COSTS."
    }


def test_an_insanity_verdict_is_not_read_as_an_acquittal():
    rows = [
        row and [(x, t.replace("BY JURY", "BY REASON OF INSANITY")) for x, t in row]
        for row in forms.TRIAL
    ]
    assert rows != forms.TRIAL
    assert (1, "outcome") not in values(found(forms.typed(rows)))


def test_words_lost_after_a_count_leave_the_outcome_blank():
    rows = [
        row and [(x, t.replace(" JUDGMENT ENTRY OF ACQUITTAL BY JURY", "")) for x, t in row]
        for row in forms.TRIAL
    ]
    assert (1, "outcome") not in values(found(forms.typed(rows)))


def test_a_sentence_that_runs_onto_the_next_page_is_left_blank():
    first, _ = read_pages(forms.typed(forms.TRIAL))
    second, _ = read_pages(forms.typed([[(1.0, "TO BE SERVED CONSECUTIVELY")]]))
    got = values(extract_findings([*first, *second], meta()))
    assert got[(3, "outcome")] == "convicted"
    assert (3, "sentence") not in got


def test_a_stamp_the_docket_contradicts_is_not_used():
    assert found(forms.typed(forms.TERMINATION), meta(filed="03/15/2022")) == []


def test_another_cases_document_is_not_used():
    assert found(forms.typed(forms.SENTENCING), meta(case="B 9900002")) == []


def test_unfamiliar_wording_after_a_count_leaves_the_outcome_blank():
    rows = [
        [(x, t.replace("DISMISSAL", "MERGED WITH COUNT ONE")) for x, t in row or ()]
        for row in forms.SENTENCING
    ]
    assert (2, "outcome") not in values(found(forms.typed(rows)))


def test_an_unrecognised_document_yields_nothing():
    assert found(forms.typed([[(1, "MOTION TO CONTINUE count 1: THEFT F5" * 3)]])) == []


def test_not_a_pdf():
    with pytest.raises(UnreadableDocument):
        read_pages(b"<html>no</html>")
    assert render_page(forms.typed(forms.INDICTMENT), 1).startswith(b"\x89PNG")
    with pytest.raises(IndexError):
        render_page(forms.typed(forms.INDICTMENT), 2)


def test_only_known_forms_are_requested_newest_sentence_first():
    documents = [
        meta("01/02/2019", doc_id="indictment"),
        meta("08/12/2019", doc_id="old"),
        meta("02/01/2020", doc_id="new"),
        meta("03/01/2020", doc_id="hidden", available=False),
        meta("03/01/2020", doc_id="motion"),
    ]
    titles = {
        "indictment": "INDICTMENT REPORTED AND FILED.",
        "old": "JUDGMENT ENTRY: SENTENCE",
        "new": "JUDGMENT ENTRY: SENTENCE",
        "hidden": "JUDGMENT ENTRY: SENTENCE",
        "motion": "MOTION",
    }
    assert worth_reading(documents, titles) == ["new", "old", "indictment"]


HISTORY = """
<table id="case_history_table"><thead><tr><th>Date</th></tr></thead><tbody>
<tr><td>08/12/2019</td><td>SENTENCED COUNT : THEFT<br/>CONFINEMENT:  30 DAYS, SUSPENDED 30 DAYS
<br/>COMMUNITY CONTROL:  1 YRS /19/CRB/99001</td><td></td><td></td><td></td><td></td></tr>
<tr><td>08/13/2020</td><td>PROBATION TERMINATED  /19/CRB/99001</td><td></td><td></td>
<td><form><input name="doc_no" value="77"/></form></td><td></td></tr>
</tbody></table>"""


def test_case_history_rows_and_what_they_state():
    rows = parse_case_history(HISTORY, "/19/CRB/99001")
    assert rows[1] == HistoryRow("08/13/2020", "PROBATION TERMINATED", "77")

    assert values(history_findings(rows)) == {
        (None, "sentence"): "CONFINEMENT: 30 DAYS, SUSPENDED 30 DAYS; "
        "COMMUNITY CONTROL: 1 YRS",
        (None, "final_discharge_date"): "2020-08-13",
    }
