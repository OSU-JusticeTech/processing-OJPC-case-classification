"""Scraper package: callable court-record collectors."""

from .hamilton_clerk import (
    ALL_COURTS,
    PARSER_NAME,
    SEARCH_URL,
    SOURCE_BASE_URL,
    SOURCE_NAME,
    CaseSearchResult,
    ParsedConviction,
    build_search_params,
    detect_courts,
    extract_convictions,
    normalize_case_number,
    parse_case_summary,
    result_to_dict,
    search_case_by_number,
)

__all__ = [
    "ALL_COURTS",
    "PARSER_NAME",
    "SEARCH_URL",
    "SOURCE_BASE_URL",
    "SOURCE_NAME",
    "CaseSearchResult",
    "ParsedConviction",
    "build_search_params",
    "detect_courts",
    "extract_convictions",
    "normalize_case_number",
    "parse_case_summary",
    "result_to_dict",
    "search_case_by_number",
]
