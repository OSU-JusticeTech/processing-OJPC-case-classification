"""Turn a court PDF into text whose every word knows where it is on the page.

Everything runs on this machine. Court documents name real people, so no page
is ever sent to an outside service: pages with a usable text layer are read
directly, and scans go through RapidOCR, whose models ship inside its package.

Positions are fractions of the page (0-1, from the top left), so the browser
can draw a highlight over a page image of any size.
"""

from __future__ import annotations

import io
import logging
import threading
from bisect import bisect_right
from dataclasses import dataclass, field
from importlib.util import find_spec
from typing import Any

import pypdfium2 as pdfium

OCR_DPI = 200
VIEW_DPI = 130
# Below this a "text layer" is a stamp or a page number on top of a scan.
MIN_TEXT_CHARS = 80
# A sentencing entry is a few pages. This only bounds a stray bulk filing.
MAX_PAGES = 12

# PDFium is not thread-safe and FastAPI runs these on worker threads.
_PDFIUM_LOCK = threading.Lock()
_OCR_LOCK = threading.Lock()
_ocr_engine: Any = None


def ocr_available() -> bool:
    """Whether scans can be read here.

    onnxruntime ships no build for some Python versions (3.15 at the time of
    writing), and the rest of the app must still start without it.
    """
    return bool(find_spec("rapidocr") and find_spec("onnxruntime"))


class UnreadableDocument(ValueError):
    """The bytes are not a PDF this reader can open."""


@dataclass(frozen=True)
class Box:
    x0: float
    y0: float
    x1: float
    y1: float


@dataclass(frozen=True)
class Word:
    text: str
    box: Box


@dataclass
class Page:
    """One page's words in reading order, joined into searchable text."""

    number: int
    width: float
    height: float
    # 'text' (the PDF's own text), 'ocr' (a scan) or 'failed'.
    method: str
    rows: list[list[Word]]
    text: str = ""
    _starts: list[int] = field(default_factory=list)
    _words: list[tuple[int, Word]] = field(default_factory=list)

    def __post_init__(self) -> None:
        parts: list[str] = []
        at = 0
        for index, row in enumerate(self.rows):
            for word in row:
                self._starts.append(at)
                self._words.append((index, word))
                parts.append(word.text + " ")
                at += len(word.text) + 1
            if row:
                parts[-1] = parts[-1][:-1] + "\n"
        self.text = "".join(parts)

    def boxes(self, start: int, end: int) -> list[Box]:
        """One box per printed row covering text[start:end]."""
        by_row: dict[int, Box] = {}
        first = max(bisect_right(self._starts, start) - 1, 0)
        for at, (row, word) in zip(self._starts[first:], self._words[first:]):
            if at >= end:
                break
            if at + len(word.text) <= start:
                continue
            seen = by_row.get(row)
            box = word.box
            by_row[row] = (
                box
                if seen is None
                else Box(
                    min(seen.x0, box.x0),
                    min(seen.y0, box.y0),
                    max(seen.x1, box.x1),
                    max(seen.y1, box.y1),
                )
            )
        return list(by_row.values())


def group_rows(words: list[Word]) -> list[list[Word]]:
    """Words into printed rows, top to bottom, each left to right.

    OCR returns a form's label and its value as separate fragments, and
    their order is not reliable. Position is.
    """
    rows: list[list[Word]] = []
    for word in sorted(words, key=lambda w: (w.box.y0 + w.box.y1) / 2):
        middle = (word.box.y0 + word.box.y1) / 2
        if rows:
            last = rows[-1]
            top = sum(w.box.y0 for w in last) / len(last)
            bottom = sum(w.box.y1 for w in last) / len(last)
            if top + (bottom - top) * 0.2 <= middle <= bottom - (bottom - top) * 0.2:
                last.append(word)
                continue
        rows.append([word])
    return [sorted(row, key=lambda w: w.box.x0) for row in rows]


