"""Find what the validation form asks for in the Clerk's own forms.

Every rule here is tied to wording printed on a known Hamilton County form,
and a document that does not carry that wording yields nothing. A blank field
costs the reviewer a moment; a wrong one that looks sourced can be signed.

Three traps on the real forms shape this file:

* A sentencing entry lists dismissed counts in the same "found guilty of"
  list as the convictions, marked only by a trailing DISMISSAL.
* Acquitted counts are in that list too, marked JUDGMENT ENTRY OF ACQUITTAL.
* It also states the prison term the court *would* impose if community
  control were violated. That is a warning, not the sentence.

Handwriting is not read. OCR gets it wrong while reporting high confidence,
so forms filled in by hand (plea forms, judge's sheets) are left to a person.
"""

from __future__ import annotations

import re
from dataclasses import asdict
from datetime import date
from typing import Any, Iterable, Iterator
from urllib.parse import unquote_plus

from .reader import Page

# The forms read below, by the title the case history gives them. The
# documents list itself calls nearly everything "Entry". Kept this narrow on
# purpose: asking the Clerk for a document it has not released puts it in
# their redaction queue, so nothing is requested on the off chance.
_READABLE = (
    re.compile(r"JUDGMENT\s+ENTRY\s*:\s*SENTENCE", re.I),
    re.compile(r"TERMINATING\s+COMMUNITY\s+CONTROL", re.I),
    re.compile(r"INDICTMENT\s+REPORTED", re.I),
)
MAX_AUTOMATIC = 4

_DEGREE = r"(?:F[1-5]|M[1-4]|MM)"
_MONTHS = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split()

# "B 1600001", "B1600001", "CRB 1900001", "/16/CRB/123", with OCR's spaces.
_CASE_NUMBER = re.compile(
    r"(?:Case\s*No\.?|\bNO)\s*:?\s*[/\s]*((?:\d{2}\s*/\s*)?[A-Z]{1,3}[\s/]*\d{3,8})",
    re.I,
)

# count 1: THEFT 2913-02A1/ORCN,F5   (sentencing entry)
_JUDGMENT_COUNT = re.compile(
    r"\bcount\s*(?P<count>\d{1,2})\s*:\s*(?P<offense>[^:]{2,120}?)\s+"
    r"(?P<statute>\d{4}\s?-\s?\d{2,3}(?:\s?[A-Z0-9]){0,6}?)\s*/\s*ORCN\s*,\s*"
    rf"(?P<degree>{_DEGREE})\b(?P<rest>.*?)(?=\bcount\s*\d{{1,2}}\s*:|\Z)",
    re.I | re.S,
)
# CT1: Theft 2913.02(A)(1) [F5]      (indictment)
_INDICTED_COUNT = re.compile(
    r"\bCT\s*(?P<count>\d{1,2})\s*:\s*(?P<offense>[^:\[]{2,160}?)\s+"
    r"(?P<statute>\d{4}\.(?:\s?\d){2,3}(?:\s?\(\s?[A-Za-z0-9]{1,3}\s?\))*)\s*"
    rf"\[\s*(?P<degree>{_DEGREE})\s*\]",
    re.I,
)
_SENTENCE_COUNT = re.compile(
    r"\bcount\s*(?P<count>\d{1,2})\s*:\s*(?P<terms>.*?)(?=\bcount\s*\d{1,2}\s*:|\Z)",
    re.I | re.S,
)
# Where the operative sentence stops and advice to the defendant begins.
_ADVICE = re.compile(
    r"THE\s+COURT\s+(?:ALSO\s+|FURTHER\s+)?ADVISED|THE\s+DEFENDANT\s+WAS\s+(?:ALSO\s+)?ADVISED"
    r"|POST\W?RELEASE|IF\s+(?:HE|SHE|THE\s+DEFENDANT)\b|WOULD\s+IMPOSE|\bPage\s*\d|\bCMSG\w*",
    re.I,
)
_TERMINATED = re.compile(
    r"Community\s+Control\s+imposed\b.{0,80}?\bbe\s+terminated\s+and\s+"
    r"the\s+defendant.?s\s+case\s+closed",
    re.I | re.S,
)


