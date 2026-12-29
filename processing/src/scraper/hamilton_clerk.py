"""Hamilton County Clerk case-number search — callable scraper component.

Returns structured results for callers (CLI, DB ingest, Streamlit). Does not
print or write to the database; persistence lives in db.ingest.
"""

from __future__ import annotations

import hashlib
import os
import re
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urljoin

import requests
from bs4 import BeautifulSoup
from requests.adapters import HTTPAdapter
from urllib3.exceptions import MaxRetryError, ResponseError
from urllib3.util.retry import Retry

PARSER_NAME = "hamilton_clerk"
SOURCE_NAME = "Hamilton County Clerk"
SOURCE_BASE_URL = "https://www.courtclerk.org"


def clerk_base_url() -> str:
    """Base URL for the Clerk site. Defaults to the real one.

    Read per call rather than at import so a test or a demo can set it
    without reimporting the module.

    Override with OJPC_CLERK_BASE_URL to point the scraper at a local server
    serving saved fixture pages. Two reasons that is worth having: the
    retrieval path can be exercised without depending on courtclerk.org
    being up and unchanged, and a demo or screen recording can show real
    retrieval without putting a real person's case caption and documents on
    screen. The Clerk's records are public, but a recording is not the same
    as a records search, and the fixtures are de-identified.
    """
    # A set-but-empty value is how a shell or compose file exports a variable
    # it has no value for. Taking it literally would build relative URLs and
    # fail somewhere far from the cause, so treat it as unset.
    configured = os.environ.get("OJPC_CLERK_BASE_URL", "").strip().rstrip("/")
    return configured or SOURCE_BASE_URL


def search_url() -> str:
    """Case-number search page."""
    return f"{clerk_base_url()}/records-search/case-number-search/"


# Form checkbox names on the case-number search page
ALL_COURTS = {
    "court[CCV]": "Common Pleas Civil",
    "court[CCR]": "Common Pleas Criminal",
    "court[MCV]": "Municipal Civil",
    "court[MCR]": "Municipal Criminal/Traffic",
    "court[CDR]": "Domestic Relations",
    "court[COA]": "Court of Appeals",
}

DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/139.0.0.0 Safari/537.36"
    ),
    "Accept": (
        "text/html,application/xhtml+xml,application/xml;q=0.9,"
        "image/avif,image/webp,*/*;q=0.8"
    ),
    "Accept-Language": "en-US,en;q=0.9",
}

# --- how we talk to the Clerk -------------------------------------------
#
# Two separate concerns, both about being a good guest on someone else's
# public records site: retry what is worth retrying, and do not arrive in
# bursts.

CLERK_MIN_INTERVAL_ENV = "OJPC_CLERK_MIN_INTERVAL"
CLERK_RETRIES_ENV = "OJPC_CLERK_RETRIES"

# One second between requests, counted across everybody using this server. A
# single lookup barely notices it, but a client with ninety cases becomes a
# steady walk instead of a burst.
DEFAULT_MIN_INTERVAL = 1.0

# Three attempts after the first. Past that a site is not having a blip.
DEFAULT_RETRIES = 3

# Transient only. 403 and 404 are answers, not failures: retrying a block
# makes it a worse block, and retrying a miss just asks the same question
# again. 429 is included because it is the site telling us the rate is the
# problem, and urllib3 honours its Retry-After.
RETRY_STATUSES = (429, 500, 502, 503, 504)

# The site telling us to go away or slow down, rather than answering.
REFUSED_STATUSES = frozenset({403, 429})

# Every request waits its turn behind the one in flight, so obeying an
# hour-long Retry-After in place would freeze the app for everybody. Past
# this, give the response back and let the caller stop asking.
MAX_RETRY_AFTER = 30.0