def _text_layer_words(page: Any) -> list[Word]:
    left, bottom, right, top = page.get_cropbox()
    width, height = right - left, top - bottom
    textpage = page.get_textpage()
    words: list[Word] = []
    current = ""
    box: list[float] | None = None

    def flush() -> None:
        nonlocal current, box
        if current and box:
            words.append(
                Word(
                    current,
                    Box(
                        (box[0] - left) / width,
                        (top - box[3]) / height,
                        (box[2] - left) / width,
                        (top - box[1]) / height,
                    ),
                )
            )
        current, box = "", None

    try:
        for index in range(textpage.count_chars()):
            char = textpage.get_text_range(index, 1)
            if not char or char.isspace():
                flush()
                continue
            # The loose box is the full line height, so a row of mixed
            # capitals and commas still lines up.
            x0, y0, x1, y1 = textpage.get_charbox(index, loose=True)
            current += char
            box = (
                [x0, y0, x1, y1]
                if box is None
                else [min(box[0], x0), min(box[1], y0), max(box[2], x1), max(box[3], y1)]
            )
        flush()
    finally:
        textpage.close()
    return words


def _engine() -> Any:
    global _ocr_engine
    if _ocr_engine is None:
        from rapidocr import RapidOCR

        # It logs its model paths on every start.
        logging.getLogger("RapidOCR").setLevel(logging.WARNING)
        _ocr_engine = RapidOCR(params={"Global.log_level": "warning"})
    return _ocr_engine


def _ocr_words(image: Any) -> list[Word]:
    with _OCR_LOCK:
        result = _engine()(image, return_word_box=True)
    width, height = image.size
    words: list[Word] = []
    for line_text, pieces in zip(result.txts or (), result.word_results or ()):
        for text, corners in _split_line(str(line_text), pieces):
            xs = [float(p[0]) for p in corners]
            ys = [float(p[1]) for p in corners]
            words.append(
                Word(
                    text,
                    Box(
                        max(min(xs) / width, 0.0),
                        max(min(ys) / height, 0.0),
                        min(max(xs) / width, 1.0),
                        min(max(ys) / height, 1.0),
                    ),
                )
            )
    return words


def _split_line(line_text: str, pieces: Any) -> list[tuple[str, list[Any]]]:
    """The line's own words, each with the corners of the pieces it spans.

    The engine's pieces can break inside a word ("COM", "MON") where its line
    text does not, so the line text decides the words and the pieces only say
    where they are.
    """
    corners_at = [
        corners
        for text, _score, corners in pieces
        for char in str(text)
        if not char.isspace()
    ]
    found: list[tuple[str, list[Any]]] = []
    at = 0
    for word in line_text.split():
        covered = corners_at[at : at + len(word)]
        at += len(word)
        if covered:
            found.append((word, [point for corners in covered for point in corners]))
    return found


def _open(content: bytes) -> Any:
    try:
        return pdfium.PdfDocument(content)
    except pdfium.PdfiumError as exc:
        raise UnreadableDocument("This document is not a readable PDF.") from exc


def read_pages(content: bytes, *, max_pages: int = MAX_PAGES) -> tuple[list[Page], int]:
    """The document's pages as located text, and how many pages it has."""
    pages: list[Page] = []
    with _PDFIUM_LOCK:
        document = _open(content)
        total = len(document)
    try:
        for index in range(min(total, max_pages)):
            image = None
            with _PDFIUM_LOCK:
                page = document[index]
                width, height = page.get_size()
                words = [] if page.get_rotation() else _text_layer_words(page)
                if sum(len(w.text) for w in words) < MIN_TEXT_CHARS:
                    image = page.render(scale=OCR_DPI / 72).to_pil().convert("RGB")
                page.close()
            method = "text"
            if image is not None:
                try:
                    words, method = _ocr_words(image), "ocr"
                except Exception:  # noqa: BLE001 - one bad page must not hide the rest
                    logging.getLogger(__name__).exception("OCR failed on a page")
                    words, method = [], "failed"
            pages.append(Page(index + 1, width, height, method, group_rows(words)))
    finally:
        with _PDFIUM_LOCK:
            document.close()
    return pages, total


def render_page(content: bytes, number: int, *, dpi: int = VIEW_DPI) -> bytes:
    """One page as a PNG. IndexError when there is no such page."""
    with _PDFIUM_LOCK:
        document = _open(content)
        try:
            if not 1 <= number <= len(document):
                raise IndexError(number)
            image = document[number - 1].render(scale=dpi / 72).to_pil()
        finally:
            document.close()
    out = io.BytesIO()
    image.save(out, format="PNG")
    return out.getvalue()
