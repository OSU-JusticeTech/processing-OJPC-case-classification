"""Search the Hamilton County Clerk by name.

What this does NOT do is decide who somebody is. It cannot: a sample
search for one common name returned 709 rows across two courts, 91 of them
printing no date of birth at all, and 40 distinct full-name strings each
covering more than one date of birth -- up to 49 people behind a single
spelling. Name and date of birth together do not identify a person in this
data, and a tool that pretended otherwise would attach a stranger's
convictions to a client's record, which is the worst thing this project
could do quietly.

So this module returns candidates and says how confident it is not. The
paralegal, who has the client in front of them, chooses. Everything here
is built to make that choice well-informed and hard to make carelessly.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from urllib.parse import urljoin

import requests
from bs4 import BeautifulSoup

from .hamilton_clerk import (
    ALL_COURTS,
    ClerkSession,
    clerk_base_url,
    looks_like_a_miss,
    normalize_case_number,
)

RESULTS_TABLE_ID = "cns_results_table"
# Columns, in the order the Clerk prints them:
#   Name | D.O.B. | Court | Municipal Case # | Case Summary
#        | Common Pleas Case # | Case Summary | Ticket # | Ticket Search
_EXPECTED_CELLS = 9
_NAME, _DOB, _COURT, _MUNI, _, _COMMON = 0, 1, 2, 3, 4, 5
# The ticket columns link to a different search. A ticket number is not a case
# number: looking one up finds nothing.
_CASE_CELLS = slice(3, 7)

# Past this, a reviewer cannot meaningfully read the list and should narrow
# the search instead. Not a scraping limit -- a human one.
UNREADABLE_RESULT_COUNT = 150

_CASE_LINK_RE = re.compile(r"casenumber=([^&\"']+)", re.I)


def name_search_url() -> str:
    """The Clerk's own search-by-name page."""
    return f"{clerk_base_url()}/records-search/name/"


def name_results_url() -> str:
    return f"{clerk_base_url()}/data/cns_results.php"


@dataclass(frozen=True)
class NameCandidate:
    """One row of the Clerk's name results: a case, and who it is filed under."""

    name: str
    date_of_birth: str | None
    court: str
    case_numbers: tuple[str, ...] = ()

    @property
    def identity_key(self) -> tuple[str, str]:
        """What the Clerk offers to tell two people apart. Not an identity."""
        return (self.name.strip().upper(), (self.date_of_birth or "").strip())

    @property
    def undated(self) -> bool:
        """No date of birth printed, so even the weak signal is missing."""
        return not (self.date_of_birth or "").strip()


@dataclass(frozen=True)
class NameSearchResult:
    status: str
    query: dict[str, str]
    candidates: tuple[NameCandidate, ...] = ()
    anomalies: tuple[str, ...] = ()
    message: str = ""
    url: str = ""
    retrieved_at: str = ""
    raw_content: bytes | None = None

    @property
    def found(self) -> bool:
        return self.status == "found"


def build_name_params(
    *,
    last_name: str,
    first_name: str = "",
    date_of_birth: str = "",
    courts: list[str] | None = None,
    filed_from: str = "",
    filed_to: str = "",
) -> dict[str, str]:
    """Form fields for the Clerk's name search."""
    params: dict[str, str] = {
        "lname": last_name.strip(),
        "fname": first_name.strip(),
        "dob": date_of_birth.strip(),
        "cname": "",
        "datelimit_beg": filed_from.strip(),
        "datelimit": filed_to.strip(),
    }
    for court in courts or list(ALL_COURTS):
        params[court] = "on"
    return params


def _case_numbers_from_row(cells: list) -> tuple[str, ...]:
    """Case numbers this row points at, from its own links.

    Read off the hrefs rather than the printed text because the link is
    what the case-number search will be given, and a mismatch between what
    a reviewer reads and what gets fetched is exactly the kind of quiet
    wrongness this project keeps finding.
    """
    numbers: list[str] = []
    for anchor in (a for c in cells[_CASE_CELLS] for a in c.find_all("a", href=True)):
        match = _CASE_LINK_RE.search(anchor["href"])
        if match:
            # Normalised here because the search and the stored case are, and
            # "A   12345" must still be recognised as the case it becomes.
            number = normalize_case_number(
                requests.utils.unquote(match.group(1)).replace("+", " ")
            )
            if number and number not in numbers:
                numbers.append(number)
    if numbers:
        return tuple(numbers)

    # No links: fall back to the printed columns, which is better than
    # dropping the row and pretending the person has no cases.
    printed = [
        cells[_MUNI].get_text(" ", strip=True) if len(cells) > _MUNI else "",
        cells[_COMMON].get_text(" ", strip=True) if len(cells) > _COMMON else "",
    ]
    return tuple(normalize_case_number(p) for p in printed if p)