class _Text:
    """The document as one string, able to say where any part of it is."""

    def __init__(self, pages: Iterable[Page]) -> None:
        self.pages: list[tuple[int, Page]] = []
        self.text = ""
        for page in pages:
            self.pages.append((len(self.text), page))
            self.text += page.text

    def page_end(self, at: int) -> int:
        """Where the page holding this position ends."""
        return next((o for o, _ in self.pages if o > at), len(self.text))

    def finding(
        self, field: str, value: Any, start: int, end: int, **extra: Any
    ) -> dict[str, Any] | None:
        for offset, page in reversed(self.pages):
            if start >= offset:
                break
        else:
            return None
        # A highlight belongs to one page; the rest of a span that runs over
        # is on the next one.
        stop = min(end - offset, len(page.text))
        boxes = page.boxes(start - offset, stop)
        if not boxes:
            return None
        return {
            "scope": "charge",
            "field": field,
            "count_number": None,
            "value": value,
            "only_if_blank": False,
            "quote": " ".join(self.text[start:end].split()),
            "page": page.number,
            "boxes": [asdict(box) for box in boxes],
            **extra,
        }


def docket_statute(printed: str) -> str:
    """2913.02(A)(1) as the docket writes it: 2913-02A1."""
    compact = re.sub(r"[\s()]", "", printed).upper()
    return compact.replace(".", "-", 1)


def _iso(year: int, month: int, day: int) -> str | None:
    try:
        return date(year, month, day).isoformat()
    except ValueError:
        return None


def us_date(text: str) -> str | None:
    match = re.fullmatch(r"\s*(\d{1,2})\s*/\s*(\d{1,2})\s*/\s*(\d{4})\s*", text or "")
    if not match:
        return None
    month, day, year = (int(g) for g in match.groups())
    return _iso(year, month, day)


def _case_digits(number: str) -> str:
    # The Clerk's forms carry it URL-encoded, and %2F would add a digit.
    return re.sub(r"\D", "", unquote_plus(number))


def names_other_case(text: str, case_number: str) -> bool:
    """True when the document prints case numbers and none is this case's."""
    wanted = _case_digits(case_number)
    printed = {_case_digits(m) for m in _CASE_NUMBER.findall(text)}
    printed.discard("")
    return bool(wanted and printed) and not any(
        p.startswith(wanted) or wanted.endswith(p) for p in printed
    )


