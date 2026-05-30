"""PDF text and image extraction using PyMuPDF."""

import os
import re
from typing import Any, Dict, Iterator, List, Tuple

import fitz


def extract_text_pages(path: str) -> Iterator[Tuple[int, str]]:
    """Yield (page_number, text) for each page in the PDF.

    Pages with no extractable text are skipped.
    Page numbers are 1-indexed.
    """
    doc = fitz.open(path)
    try:
        for i in range(len(doc)):
            page = doc[i]
            text = page.get_text().strip()
            if text:
                yield (i + 1, text)
    finally:
        doc.close()


def extract_text_and_images(
    path: str, image_dir: str
) -> Iterator[Tuple[int, str, List[str]]]:
    """Yield (page_number, text, [image_filenames]) for each page.

    Images found on each page are saved to *image_dir* as PNG files.
    Page numbers are 1-indexed.
    """
    doc = fitz.open(path)
    try:
        os.makedirs(image_dir, exist_ok=True)
        for i in range(len(doc)):
            page = doc[i]
            text = page.get_text().strip()

            images: List[str] = []
            imgs = doc.get_page_images(i)
            for idx, img_info in enumerate(imgs):
                xref = img_info[0]
                try:
                    pix = fitz.Pixmap(doc, xref)
                    if pix.n > 4:
                        pix = fitz.Pixmap(fitz.csRGB, pix)
                    filename = f"page{i+1}_img{idx+1}.png"
                    filepath = os.path.join(image_dir, filename)
                    pix.save(filepath)
                    images.append(filename)
                except Exception:
                    pass

            yield (i + 1, text if text else "", images)
    finally:
        doc.close()


def detect_chapters(path: str) -> List[Dict[str, Any]]:
    """Detect chapter boundaries by scanning for 'Chapter N' headings.

    Returns list of {chapter: int, page: int, title: str} sorted by page.
    """
    doc = fitz.open(path)
    try:
        chapters: List[Dict[str, Any]] = []
        for i in range(len(doc)):
            text = doc[i].get_text().strip()
            if not text:
                continue
            first_line = text.split("\n")[0].strip()
            m = re.match(r"^Chapter\s+(\d+)\s*$", first_line)
            if m:
                lines = text.split("\n")
                title = lines[1].strip() if len(lines) > 1 else ""
                chapters.append(
                    {"chapter": int(m.group(1)), "page": i + 1, "title": title}
                )
        return chapters
    finally:
        doc.close()


def detect_content_start(path: str) -> int:
    """Detect the first page with real content, skipping title/TOC pages."""
    doc = fitz.open(path)
    try:
        for i in range(len(doc)):
            page = doc[i]
            text = page.get_text().strip()
            if not text:
                continue
            lines = text.split("\n")
            line_count = len(lines)
            avg_line_len = len(text) / max(line_count, 1)
            if len(text) < 300:
                continue
            if line_count > 60 and avg_line_len < 50:
                continue
            return i + 1
        return 1
    finally:
        doc.close()


def get_page_count(path: str) -> int:
    """Return the number of pages in the PDF."""
    doc = fitz.open(path)
    try:
        return len(doc)
    finally:
        doc.close()