def parse_name_results(soup: BeautifulSoup) -> tuple[list[NameCandidate], list[str]]:
    """Candidates from a results page, and anything wrong with the reading."""
    table = soup.find("table", id=RESULTS_TABLE_ID)
    if table is None:
        return [], []

    candidates: list[NameCandidate] = []
    rows_seen = 0
    for row in table.find_all("tr"):
        cells = row.find_all("td")
        if not cells:
            continue
        rows_seen += 1
        if len(cells) < _EXPECTED_CELLS:
            continue
        name = cells[_NAME].get_text(" ", strip=True)
        if not name:
            continue
        dob = cells[_DOB].get_text(" ", strip=True)
        candidates.append(
            NameCandidate(
                name=name,
                date_of_birth=dob or None,
                court=cells[_COURT].get_text(" ", strip=True),
                case_numbers=_case_numbers_from_row(cells),
            )
        )

    anomalies: list[str] = []
    if rows_seen and not candidates:
        anomalies.append(
            f"The results table held {rows_seen} "
            f"{'row' if rows_seen == 1 else 'rows'} but none could be read. "
            "The Clerk has most likely changed its columns."
        )
    return candidates, anomalies


def check_name_result_invariants(
    candidates: list[NameCandidate],
) -> list[str]:
    """What the reviewer has to know before trusting this list.

    None of these stop the search. They stop it from looking more certain
    than it is.
    """
    anomalies: list[str] = []
    if not candidates:
        return anomalies

    undated = sum(1 for c in candidates if c.undated)
    if undated:
        anomalies.append(
            f"{undated} of {len(candidates)} results print no date of birth, "
            "so they cannot be told apart by date."
        )

    by_name: dict[str, set[str]] = {}
    for candidate in candidates:
        if not candidate.undated:
            by_name.setdefault(candidate.name.strip().upper(), set()).add(
                (candidate.date_of_birth or "").strip()
            )
    shared = {n: d for n, d in by_name.items() if len(d) > 1}
    if shared:
        worst = max(len(d) for d in shared.values())
        anomalies.append(
            f"{len(shared)} of these names cover more than one date of birth "
            f"(one covers {worst}). A name is not a person here."
        )

    if len(candidates) > UNREADABLE_RESULT_COUNT:
        anomalies.append(
            f"{len(candidates)} results is too many to compare by eye. Add a "
            "date of birth or a filing-date range and search again."
        )

    return anomalies


def search_by_name(
    *,
    last_name: str,
    first_name: str = "",
    date_of_birth: str = "",
    courts: list[str] | None = None,
    filed_from: str = "",
    filed_to: str = "",
    session: requests.Session | None = None,
    timeout: float = 60,
) -> NameSearchResult:
    """Candidates matching a name. Never an identification."""
    query = {
        "last_name": last_name.strip(),
        "first_name": first_name.strip(),
        "date_of_birth": date_of_birth.strip(),
        "filed_from": filed_from.strip(),
        "filed_to": filed_to.strip(),
    }
    retrieved_at = datetime.now(timezone.utc).isoformat(timespec="seconds")

    if not query["last_name"]:
        return NameSearchResult(
            status="error",
            query=query,
            message="A last name is required.",
            retrieved_at=retrieved_at,
        )

    owns_session = session is None
    session = session or ClerkSession()
    base = name_search_url()

    try:
        page = session.get(base, timeout=timeout)
        if page.status_code != 200:
            return NameSearchResult(
                status="error",
                query=query,
                url=page.url,
                raw_content=page.content,
                message=f"Could not load the name search page (HTTP {page.status_code}).",
                retrieved_at=retrieved_at,
            )

        form = BeautifulSoup(page.text, "html.parser").find("form", id="cc_frm")
        if form is None:
            return NameSearchResult(
                status="form_missing",
                query=query,
                url=page.url,
                raw_content=page.content,
                message="Could not find the name search form.",
                retrieved_at=retrieved_at,
            )
        action = urljoin(base, form.get("action") or name_results_url())
        method = (form.get("method") or "get").lower()

        params = build_name_params(
            last_name=last_name,
            first_name=first_name,
            date_of_birth=date_of_birth,
            courts=courts,
            filed_from=filed_from,
            filed_to=filed_to,
        )
        headers = {"Referer": base}
        if method == "post":
            response = session.post(
                action, data=params, headers=headers, timeout=timeout
            )
        else:
            response = session.get(
                action, params=params, headers=headers, timeout=timeout
            )

        if "access_denied" in response.url:
            return NameSearchResult(
                status="blocked",
                query=query,
                url=response.url,
                raw_content=response.content,
                message="Site redirected to access_denied.",
                retrieved_at=retrieved_at,
            )

        soup = BeautifulSoup(response.text, "html.parser")
        candidates, anomalies = parse_name_results(soup)

        if not candidates and not anomalies:
            if looks_like_a_miss(soup.get_text(" ", strip=True)) or soup.find(
                "table", id=RESULTS_TABLE_ID
            ):
                return NameSearchResult(
                    status="not_found",
                    query=query,
                    url=response.url,
                    raw_content=response.content,
                    message="No cases found for that name.",
                    retrieved_at=retrieved_at,
                )
            return NameSearchResult(
                status="error",
                query=query,
                url=response.url,
                raw_content=response.content,
                message="Response did not contain the name results table.",
                retrieved_at=retrieved_at,
            )

        return NameSearchResult(
            status="found" if candidates else "error",
            query=query,
            candidates=tuple(candidates),
            anomalies=tuple(anomalies + check_name_result_invariants(candidates)),
            url=response.url,
            raw_content=response.content,
            message=(
                f"{len(candidates)} result"
                f"{'' if len(candidates) == 1 else 's'}. "
                "Confirm which of these is your client before pulling a case."
                if candidates
                else anomalies[0]
            ),
            retrieved_at=retrieved_at,
        )
    except requests.Timeout:
        # Measured, not guessed: a last name alone across all six courts
        # does not come back within 60 seconds even after retries, while
        # the same name with a first name answers fine. The reviewer can
        # act on that, so say it rather than "request failed".
        return NameSearchResult(
            status="too_broad",
            query=query,
            message=(
                "That search was too broad for the Clerk to answer. Add a "
                "first name, a date of birth, or a filing-date range and "
                "try again."
            ),
            retrieved_at=retrieved_at,
        )
    except requests.RequestException as exc:
        return NameSearchResult(
            status="error",
            query=query,
            message=f"Request failed: {exc}",
            retrieved_at=retrieved_at,
        )
    finally:
        if owns_session:
            session.close()