def _judgment(doc: _Text) -> Iterator[dict[str, Any] | None]:
    """JUDGMENT ENTRY: SENTENCE (form CMSG331N)."""
    if not re.search(r"JUDGMENT\s+ENTRY\s*:\s*SENTENCE", doc.text, re.I):
        return
    guilty = re.search(r"guilty\s+of\s+the\s+offense\(?s?\)?\s+of\s*:", doc.text, re.I)
    further = re.search(r"\band\s+further\s*:", doc.text, re.I) or re.search(
        r"(?=\bcount\s*\d{1,2}\s*:\s*(?:CONFINEMENT|COMMUNITY\s+CONTROL)\s*:)",
        doc.text,
        re.I,
    )
    if guilty is None:
        return
    # Without the second heading the end of the list is unknown, and a
    # sentence could be read as part of a charge.
    list_end = further.start() if further else guilty.end()

    judge = re.search(r"\bJudge\s*:\s*([A-Z][A-Z .,'-]{3,40})\n", doc.text, re.I)
    if judge:
        yield doc.finding(
            "judge",
            judge[1].strip(),
            judge.start(1),
            judge.end(1),
            scope="case",
            only_if_blank=True,
        )
    entered = re.search(r"\bdate\s*:\s*(\d{1,2}/\d{1,2}/\d{4})", doc.text, re.I)
    sentenced_on = us_date(entered[1]) if entered else None

    convicted: set[int] = set()
    for match in _JUDGMENT_COUNT.finditer(doc.text, guilty.end(), list_end):
        count = int(match["count"])
        at = {"count_number": count}
        yield doc.finding(
            "raw_statute_code",
            docket_statute(match["statute"]),
            match.start("statute"),
            match.end("statute"),
            **at,
        )
        yield doc.finding(
            "degree", match["degree"].upper(), match.start("degree"), match.end("degree"), **at
        )
        # Any other wording after the degree is something this reader has
        # not seen, so the outcome is left for a person. So is a comma with
        # nothing after it: a conviction ends at the degree, which means the
        # words that followed were lost in the scan.
        cut_short = bool(re.match(r"\s*[,.;]", match["rest"]))
        rest = re.sub(r"[\s,.;]+", " ", match["rest"]).strip().upper()
        rest = re.sub(r" ?ON COMMUNITY CONTROL ON CONDITION.*", "", rest)
        rest = re.sub(r" ?(?:AND )?(?:THE )?(?:DEFENDANT|COURT) .*", "", rest)
        # The last count's text runs on into the next paragraph; highlight only
        # as far as the word that decides the outcome.
        decided = re.search(
            r"DISMISS(?:AL|ED)|ACQUITTAL(?:\s+BY\s+\w+)?", match["rest"], re.I
        )
        end = match.start("rest") + decided.end() if decided else match.end("degree")
        if rest in {"DISMISSAL", "DISMISSED"}:
            yield doc.finding("outcome", "dismissed", match.start(), end, **at)
        elif "INSANITY" not in rest and re.fullmatch(
            r"(?:JUDGMENT ENTRY OF )?ACQUITTAL(?: BY.*)?", rest
        ):
            yield doc.finding("outcome", "acquitted", match.start(), end, **at)
        elif not rest and not cut_short:
            convicted.add(count)
            yield doc.finding("outcome", "convicted", match.start(), match.end("degree"), **at)
            if sentenced_on and entered:
                # The docket often gives the day the entry was filed, a few
                # days later. That is not a disagreement worth raising.
                yield doc.finding(
                    "disposition_date",
                    sentenced_on,
                    entered.start(1),
                    entered.end(1),
                    only_if_blank=True,
                    **at,
                )

    if further is None:
        return
    for match in _SENTENCE_COUNT.finditer(doc.text, further.end()):
        count = int(match["count"])
        if count not in convicted:
            continue
        terms = match["terms"]
        advice = _ADVICE.search(terms)
        # A sentence that may carry on overleaf would be filled in with its
        # end missing, and would look complete.
        stop = match.start("terms") + (advice.start() if advice else len(terms))
        at_footer = advice and re.match(r"Page|CMSG", advice[0], re.I)
        page_end = doc.page_end(match.start("terms"))
        if page_end < len(doc.text) and (at_footer or stop >= page_end):
            continue
        if advice:
            terms = terms[: advice.start()]
        terms = terms.rstrip()
        value = re.sub(r":(?=\S)", ": ", " ".join(terms.split()))
        if value:
            start = match.start("terms")
            yield doc.finding(
                "sentence", value, start, start + len(terms), count_number=count
            )


def _indictment(doc: _Text) -> Iterator[dict[str, Any] | None]:
    if not re.search(r"INDICTMENT\s+FOR\s*:", doc.text, re.I):
        return
    for match in _INDICTED_COUNT.finditer(doc.text):
        at = {"count_number": int(match["count"])}
        yield doc.finding(
            "raw_statute_code",
            docket_statute(match["statute"]),
            match.start("statute"),
            match.end("statute"),
            **at,
        )
        yield doc.finding(
            "degree", match["degree"].upper(), match.start("degree"), match.end("degree"), **at
        )