# Labels that look like conviction / count lines in the summary table
_COUNT_LABEL_RE = re.compile(r"^Count\s*:?\s*(\d+)\s*$", re.I)
# Explicit degree tokens only (F1, M1, …). Do NOT treat ORC codes like 2911-02A2 as degrees.
_DEGREE_RE = re.compile(
    r"(?<![A-Z0-9-])(F[1-5]|M[1-4]|MM)(?![A-Z0-9])",
    re.I,
)
# Clerk offense lines often end with: NAME    2911-01A1   ORCN
_STATUTE_CODE_RE = re.compile(
    r"\b(\d{2,4}-\d{2}[A-Z0-9]*)\b",
    re.I,
)
_DISPOSITION_DATE_RE = re.compile(
    r"^(\d{1,2}/\d{1,2}/\d{4})\s*-\s*(.+)$",
)
# What a real miss says, verbatim:
#   "Case number B 9999999 was not found in Common Pleas Criminal"
# Matching the sentence rather than sniffing for "not found" anywhere on the
# page keeps a docket that merely contains those words from being read as an
# empty result. The looser check stays as a backstop below, so a reworded
# page degrades to today's behaviour instead of becoming an "error".
_MISS_RE = re.compile(
    r"case\s+number\s+(?P<number>.+?)\s+was\s+not\s+found\s+in\s+(?P<court>[^.]+)",
    re.I,
)


# Statuses that mean a case summary was actually parsed off the page.
# "suspect" is one of them: the case exists and the fields are real, but at
# least one invariant below failed, so the parse must not be taken at face
# value. Callers that gate on "did we get a case" must test membership here
# rather than equality with "found", or a suspect result silently becomes a
# not-found one and the evidence is thrown away.
PARSED_STATUSES = frozenset({"found", "suspect"})

# Even the sparsest real docket carries a case number, a court and a case
# type. Fewer rows than this is a layout change, not a quiet case.
_MIN_SUMMARY_FIELDS = 3

# Words the Clerk uses for charge rows. Only used to sharpen the message when
# a charge-bearing docket parses to nothing: if the table plainly talks about
# counts and we extracted none, the row labels moved.
_COUNT_HINT_RE = re.compile(r"\bcounts?\b|\bcharges?\b|\boffenses?\b", re.I)

# Dockets where an absence of counts is itself the suspicious part.
_CHARGE_BEARING_CATEGORIES = frozenset({"criminal", "traffic"})


def _env_number(name: str, default: float) -> float:
    """Read a numeric override, falling back on anything unusable."""
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        value = float(raw)
    except ValueError:
        return default
    return value if value >= 0 else default


