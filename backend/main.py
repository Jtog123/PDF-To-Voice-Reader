"""FastAPI application for PDF-to-Audiobook conversion."""

import os
import tempfile
import uuid

from fastapi import FastAPI, File, Form, UploadFile, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .pdf_processor import (
    extract_text_and_images,
    get_page_count,
    detect_content_start,
    detect_chapters,
)
from .tts_engine import stream_tts

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UPLOAD_DIR = os.path.join(BASE_DIR, "uploads")
IMAGES_DIR = os.path.join(UPLOAD_DIR, "images")

app = FastAPI(
    title="TheReader - PDF to Audiobook",
    version="0.1.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

os.makedirs(IMAGES_DIR, exist_ok=True)
app.mount("/uploads/images", StaticFiles(directory=IMAGES_DIR), name="images")


class AnalyzeResult(BaseModel):
    total_pages: int
    suggested_start: int
    chapters: list


async def _write_upload(tmp_path: str, file: UploadFile) -> None:
    content = await file.read()
    with open(tmp_path, "wb") as f:
        f.write(content)


def _cleanup(tmpdir: str, tmp_path: str) -> None:
    if os.path.exists(tmp_path):
        os.unlink(tmp_path)
    try:
        os.rmdir(tmpdir)
    except OSError:
        pass


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.post("/api/analyze")
async def analyze_pdf(file: UploadFile = File(...)) -> AnalyzeResult:
    """Upload a PDF and get metadata (page count, suggested start page, chapters)."""
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(400, "Only PDF files are accepted")

    tmpdir = tempfile.mkdtemp(prefix="thereader_")
    tmp_path = os.path.join(tmpdir, f"{uuid.uuid4().hex}.pdf")
    try:
        await _write_upload(tmp_path, file)
        total = get_page_count(tmp_path)
        start = detect_content_start(tmp_path)
        chapters = detect_chapters(tmp_path)
        return AnalyzeResult(
            total_pages=total, suggested_start=start, chapters=chapters
        )
    finally:
        _cleanup(tmpdir, tmp_path)


@app.post("/api/convert")
async def convert_pdf(
    file: UploadFile = File(...),
    voice: str = Form("af_heart"),
    speed: float = Form(1.0),
    start_page: int = Form(1),
):
    """Accept a PDF and stream back audio chunks as SSE events."""
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(400, "Only PDF files are accepted")

    tmpdir = tempfile.mkdtemp(prefix="thereader_")
    tmp_path = os.path.join(tmpdir, f"{uuid.uuid4().hex}.pdf")
    try:
        await _write_upload(tmp_path, file)
        total_pages = get_page_count(tmp_path)
        pages = list(extract_text_and_images(tmp_path, IMAGES_DIR))
        if not pages:
            raise HTTPException(400, "No extractable text found in PDF")

        chapters = detect_chapters(tmp_path)
        start = max(1, min(start_page, total_pages))

        return StreamingResponse(
            stream_tts(
                iter(pages),
                total_pages,
                voice,
                speed,
                start_page=start,
                chapters=chapters,
            ),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "X-Accel-Buffering": "no",
            },
        )
    finally:
        _cleanup(tmpdir, tmp_path)
