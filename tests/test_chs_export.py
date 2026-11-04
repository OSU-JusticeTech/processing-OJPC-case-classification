"""Tests for the words the conviction-history workbook puts in front of staff.

The determination text is the part of the export an attorney actually reads,
so a wrong label here is a wrong legal statement in a filed artifact.
"""

from __future__ import annotations

import sys
from pathlib import Path

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from chs_export import _determination_text, outcome_label  # noqa: E402


def test_a_pending_waiting_period_is_not_called_a_statutory_bar():
    """"Not yet eligible" and "barred" are different answers.

    Both are stored as likely_ineligible, and the engine computes an earliest
    date only where nothing bars the remedy outright. Calling a waiting period
    a statutory bar overstates it in the one direction that does damage: it
    reads as "this person can never apply".
    """
    assert outcome_label("likely_ineligible", "2027-06-01") == "Not yet eligible"


def test_a_real_bar_is_still_called_a_statutory_bar():
    """No earliest date means nothing to wait for."""
    assert outcome_label("likely_ineligible", None) == "Statutory bar"


def test_the_other_outcomes_are_unchanged():
    assert outcome_label("likely_eligible", None) == "No statutory bar"
    assert outcome_label("needs_review", None) == "Review required"
    # An earliest date on an eligible determination is the date the clock ran
    # out, not a reason to restate the outcome.
    assert outcome_label("likely_eligible", "2016-01-15") == "No statutory bar"


def test_an_unrecognised_outcome_is_passed_through_not_blanked():
    """A new enum value must not silently render as an empty cell."""
    assert outcome_label("something_new", None) == "something_new"
    assert outcome_label(None, None) == ""


def test_determination_text_carries_the_date_and_citation():
    entry = {
        "seal": {
            "outcome": "likely_ineligible",
            "earliest_date": "2027-06-01",
            "citations": ["R.C. 2953.32(B)(1)(a)"],
        },
        "expunge": {
            "outcome": "likely_eligible",
            "earliest_date": None,
            "citations": ["R.C. 2953.32"],
        },
    }
    text = _determination_text(entry)
    assert "Seal: Not yet eligible (earliest 2027-06-01)" in text
    assert "R.C. 2953.32(B)(1)(a)" in text
    assert "Expunge: No statutory bar" in text
    assert "Statutory bar" not in text.split("|")[0]


def test_no_evaluation_is_stated_rather_than_guessed():
    """An unevaluated charge must not be given an answer by omission."""
    assert _determination_text(None) == "Not evaluated"
    assert _determination_text({}) == "Not evaluated"