_CASE_YEAR_RE = re.compile(r"^(?:[CM]?/)?(?:[A-Z]{1,2}\s?)?(\d{2})(?=/|\d{5}|[A-Z]{2,3}\d)")


def filed_year(case_number: str) -> int | None:
    """The year a case number carries, or None when its format is unfamiliar.

    For recognising a case at a glance. The docket has the real filing date.
    """
    match = _CASE_YEAR_RE.match(case_number.strip().upper())
    if match is None:
        return None
    short = int(match.group(1))
    century = 2000 if short <= datetime.now().year % 100 else 1900
    return century + short


def group_candidates(
    candidates: list[NameCandidate] | tuple[NameCandidate, ...],
) -> list[dict]:
    """Group rows into listings a reviewer can read and choose between.

    Rows that print a date of birth group by name and date, because that
    pair at least plausibly describes one person.

    Rows that print no date of birth are NOT grouped. There is nothing to
    separate them by, so collapsing them would put every undated case under
    a name into one pile -- a real search for one name produced a single
    "listing" of 200 cases belonging to many people. Left apart, each is a
    case the reviewer can check against what their client tells them, which
    is how this is done when a date of birth is unknown. A date of birth is
    often unknown; the Clerk's own site works fine without one.

    Nothing here decides anything. A real search showed one person's
    records spread across "SYNTH ALEX", "SYNTH ALEX L" and "SYNTH ALEX
    LEE", dated and undated, which is why the caller selects several
    listings rather than picking one.
    """
    grouped: dict[tuple, dict] = {}
    for index, candidate in enumerate(candidates):
        # Undated rows get a unique key, so they stay separate listings.
        key = (
            candidate.identity_key
            if not candidate.undated
            else ("__undated__", index)
        )
        entry = grouped.setdefault(
            key,
            {
                "key": f"{candidate.name}|{candidate.date_of_birth or ''}|"
                       f"{'' if not candidate.undated else index}",
                "name": candidate.name,
                "date_of_birth": candidate.date_of_birth,
                "courts": [],
                "case_numbers": [],
                "cases": [],
                "row_count": 0,
                "undated": candidate.undated,
            },
        )
        entry["row_count"] += 1
        if candidate.court and candidate.court not in entry["courts"]:
            entry["courts"].append(candidate.court)
        for number in candidate.case_numbers:
            if number not in entry["case_numbers"]:
                entry["case_numbers"].append(number)
                entry["cases"].append(
                    {
                        "case_number": number,
                        "court": candidate.court,
                        "filed_year": filed_year(number),
                    }
                )

    out = []
    for entry in grouped.values():
        if entry["undated"]:
            entry["caution"] = (
                "No date of birth is printed for this one. Check the case "
                "against what the client tells you."
            )
        elif entry["row_count"] > 1:
            entry["caution"] = (
                "Same name and date of birth. This can still be more than "
                "one person -- check the cases against what the client "
                "tells you."
            )
        else:
            entry["caution"] = None
        out.append(entry)

    # Dated listings first and biggest first: that is where a reviewer who
    # knows a date of birth will find their client. Undated ones follow,
    # case by case.
    out.sort(
        key=lambda e: (
            e["undated"],
            e["name"],
            -(e["row_count"]),
            e["date_of_birth"] or "",
        )
    )
    return out