def _stamped_date(text: str) -> tuple[str, int, int] | None:
    """The date under a rubber-stamped ENTERED, e.g. "AUG 1 2 2019".

    The stamp sits beside the heading, so heading text can fall between.
    """
    match = re.search(
        r"\bENTERED\b.{0,160}?\b(?P<date>(?P<month>" + "|".join(_MONTHS) + r")[A-Z]*\W{0,3}"
        r"(?P<day>\d(?:\s?\d)?)\W{1,3}(?P<year>(?:19|2\s?0)\s?\d\s?\d))\b",
        text,
        re.I | re.S,
    )
    if not match:
        return None
    iso = _iso(
        int(re.sub(r"\s", "", match["year"])),
        _MONTHS.index(match["month"].upper()) + 1,
        int(re.sub(r"\s", "", match["day"])),
    )
    return (iso, match.start("date"), match.end("date")) if iso else None


def _termination(doc: _Text, filed: str | None) -> Iterator[dict[str, Any] | None]:
    """ENTRY: TERMINATING COMMUNITY CONTROL (form PE1031_TP)."""
    if not _TERMINATED.search(doc.text):
        return
    count = re.search(r"convicted\s+of\s+Count\s*(\d{1,2})\s*:", doc.text, re.I)
    stamp = _stamped_date(doc.text)
    if count is None or stamp is None:
        return
    value, start, end = stamp
    # A stamp is the hardest typed thing on the page to read. The docket
    # lists the same day, so a stamp that disagrees was misread.
    if filed and filed != value:
        return
    yield doc.finding(
        "final_discharge_date", value, start, end, count_number=int(count[1])
    )


def extract_findings(pages: list[Page], meta: Any) -> list[dict[str, Any]]:
    """Every fact this reader is sure enough to suggest, with its place."""
    doc = _Text(pages)
    if meta is not None and names_other_case(doc.text, meta.case_number):
        return []
    filed = us_date(meta.date_filed) if meta is not None else None
    found = [*_judgment(doc), *_indictment(doc), *_termination(doc, filed)]
    return [f for f in found if f is not None]


def worth_reading(documents: list[Any], titles: dict[str, str]) -> list[str]:
    """The doc_ids to read without being asked, in the order they should win.

    The sentencing entry comes before the indictment because a charge is
    often reduced between the two, and the newest of each kind comes first.
    """
    chosen: list[str] = []
    for form in _READABLE:
        matching = [
            d for d in documents if d.available and form.search(titles.get(d.doc_id, ""))
        ]
        matching.sort(key=lambda d: us_date(d.date_filed) or "", reverse=True)
        chosen += [d.doc_id for d in matching if d.doc_id not in chosen]
    return chosen[:MAX_AUTOMATIC]


def history_findings(rows: list[Any]) -> list[dict[str, Any]]:
    """Sentence and end of probation from the typed case history.

    Municipal cases often have no sentencing entry, and their PDFs may be
    waiting for redaction, but the history states the same things. The
    source is the history row, so it is the row that gets shown.

    count_number stays None when the row does not say which count it means;
    the form then uses it only if the case has a single charge.
    """
    found: list[dict[str, Any]] = []
    ended = [
        r for r in rows
        if re.fullmatch(r"(?:PROBATION|COMMUNITY CONTROL) TERMINATED", r.title.strip(), re.I)
    ]

    def add(field: str, value: str, row: Any, quote: str, count: int | None) -> None:
        found.append(
            {
                "scope": "charge",
                "field": field,
                "count_number": count,
                "value": value,
                "only_if_blank": True,
                "quote": quote,
                "history": {"date": row.date, "text": row.title},
            }
        )

    # Newest first, so a sentence imposed after a violation is the one used.
    for row in sorted(rows, key=lambda r: us_date(r.date) or "", reverse=True):
        head, _, rest = row.title.partition("\n")
        match = re.match(r"SENTENCED\s+COUNT\s*(\d{1,2})?\s*:", head, re.I)
        terms = "; ".join(" ".join(line.split()) for line in rest.splitlines() if line.strip())
        if match and terms:
            add("sentence", terms, row, rest, int(match[1]) if match[1] else None)
    if len(ended) == 1 and (day := us_date(ended[0].date)):
        add("final_discharge_date", day, ended[0], ended[0].date, None)
    return found