class _ClerkTurn:
    """One request to the Clerk at a time, with a gap after each.

    Shared by every session in the process, because the Clerk sees one
    server however many reviewers are behind it. A gap held per session let
    two people pulling large records arrive at twice the rate, and a fresh
    session per lookup had no gap at all.

    Per process, so it holds only while the API runs as a single worker.
    It does (deploy/processing.Dockerfile), and the shared SQLite connection
    already requires that.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._last_request_at: float | None = None

    @contextmanager
    def take(self, min_interval: float) -> Iterator[None]:
        with self._lock:
            if min_interval > 0 and self._last_request_at is not None:
                waited = time.monotonic() - self._last_request_at
                if waited < min_interval:
                    time.sleep(min_interval - waited)
            try:
                yield
            finally:
                # Measured from the end of the last request, so a slow
                # response already counts towards the gap.
                self._last_request_at = time.monotonic()

    def reset(self) -> None:
        """Forget the last request. For tests."""
        self._last_request_at = None


_CLERK_TURN = _ClerkTurn()


class _PacedRetry(Retry):
    """Retries that keep the same gap as ordinary requests.

    urllib3 sends its first retry immediately, which would answer "slow
    down" with a second request in the same instant.
    """

    min_interval = 0.0

    def new(self, **kw: Any) -> _PacedRetry:
        retry = super().new(**kw)
        retry.min_interval = self.min_interval
        return retry

    def get_backoff_time(self) -> float:
        return max(super().get_backoff_time(), self.min_interval)

    def increment(self, method=None, url=None, response=None, *args, **kwargs):
        if response is not None:
            wait = self.get_retry_after(response)
            if wait is not None and wait > MAX_RETRY_AFTER:
                # urllib3 hands the response back, since raise_on_status is
                # off, and the caller reads its status like any other.
                raise MaxRetryError(None, url, ResponseError("asked to wait"))
        return super().increment(method, url, response, *args, **kwargs)


class ClerkSession(requests.Session):
    """A requests Session that retries transient failures and paces itself.

    Retries cover the failures that are nobody's decision: a dropped
    connection, a 502 from a reverse proxy, a 429. Without them a single
    blip surfaces to the reviewer as "Search failed", for a case that would
    have loaded a second later.

    Pacing is the other half. The scraper makes two requests per case, and
    one client can have many cases, so an unpaced loop arrives at a county
    records site as a burst -- which is how a scraper earns the
    access_denied redirect this module already has a status for. The gap is
    shared by every session in the process: see _ClerkTurn.

    `refused` is set once the Clerk has blocked or throttled this session,
    so a run of lookups can stop rather than ask again.
    """

    def __init__(
        self,
        *,
        min_interval: float | None = None,
        retries: int | None = None,
    ) -> None:
        super().__init__()
        self.headers.update(DEFAULT_HEADERS)
        self._min_interval = (
            _env_number(CLERK_MIN_INTERVAL_ENV, DEFAULT_MIN_INTERVAL)
            if min_interval is None
            else min_interval
        )
        self.refused = False
        # Parsed once per session: the search form's action and method do not
        # change between cases, and re-fetching that page for every case
        # doubles our request count for nothing.
        self.form_cache: dict[str, tuple[str, str]] = {}

        total = (
            int(_env_number(CLERK_RETRIES_ENV, DEFAULT_RETRIES))
            if retries is None
            else retries
        )
        retry = _PacedRetry(
            total=total,
            connect=total,
            read=total,
            status=total,
            status_forcelist=RETRY_STATUSES,
            # The search is a POST, but it is a read: it asks the Clerk for a
            # case summary and changes nothing. Leaving POST out would mean
            # retrying none of the requests that matter.
            allowed_methods=frozenset({"GET", "POST"}),
            backoff_factor=0.5,
            backoff_max=8.0,
            respect_retry_after_header=True,
            # The callers here read status codes themselves and turn them
            # into a CaseSearchResult; raising would bypass all of that.
            raise_on_status=False,
        )
        retry.min_interval = self._min_interval
        adapter = HTTPAdapter(max_retries=retry)
        self.mount("https://", adapter)
        self.mount("http://", adapter)

    def request(self, method, url, *args, **kwargs):  # type: ignore[override]
        with _CLERK_TURN.take(self._min_interval):
            response = super().request(method, url, *args, **kwargs)
        if (
            response.status_code in REFUSED_STATUSES
            or "access_denied" in response.url
        ):
            self.refused = True
        return response


@contextmanager
def clerk_session(**kwargs: Any) -> Iterator[ClerkSession]:
    """One session for a run of lookups.

    Reuse is what makes the cookie jar mean anything, and it is how a
    multi-case lookup stops re-fetching the search page per case.
    """
    session = ClerkSession(**kwargs)
    try:
        yield session
    finally:
        session.close()


@dataclass(frozen=True)
class ParsedConviction:
    """One charge/count extracted from a case summary."""

    count_number: int | None
    raw_offense_text: str
    raw_statute_code: str | None = None
    degree: str | None = None  # only when an explicit F/M token appears; else None
    disposition_raw: str | None = None
    disposition_date: str | None = None


@dataclass
class CaseSearchResult:
    """Structured outcome of a case-number search."""

    case_number: str
    status: str  # found | suspect | not_found | blocked | error | form_missing
    court_keys: list[str] = field(default_factory=list)
    court_labels: list[str] = field(default_factory=list)
    fields: list[tuple[str, str]] = field(default_factory=list)
    convictions: list[ParsedConviction] = field(default_factory=list)
    case_status: str = "unknown"  # closed | pending | unknown (DB enum)
    case_category: str = "unknown"  # criminal | civil | traffic | unknown
    court_name: str = ""
    url: str = ""
    retrieved_at: str = ""
    content_sha256: str = ""
    raw_content: bytes = b""
    parser_version: str = "2"
    message: str = ""
    # Reasons the parse should not be trusted. Empty on a clean result.
    anomalies: list[str] = field(default_factory=list)

    @property
    def defendant_name(self) -> str | None:
        """Who this case is about, as the docket caption gives it."""
        for label, value in self.fields:
            if label.strip().lower() == "case caption":
                return defendant_from_caption(value)
        return None

    @property
    def found(self) -> bool:
        """A case summary was parsed and nothing about it looked wrong."""
        return self.status == "found"

    @property
    def parsed(self) -> bool:
        """A case summary was parsed, trustworthy or not.

        This is the one to gate storage on. A suspect result still carries
        real fields and a real snapshot, and discarding it would leave the
        reviewer with "no such case" for a case that plainly exists.
        """
        return self.status in PARSED_STATUSES

    @property
    def suspect(self) -> bool:
        return self.status == "suspect"


def normalize_case_number(case_number: str) -> str:
    """Trim and collapse internal whitespace."""
    return re.sub(r"\s+", " ", case_number.strip())


def detect_courts(case_number: str) -> list[str]:
    """
    Infer which court checkbox(es) to send from the case-number format.

    Formats come from the clerk's case_key.html help page.
    Returns a list of form field names like 'court[CCR]'.
    If unknown, returns all courts (same idea as Toggle All).
    """
    cn = normalize_case_number(case_number)
    compact = cn.replace(" ", "").upper()

    if re.match(r"^(C)?/\d{2}/(CR[AB]|TR[CD])/\d+", compact, re.I):
        return ["court[MCR]"]

    if re.match(r"^\d{2}CV\d+", compact, re.I):
        return ["court[MCV]"]

    if compact.startswith("DR"):
        return ["court[CDR]"]

    if re.match(r"^C\d", compact, re.I):
        return ["court[COA]"]

    if re.match(r"^A\d", compact, re.I):
        return ["court[CCV]"]

    if re.match(r"^B\d", compact, re.I):
        return ["court[CCR]"]

    if re.match(r"^(CJ|EX|LR|M)\d", compact, re.I):
        return ["court[CCV]"]

    return list(ALL_COURTS.keys())


def search_params_for(case_number: str, courts: list[str]) -> dict[str, str]:
    """Form fields for a search of exactly these courts."""
    params: dict[str, str] = {
        "casenumber": normalize_case_number(case_number),
        "validate_case_number": "1",
    }
    for court in courts:
        params[court] = "on"
    return params


def build_search_params(case_number: str) -> tuple[dict[str, str], list[str]]:
    courts = detect_courts(case_number)
    return search_params_for(case_number, courts), courts


# "STATE OF OHIO vs. SYNTHETIC DEFENDANT" -- the only place the docket
# summary names the person the case is about.
_CAPTION_SPLIT_RE = re.compile(r"\s+v(?:s)?\.?\s+", re.I)


def defendant_from_caption(caption: str | None) -> str | None:
    """The defendant's name out of a case caption, or None.

    Returns None rather than a guess. A wrong name on a person's record is
    worse than no name: it is the thing a reviewer would search for later,
    and it would quietly attach somebody else's case to them.
    """
    if not caption:
        return None
    parts = _CAPTION_SPLIT_RE.split(caption.strip(), maxsplit=1)
    if len(parts) != 2:
        # "IN RE: ...", or a caption shaped in some way we have not seen.
        return None
    name = parts[1].strip(" .,")
    return name or None


def looks_like_a_miss(page_text: str) -> bool:
    """True when the page is the Clerk saying it has no such case.

    Deliberately narrow. The old check accepted "not found" appearing
    anywhere on the page, which is a phrase that turns up in docket text,
    and reading an unrecognised page as "no such case" is the worst answer
    available: the reviewer is told a case does not exist when really the
    parser stopped understanding the site. A page we cannot classify is an
    error, which is loud, keeps its snapshot, and can be reparsed later.
    """
    return bool(_MISS_RE.search(page_text)) or "no results" in page_text.lower()


def parse_case_summary(soup: BeautifulSoup) -> list[tuple[str, str]]:
    """Extract label/value pairs from the real case summary table only."""
    table = soup.find("table", id="case_summary_table")
    if not table:
        return []

    rows: list[tuple[str, str]] = []
    for tr in table.find_all("tr"):
        cells = tr.find_all("td")
        if len(cells) == 2:
            label = cells[0].get_text(" ", strip=True).rstrip(":")
            value = cells[1].get_text(" ", strip=True)
            rows.append((label, value))
        elif len(cells) >= 1:
            texts = [c.get_text(" ", strip=True) for c in cells if c.get_text(" ", strip=True)]
            if len(texts) == 2:
                rows.append((texts[0].rstrip(":"), texts[1]))
            elif len(texts) == 1:
                rows.append(("Info", texts[0]))
    return rows


def _infer_degree(text: str) -> str | None:
    """Return an explicit degree token if present; never invent from statute codes."""
    match = _DEGREE_RE.search(text)
    if not match:
        return None
    return match.group(1).upper()


def extract_statute_code(raw_offense_text: str) -> str | None:
    """Pull an Ohio code token like 2911-01A1 from scraped offense text, if present."""
    match = _STATUTE_CODE_RE.search(raw_offense_text)
    return match.group(1).upper() if match else None


def parse_disposition(raw: str) -> tuple[str, str | None]:
    """Return (raw_text, iso_date_or_none) for a Clerk disposition line."""
    raw = raw.strip()
    match = _DISPOSITION_DATE_RE.match(raw)
    if not match:
        return raw, None
    month, day, year = match.group(1).split("/")
    iso = f"{int(year):04d}-{int(month):02d}-{int(day):02d}"
    return raw, iso


def extract_convictions(fields: list[tuple[str, str]]) -> list[ParsedConviction]:
    """Pull count/charge rows, attaching the following Disposition row when present."""
    convictions: list[ParsedConviction] = []
    i = 0
    while i < len(fields):
        label, value = fields[i]
        count_match = _COUNT_LABEL_RE.match(label)
        if count_match:
            disposition_raw = None
            disposition_date = None
            if i + 1 < len(fields) and fields[i + 1][0].lower().startswith("disposition"):
                disposition_raw, disposition_date = parse_disposition(fields[i + 1][1])
                i += 1
            convictions.append(
                ParsedConviction(
                    count_number=int(count_match.group(1)),
                    raw_offense_text=value,
                    raw_statute_code=extract_statute_code(value),
                    degree=_infer_degree(value),
                    disposition_raw=disposition_raw,
                    disposition_date=disposition_date,
                )
            )
            i += 1
            continue

        inline = re.match(r"^Count\s*:?\s*(\d+)\s*:?\s*(.+)$", value, re.I)
        if label.lower() in {"info", "charge", "offense"} and inline:
            convictions.append(
                ParsedConviction(
                    count_number=int(inline.group(1)),
                    raw_offense_text=inline.group(2).strip(),
                    raw_statute_code=extract_statute_code(inline.group(2)),
                    degree=_infer_degree(inline.group(2)),
                )
            )
        i += 1
    return convictions


def _field_map(fields: list[tuple[str, str]]) -> dict[str, str]:
    return {label.lower(): value for label, value in fields}


def infer_case_category(
    fields: list[tuple[str, str]],
    court_name: str = "",
    court_keys: list[str] | None = None,
) -> str:
    """Classify case as criminal / civil / traffic / unknown from court info."""
    mapping = _field_map(fields)
    court = (mapping.get("court") or court_name or "").lower()
    if "civil" in court:
        return "civil"
    if "traffic" in court:
        return "traffic"
    if "criminal" in court:
        return "criminal"
    keys = court_keys or []
    if "court[CCV]" in keys or "court[MCV]" in keys:
        return "civil"
    if "court[MCR]" in keys:
        return "traffic"
    if "court[CCR]" in keys:
        return "criminal"
    return "unknown"


def infer_case_status(fields: list[tuple[str, str]]) -> str:
    """Map clerk status text onto the cases.status CHECK values."""
    mapping = _field_map(fields)
    raw = (
        mapping.get("case status")
        or mapping.get("status")
        or mapping.get("case disposition")
        or ""
    ).lower()
    if any(token in raw for token in ("pending", "open", "active")):
        return "pending"
    if any(token in raw for token in ("closed", "disposed", "terminated", "complete")):
        return "closed"
    return "unknown"


def infer_court_name(fields: list[tuple[str, str]], court_keys: list[str]) -> str:
    mapping = _field_map(fields)
    for key in ("court", "court type", "jurisdiction"):
        if mapping.get(key):
            return mapping[key]
    labels = [ALL_COURTS[k] for k in court_keys if k in ALL_COURTS]
    if len(labels) == 1:
        return labels[0]
    if labels:
        return "; ".join(labels)
    return "Unknown"


def _compact_case_number(value: str) -> str:
    """Case numbers for comparison only: no spaces, no punctuation, upper."""
    return re.sub(r"[^A-Z0-9]", "", value.upper())


def check_invariants(
    *,
    requested_case_number: str,
    fields: list[tuple[str, str]],
    convictions: list[ParsedConviction],
    case_category: str,
) -> list[str]:
    """Return the reasons a parsed summary should not be trusted.

    These are not parse errors, and that is the whole point. When the Clerk
    changes its markup the parser does not raise; it quietly returns less.
    A criminal docket whose count rows were relabelled still parses, still
    reports status "found", and still says "criminal" -- it just comes back
    with no charges, which downstream reads exactly like a docket with
    nothing on it. Silence is the dangerous answer here, so each check below
    describes a result the parser produced happily that cannot be right.

    Returns human-readable strings, in the order they should be shown. They
    go in front of a reviewer, so they say what is wrong with this case, not
    which selector missed.
    """
    anomalies: list[str] = []

    if len(fields) < _MIN_SUMMARY_FIELDS:
        anomalies.append(
            f"The case summary held only {len(fields)} "
            f"{'row' if len(fields) == 1 else 'rows'}, too few to be a real "
            "docket. The Clerk's page layout has probably changed."
        )

    if case_category in _CHARGE_BEARING_CATEGORIES and not convictions:
        summary_text = " ".join(f"{label} {value}" for label, value in fields)
        if _COUNT_HINT_RE.search(summary_text):
            anomalies.append(
                "No charges could be read from this case, but the summary "
                "still mentions counts or charges. The Clerk has most likely "
                "relabelled the charge rows."
            )
        else:
            anomalies.append(
                f"This is a {case_category} case, but no charges could be "
                "read from it. Check the case on the Clerk's own site before "
                "relying on this record."
            )

    summary_number = _field_map(fields).get("case number", "")
    if summary_number and requested_case_number:
        if _compact_case_number(summary_number) != _compact_case_number(
            requested_case_number
        ):
            anomalies.append(
                f"The summary that came back is for {summary_number}, not "
                f"{requested_case_number}. This record may belong to a "
                "different case."
            )

    return anomalies


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _sha256(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def _build_result(
    *,
    case_number: str,
    status: str,
    court_keys: list[str],
    fields: list[tuple[str, str]] | None = None,
    url: str = "",
    raw_content: bytes = b"",
    message: str = "",
    retrieved_at: str | None = None,
) -> CaseSearchResult:
    fields = fields or []
    court_name = infer_court_name(fields, court_keys) if fields or court_keys else ""
    convictions = extract_convictions(fields)
    # Civil dockets must never carry charge/count rows into the conviction model.
    case_category = (
        infer_case_category(fields, court_name=court_name, court_keys=court_keys)
        if fields or court_keys
        else "unknown"
    )
    if case_category == "civil":
        convictions = []

    # Only a result the parser was happy with can be demoted. The other
    # statuses already say something went wrong and carry their own message.
    anomalies: list[str] = []
    if status == "found":
        anomalies = check_invariants(
            requested_case_number=case_number,
            fields=fields,
            convictions=convictions,
            case_category=case_category,
        )
        if anomalies:
            status = "suspect"
            message = "Case summary parsed, but it did not pass its checks."

    return CaseSearchResult(
        case_number=case_number,
        status=status,
        court_keys=court_keys,
        court_labels=[ALL_COURTS.get(k, k) for k in court_keys],
        fields=fields,
        convictions=convictions,
        case_status=infer_case_status(fields) if fields else "unknown",
        case_category=case_category,
        court_name=court_name,
        url=url,
        retrieved_at=retrieved_at or _utc_now_iso(),
        content_sha256=_sha256(raw_content) if raw_content else "",
        raw_content=raw_content,
        message=message,
        anomalies=anomalies,
    )


def parse_summary_page(
    raw_content: bytes | str,
    *,
    case_number: str,
    court_keys: list[str] | None = None,
    url: str = "",
    retrieved_at: str | None = None,
) -> CaseSearchResult:
    """Build a result from a summary page that is already in hand.

    The live search path and the snapshot reparse harness must agree about
    what a page means, or the harness checks a parser nobody runs. Both end
    up in _build_result, which is where category, conviction extraction and
    the invariants live; this is the door the harness comes in through.

    `court_keys` is only needed when the page itself does not name a court.
    Reparsing a stored snapshot can pass the courts inferred from the case
    number, exactly as the search did when the page was fetched.
    """
    soup = BeautifulSoup(raw_content, "html.parser")
    fields = parse_case_summary(soup)
    courts = court_keys if court_keys is not None else detect_courts(case_number)
    if not fields:
        return _build_result(
            case_number=case_number,
            status="error",
            court_keys=courts,
            url=url,
            raw_content=raw_content if isinstance(raw_content, bytes) else b"",
            message="Response did not contain case_summary_table.",
            retrieved_at=retrieved_at,
        )
    return _build_result(
        case_number=case_number,
        status="found",
        court_keys=courts,
        fields=fields,
        url=url,
        raw_content=raw_content if isinstance(raw_content, bytes) else b"",
        message="Case summary parsed.",
        retrieved_at=retrieved_at,
    )


def search_case_by_number(
    case_number: str,
    *,
    session: requests.Session | None = None,
    timeout: float = 30,
) -> CaseSearchResult:
    """Search the Hamilton County Clerk by case number.

    Callable entry point for the rest of the app. Performs HTTP I/O and HTML
    parsing only; does not touch the database.
    """
    case_number = normalize_case_number(case_number)
    if not case_number:
        return _build_result(
            case_number="",
            status="error",
            court_keys=[],
            message="No case number provided.",
        )

    # Each attempt below builds its own form data, because the widening
    # retry searches a different set of courts than this first guess.
    courts = detect_courts(case_number)
    owns_session = session is None
    session = session or ClerkSession()

    base_search_url = search_url()
    # Second and later cases on a shared session skip the search page: its
    # form has not changed and the cookies it set are already in the jar.
    # That halves the requests a multi-case lookup makes.
    cached_form = (
        session.form_cache.get(base_search_url)
        if isinstance(session, ClerkSession)
        else None
    )

    try:
        if cached_form is not None:
            action, method = cached_form
        else:
            response = session.get(base_search_url, timeout=timeout)
            if response.status_code != 200:
                return _build_result(
                    case_number=case_number,
                    status="error",
                    court_keys=courts,
                    url=response.url,
                    raw_content=response.content,
                    message=(
                        f"Could not load search page (HTTP {response.status_code})."
                    ),
                )

            soup = BeautifulSoup(response.text, "html.parser")
            form = soup.find("form", id="cc_frm")
            if not form:
                return _build_result(
                    case_number=case_number,
                    status="form_missing",
                    court_keys=courts,
                    url=response.url,
                    raw_content=response.content,
                    message="Could not find the case-number search form.",
                )

            action = urljoin(base_search_url, form.get("action") or "")
            method = (form.get("method") or "get").lower()
            if isinstance(session, ClerkSession):
                session.form_cache[base_search_url] = (action, method)

        request_headers = {"Referer": base_search_url}

        def attempt(court_keys: list[str]) -> CaseSearchResult:
            """One search, against exactly these courts."""
            form_data = search_params_for(case_number, court_keys)
            if method == "post":
                response = session.post(
                    action, data=form_data, headers=request_headers, timeout=timeout
                )
            else:
                response = session.get(
                    action, params=form_data, headers=request_headers, timeout=timeout
                )

            if "access_denied" in response.url:
                return _build_result(
                    case_number=case_number,
                    status="blocked",
                    court_keys=court_keys,
                    url=response.url,
                    raw_content=response.content,
                    message=(
                        "Site redirected to access_denied "
                        "(cookies/Referer/CAPTCHA)."
                    ),
                )

            soup = BeautifulSoup(response.text, "html.parser")
            fields = parse_case_summary(soup)
            if not fields:
                if looks_like_a_miss(soup.get_text(" ", strip=True)):
                    return _build_result(
                        case_number=case_number,
                        status="not_found",
                        court_keys=court_keys,
                        url=response.url,
                        raw_content=response.content,
                        message="No case found for this number/court selection.",
                    )
                return _build_result(
                    case_number=case_number,
                    status="error",
                    court_keys=court_keys,
                    url=response.url,
                    raw_content=response.content,
                    message="Response did not contain case_summary_table.",
                )

            return _build_result(
                case_number=case_number,
                status="found",
                court_keys=court_keys,
                fields=fields,
                url=response.url,
                raw_content=response.content,
                message="Case summary parsed.",
            )

        result = attempt(courts)

        # detect_courts reads the court off the case-number format, which is
        # a guess from the Clerk's own documentation rather than a rule the
        # data has to obey. When that guess is wrong the search asks the
        # wrong court and the site answers, correctly, that it has no such
        # case -- a false negative that looks authoritative to the reviewer
        # and sends them away from a case that exists. So ask the rest once
        # before accepting it, which is what Toggle All on the site does.
        if result.status == "not_found" and len(courts) < len(ALL_COURTS):
            widened = attempt(list(ALL_COURTS.keys()))
            if widened.status != "not_found":
                return widened

        return result
    except requests.RequestException as exc:
        return _build_result(
            case_number=case_number,
            status="error",
            court_keys=courts,
            message=f"Request failed: {exc}",
        )
    finally:
        if owns_session:
            session.close()


def result_to_dict(result: CaseSearchResult) -> dict[str, Any]:
    """JSON-friendly view of a search result (omits raw_content bytes)."""
    return {
        "case_number": result.case_number,
        "status": result.status,
        "court_keys": list(result.court_keys),
        "court_labels": list(result.court_labels),
        "fields": list(result.fields),
        "convictions": [
            {
                "count_number": c.count_number,
                "raw_offense_text": c.raw_offense_text,
                "raw_statute_code": c.raw_statute_code,
                "degree": c.degree,
                "disposition_raw": c.disposition_raw,
                "disposition_date": c.disposition_date,
            }
            for c in result.convictions
        ],
        "case_status": result.case_status,
        "case_category": result.case_category,
        "court_name": result.court_name,
        "url": result.url,
        "retrieved_at": result.retrieved_at,
        "content_sha256": result.content_sha256,
        "parser_version": result.parser_version,
        "message": result.message,
        "anomalies": list(result.anomalies),
    }
