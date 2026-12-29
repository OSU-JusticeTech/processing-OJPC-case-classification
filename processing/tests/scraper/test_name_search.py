"""Searching by name, and refusing to pretend that identifies anybody.

A sample search of the real site for one common name returned 709 rows
across two courts: 91 printed no date of birth at all, and 40 distinct
full-name spellings each covered more than one date of birth, one of them
49. Name and date of birth do not identify a person in this data. The
scraper's job is to return candidates and say so; the choice is a human's.
"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock

import pytest
from bs4 import BeautifulSoup

from scraper.hamilton_names import (
    NameCandidate,
    build_name_params,
    check_name_result_invariants,
    filed_year,
    group_candidates,
    parse_name_results,
    search_by_name,
)

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "clerk"
NAME_PAGE_HTML = (
    '<html><body><form id="cc_frm" method="get" '
    'action="/data/cns_results.php"></form></body></html>'
)


@pytest.fixture
def results_html() -> str:
    return (FIXTURES / "name_results.html").read_text()


def _session(results_html: str):
    session = MagicMock()
    session.get.side_effect = [
        MagicMock(status_code=200, url="u", text=NAME_PAGE_HTML,
                  content=NAME_PAGE_HTML.encode()),
        MagicMock(status_code=200, url="r", text=results_html,
                  content=results_html.encode()),
    ]
    return session


# --- reading the results -------------------------------------------------


def test_every_row_is_read(results_html):
    candidates, anomalies = parse_name_results(
        BeautifulSoup(results_html, "html.parser")
    )

    assert len(candidates) == 4
    assert anomalies == []


def test_case_numbers_come_from_the_links_not_the_printed_text(results_html):
    """What gets fetched must be what the reviewer was shown."""
    candidates, _ = parse_name_results(BeautifulSoup(results_html, "html.parser"))

    assert candidates[0].case_numbers == ("B 1700608",)
    # URL-encoded in the href, readable once unescaped.
    assert candidates[1].case_numbers == ("/17/CRA/1937",)


def test_a_missing_date_of_birth_is_carried_as_missing(results_html):
    candidates, _ = parse_name_results(BeautifulSoup(results_html, "html.parser"))

    dana = next(c for c in candidates if c.name.startswith("SYNTH, DANA"))
    assert dana.date_of_birth is None
    assert dana.undated


def test_rows_that_cannot_be_read_are_reported():
    html = """
    <html><body><table id="cns_results_table">
      <tr><td>SYNTH, ALEX</td><td>01/02/1980</td></tr>
      <tr><td>SYNTH, DANA</td><td>03/04/1975</td></tr>
    </table></body></html>
    """
    candidates, anomalies = parse_name_results(BeautifulSoup(html, "html.parser"))

    assert candidates == []
    assert any("2 rows but none could be read" in a for a in anomalies)


# --- saying how little this settles --------------------------------------


def test_undated_results_are_counted_out_loud(results_html):
    candidates, _ = parse_name_results(BeautifulSoup(results_html, "html.parser"))

    anomalies = check_name_result_invariants(candidates)

    assert any("print no date of birth" in a for a in anomalies)


def test_a_name_covering_two_dates_of_birth_is_flagged(results_html):
    """Two different people, one spelling. The whole problem, in miniature."""
    candidates, _ = parse_name_results(BeautifulSoup(results_html, "html.parser"))

    anomalies = check_name_result_invariants(candidates)

    assert any("more than one date of birth" in a for a in anomalies)
    assert any("A name is not a person here" in a for a in anomalies)


def test_an_unreadably_long_list_asks_for_a_narrower_search():
    candidates = [
        NameCandidate(name=f"SYNTH, PERSON {i}", date_of_birth="01/01/1980",
                      court="Common Pleas Criminal", case_numbers=(f"B {i}",))
        for i in range(200)
    ]

    assert any("too many to compare by eye" in a
               for a in check_name_result_invariants(candidates))


def test_a_clean_short_list_is_not_second_guessed():
    candidates = [
        NameCandidate(name="SYNTH, ALEX B", date_of_birth="01/02/1980",
                      court="Common Pleas Criminal", case_numbers=("B 1",)),
    ]

    assert check_name_result_invariants(candidates) == []


# --- grouping, for a human to read ---------------------------------------


def test_rows_are_grouped_by_what_the_clerk_prints(results_html):
    candidates, _ = parse_name_results(BeautifulSoup(results_html, "html.parser"))

    groups = group_candidates(candidates)

    # ALEX B appears under two dates of birth, so two listings, not one.
    assert len(groups) == 3
    alex_1980 = next(g for g in groups if g["date_of_birth"] == "01/02/1980")
    assert sorted(alex_1980["case_numbers"]) == ["/17/CRA/1937", "B 1700608"]
    assert alex_1980["row_count"] == 2


def test_a_group_of_several_rows_says_it_may_be_several_people(results_html):
    candidates, _ = parse_name_results(BeautifulSoup(results_html, "html.parser"))

    groups = group_candidates(candidates)
    alex_1980 = next(g for g in groups if g["date_of_birth"] == "01/02/1980")

    assert "more than one person" in alex_1980["caution"]


def test_an_undated_group_says_what_is_missing(results_html):
    candidates, _ = parse_name_results(BeautifulSoup(results_html, "html.parser"))

    groups = group_candidates(candidates)
    dana = next(g for g in groups if g["name"].startswith("SYNTH, DANA"))

    assert dana["undated"] is True
    assert "No date of birth is printed" in dana["caution"]


# --- the request ---------------------------------------------------------


def test_the_form_fields_match_the_clerks_own():
    params = build_name_params(
        last_name=" SMITH ", first_name="JOHN", date_of_birth="01/02/1980",
        courts=["court[CCR]"],
    )

    assert params["lname"] == "SMITH"
    assert params["fname"] == "JOHN"
    assert params["dob"] == "01/02/1980"
    assert params["court[CCR]"] == "on"


def test_a_search_without_a_last_name_is_refused():
    result = search_by_name(last_name="   ")

    assert result.status == "error"
    assert "last name" in result.message.lower()


def test_a_search_returns_candidates_and_its_own_doubts(results_html):
    result = search_by_name(
        last_name="SYNTH", first_name="ALEX", session=_session(results_html)
    )

    assert result.status == "found"
    assert len(result.candidates) == 4
    assert result.anomalies
    assert "Confirm which of these is your client" in result.message


def test_an_empty_results_table_is_not_found():
    html = '<html><body><table id="cns_results_table"></table></body></html>'
    result = search_by_name(last_name="NOBODY", session=_session(html))

    assert result.status == "not_found"


def test_a_page_without_the_results_table_is_an_error():
    html = "<html><body>something unexpected</body></html>"
    result = search_by_name(last_name="SYNTH", session=_session(html))

    assert result.status == "error"
    assert "results table" in result.message


def test_nothing_is_identified_automatically(results_html):
    """No best match, no ranking, no pre-selection anywhere in the result."""
    result = search_by_name(last_name="SYNTH", session=_session(results_html))
    groups = group_candidates(result.candidates)

    assert not any("match" in str(g.get("caution", "")).lower() for g in groups)
    assert all("score" not in g and "selected" not in g for g in groups)


def test_a_search_too_broad_to_answer_says_how_to_narrow_it():
    """Measured against the real site: a last name alone across all six
    courts does not return within 60 seconds, while the same name with a
    first name answers fine. "Request failed" would tell nobody that."""
    import requests

    session = MagicMock()
    session.get.side_effect = [
        MagicMock(status_code=200, url="u", text=NAME_PAGE_HTML,
                  content=NAME_PAGE_HTML.encode()),
        requests.Timeout("read timed out"),
    ]

    result = search_by_name(last_name="SMITH", session=session)

    assert result.status == "too_broad"
    assert "Add a first name" in result.message


# --- grouping, after looking at a real record -----------------------------
#
# A real search for one name returned:
#   SYNTH ALEX      born 01/02/1980   70 rows, 92 cases
#   SYNTH ALEX L    born 01/02/1980   13 rows, 16 cases
#   SYNTH ALEX LEE  born 01/02/1980    1 row,   1 case
#   SYNTH ALEX      date not printed   9 rows, 10 cases
# Almost certainly one person, spelled three ways, some cases undated.


def test_undated_rows_are_not_collapsed_together():
    """Collapsing them made one 200-case pile belonging to many people.

    Left apart, each is a case the reviewer can check against what the
    client tells them -- which is how this is done when a date of birth is
    unknown, and a date of birth is often unknown.
    """
    candidates = [
        NameCandidate(name="SMITH, JOHN", date_of_birth=None,
                      court="Common Pleas Criminal", case_numbers=(f"B {i}",))
        for i in range(5)
    ]

    groups = group_candidates(candidates)

    assert len(groups) == 5
    assert all(g["row_count"] == 1 for g in groups)
    assert all(g["undated"] for g in groups)


def test_an_undated_listing_can_still_be_chosen():
    """Requiring a date of birth would break the common case."""
    candidates = [
        NameCandidate(name="SYNTH, DANA", date_of_birth=None,
                      court="Municipal Criminal", case_numbers=("/19/CRA/0042",)),
    ]

    group = group_candidates(candidates)[0]

    assert group["case_numbers"] == ["/19/CRA/0042"]
    assert "check the case against what the client tells you" in (
        group["caution"].lower()
    )


def test_dated_rows_still_group_by_name_and_date(results_html):
    candidates, _ = parse_name_results(BeautifulSoup(results_html, "html.parser"))

    groups = group_candidates(candidates)
    dated = [g for g in groups if not g["undated"]]

    alex_1980 = next(g for g in dated if g["date_of_birth"] == "01/02/1980")
    assert sorted(alex_1980["case_numbers"]) == ["/17/CRA/1937", "B 1700608"]
    assert alex_1980["row_count"] == 2


def test_dated_listings_come_before_undated_ones(results_html):
    """Where a reviewer who knows a date of birth will look first."""
    candidates, _ = parse_name_results(BeautifulSoup(results_html, "html.parser"))

    groups = group_candidates(candidates)

    undated_first = next(
        (i for i, g in enumerate(groups) if g["undated"]), len(groups)
    )
    assert all(not g["undated"] for g in groups[:undated_first])
    assert all(g["undated"] for g in groups[undated_first:])


def test_every_listing_carries_a_stable_key(results_html):
    """The UI ticks listings; two must never share an identity."""
    candidates, _ = parse_name_results(BeautifulSoup(results_html, "html.parser"))

    keys = [g["key"] for g in group_candidates(candidates)]

    assert len(keys) == len(set(keys))


@pytest.mark.parametrize(
    ("number", "year"),
    [
        ("B 1700608", 2017), ("A 9707417", 1997), ("/17/CRA/1937", 2017),
        ("C/19/CRB/23456", 2019), ("17CV01234", 2017), ("DR1500123", 2015),
        ("M/18/TRD/12345", 2018),
        ("SOMETHING ELSE", None), ("", None),
    ],
)
def test_the_year_is_read_off_the_case_number(number, year):
    assert filed_year(number) == year


def test_each_case_says_where_and_when(results_html):
    candidates, _ = parse_name_results(BeautifulSoup(results_html, "html.parser"))
    alex = next(
        g for g in group_candidates(candidates) if g["date_of_birth"] == "01/02/1980"
    )

    assert alex["cases"] == [
        {"case_number": "B 1700608", "court": "Common Pleas Criminal",
         "filed_year": 2017},
        {"case_number": "/17/CRA/1937", "court": "Municipal Criminal",
         "filed_year": 2017},
    ]


def test_ticket_numbers_are_not_cases():
    """The real site links tickets with casenumber= too, double-encoded."""
    row = (
        "<tr><td>SYNTH ALEX</td><td>01/02/1980</td><td>Municipal</td>"
        "<td>/19/TRD/0042</td>"
        '<td><a href="s.php?casenumber=%2F19%2FTRD%2F0042">Summary</a></td>'
        "<td></td><td></td><td>19/1234567</td>"
        '<td><a href="t.php?casenumber=19%252F1234567">Ticket</a></td></tr>'
        "<tr><td>SYNTH DANA</td><td>03/04/1985</td><td>Municipal</td>"
        "<td></td><td></td><td></td><td></td><td>19/7654321</td>"
        '<td><a href="t.php?casenumber=19%252F7654321">Ticket</a></td></tr>'
    )
    html = f'<table id="cns_results_table">{row}</table>'
    candidates, _ = parse_name_results(BeautifulSoup(html, "html.parser"))

    assert [c.case_numbers for c in candidates] == [("/19/TRD/0042",), ()]


def test_padded_case_numbers_match_what_gets_stored():
    row = (
        "<tr><td>SYNTH ALEX</td><td></td><td>Civil</td><td></td><td></td><td></td>"
        '<td><a href="s.php?casenumber=A+++12345">Summary</a></td><td></td><td></td></tr>'
    )
    html = f'<table id="cns_results_table">{row}</table>'
    candidates, _ = parse_name_results(BeautifulSoup(html, "html.parser"))

    assert candidates[0].case_numbers == ("A 12345",)


def test_a_missing_date_of_birth_is_not_a_second_date():
    def row(born):
        return NameCandidate("SYNTH ALEX", born, "Criminal", ("B 1",))

    assert not any(
        "more than one date" in a
        for a in check_name_result_invariants([row("01/02/1980"), row(None)])
    )
