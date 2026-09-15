"""
POC: Hamilton County Clerk case-number search via requests.

Usage:
  python test_clerk.py
  python test_clerk.py "B 2602699-A"
"""

import re
import sys
import requests
from bs4 import BeautifulSoup
from urllib.parse import urljoin

SEARCH_URL = "https://www.courtclerk.org/records-search/case-number-search/"

# Form checkbox names on the case-number search page
ALL_COURTS = {
    "court[CCV]": "Common Pleas Civil",
    "court[CCR]": "Common Pleas Criminal",
    "court[MCV]": "Municipal Civil",
    "court[MCR]": "Municipal Criminal/Traffic",
    "court[CDR]": "Domestic Relations",
    "court[COA]": "Court of Appeals",
}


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

    # Municipal Criminal/Traffic: C/99/CRB/12362 or /99/TRD/12362
    if re.match(r"^(C)?/\d{2}/(CR[AB]|TR[CD])/\d+", compact, re.I):
        return ["court[MCR]"]

    # Municipal Civil: 98CV04000
    if re.match(r"^\d{2}CV\d+", compact, re.I):
        return ["court[MCV]"]

    # Domestic Relations: DR090001
    if compact.startswith("DR"):
        return ["court[CDR]"]

    # Court of Appeals: C 9700980  (not municipal C/...)
    if re.match(r"^C\d", compact, re.I):
        return ["court[COA]"]

    # Common Pleas Civil: A 9707417
    if re.match(r"^A\d", compact, re.I):
        return ["court[CCV]"]

    # Common Pleas Criminal / Felony: B 2602699 or B 2602699-A
    if re.match(r"^B\d", compact, re.I):
        return ["court[CCR]"]

    # Common Pleas Cert. of Judgment / Misc / Execution — try civil first,
    # but fall back to all courts if the site returns nothing useful.
    if re.match(r"^(CJ|EX|LR|M)\d", compact, re.I):
        return ["court[CCV]"]

    # Unknown format → search all courts
    return list(ALL_COURTS.keys())


def build_search_params(case_number: str) -> dict:
    courts = detect_courts(case_number)
    params = {
        "casenumber": normalize_case_number(case_number),
        "validate_case_number": "1",
    }
    for court in courts:
        params[court] = "on"
    return params, courts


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
            # Count rows are often: Count:N | CHARGE TEXT  (no separate label cell pair)
            texts = [c.get_text(" ", strip=True) for c in cells if c.get_text(" ", strip=True)]
            if len(texts) == 2:
                rows.append((texts[0].rstrip(":"), texts[1]))
            elif len(texts) == 1:
                rows.append(("Info", texts[0]))
    return rows


def main() -> None:
    if len(sys.argv) > 1:
        case_number = " ".join(sys.argv[1:])
    else:
        case_number = input("Enter case number: ").strip()

    if not case_number:
        print("No case number entered.")
        sys.exit(1)

    case_number = normalize_case_number(case_number)
    params, courts = build_search_params(case_number)

    session = requests.Session()
    session.headers.update({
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
    })

    print("Case number:", case_number)
    print(
        "Detected courts:",
        ", ".join(f"{c} ({ALL_COURTS.get(c, '?')})" for c in courts),
    )

    print("\n1. Loading case-number search page...")
    response = session.get(SEARCH_URL, timeout=30)
    print("Status:", response.status_code)

    if response.status_code != 200:
        print("Could not load the page.")
        sys.exit(1)

    soup = BeautifulSoup(response.text, "html.parser")
    form = soup.find("form", id="cc_frm")

    if not form:
        print("\nCould not find the case-number search form.")
        sys.exit(1)

    action = urljoin(SEARCH_URL, form.get("action"))
    method = (form.get("method") or "get").lower()

    print("\n2. Submitting case-number search...")
    request_headers = {"Referer": SEARCH_URL}

    if method == "post":
        result = session.post(action, data=params, headers=request_headers, timeout=30)
    else:
        result = session.get(action, params=params, headers=request_headers, timeout=30)

    print("Response status:", result.status_code)

    if "access_denied" in result.url:
        print("\nBLOCKED: redirected to access_denied.php")
        print("The site rejected direct access (cookies/Referer/CAPTCHA).")
        sys.exit(1)

    result_soup = BeautifulSoup(result.text, "html.parser")
    fields = parse_case_summary(result_soup)

    if not fields:
        text = result_soup.get_text(" ", strip=True)
        if "No results" in text or "not found" in text.lower():
            print("\nNo case found (wrong court type or invalid number?).")
        else:
            print("\nCould not find case_summary_table on the response page.")
        sys.exit(1)

    print("\n--- Case Summary ---")
    for label, value in fields:
        print(f"{label}: {value}")
    print("--- End ---")

    print("\nDone.")


if __name__ == "__main__":
    main()
