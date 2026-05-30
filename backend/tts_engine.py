"""Kokoro TTS integration for streaming audio generation."""

import base64
import io
import json
import wave
from typing import Any, Dict, Iterator, List, Optional, Tuple

import numpy as np
import torch
from kokoro import KPipeline

SAMPLE_RATE = 24000
SAMPLE_WIDTH = 2  # 16-bit
NUM_CHANNELS = 1  # mono


def _make_wav_bytes(audio: torch.Tensor, sample_rate: int = SAMPLE_RATE) -> bytes:
    """Encode a PyTorch Tensor as a complete WAV file in memory."""
    arr = audio.cpu().numpy() if isinstance(audio, torch.Tensor) else audio
    if arr.dtype == np.float32 or arr.dtype == np.float64:
        arr = np.clip(arr, -1.0, 1.0)
        arr = (arr * 32767).astype(np.int16)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(NUM_CHANNELS)
        wf.setsampwidth(SAMPLE_WIDTH)
        wf.setframerate(sample_rate)
        wf.writeframes(arr.tobytes())
    return buf.getvalue()


def _json_escape(s: str) -> str:
    """Minimal JSON string escaping (control chars and quotes)."""
    return (
        s.replace("\\", "\\\\")
        .replace('"', '\\"')
        .replace("\n", "\\n")
        .replace("\r", "\\r")
        .replace("\t", "\\t")
    )


def _find_chapter_index(
    page_num: int, chapters: List[Dict[str, Any]]
) -> int:
    """Return the index of the chapter containing *page_num*. -1 if none."""
    for idx, ch in enumerate(chapters):
        next_page = (
            chapters[idx + 1]["page"] if idx + 1 < len(chapters) else 10**9
        )
        if ch["page"] <= page_num < next_page:
            return idx
    return -1


def stream_tts(
    text_per_page: Iterator[Tuple[int, str, List[str]]],
    total_pages: int,
    voice: str = "af_heart",
    speed: float = 1.0,
    lang_code: str = "a",
    start_page: int = 1,
    chapters: Optional[List[Dict[str, Any]]] = None,
) -> Iterator[str]:
    """Generate SSE events from Kokoro TTS output.

    Yields the following SSE events:
      - meta: start_page, total_pages, chapter list
      - chapter: chapter number, page, title, audio_time
      - progress: page, text being spoken
      - audio: base64 WAV chunk
      - done: conversion complete
    """
    pipeline = KPipeline(lang_code=lang_code)
    if chapters is None:
        chapters = []

    # Meta event with chapter list
    chapters_json = json.dumps(chapters)
    yield (
        f"event: meta\ndata: "
        f'{{"type":"meta","start_page":{start_page},'
        f'"total_pages":{total_pages},'
        f'"chapters":{chapters_json}}}'
        f"\n\n"
    )

    chunk_index = 0
    image_counter = 0
    cumulative_audio_time = 0.0
    last_chapter_idx = -1

    for page_num, page_text, images in text_per_page:
        if page_num < start_page:
            continue

        # Emit chapter event on transition
        ch_idx = _find_chapter_index(page_num, chapters)
        if ch_idx != last_chapter_idx and ch_idx >= 0:
            ch = chapters[ch_idx]
            yield (
                f"event: chapter\ndata: "
                f'{{"type":"chapter","chapter":{ch["chapter"]},'
                f'"page":{ch["page"]},'
                f'"title":{json.dumps(ch["title"])},'
                f'"audio_time":{cumulative_audio_time:.2f}}}'
                f"\n\n"
            )
            last_chapter_idx = ch_idx

        # Build speech text
        speech_text = page_text
        for _img_name in images:
            image_counter += 1
            speech_text += f"\nLooking at image {image_counter}."

        generator = pipeline(
            speech_text, voice=voice, speed=speed, split_pattern=None
        )

        for gs, _ps, audio in generator:
            if gs:
                yield (
                    f"event: progress\ndata: "
                    f'{{"type":"progress","page":{page_num},'
                    f'"total_pages":{total_pages},'
                    f'"percent":{int(page_num / total_pages * 100)},'
                    f'"chunk":{chunk_index},'
                    f'"images":{len(images)},'
                    f'"image_total":{image_counter},'
                    f'"text":"{_json_escape(gs)}"}}'
                    f"\n\n"
                )

            wav_bytes = _make_wav_bytes(audio)
            b64 = base64.b64encode(wav_bytes).decode("ascii")
            samples = audio.shape[0] if hasattr(audio, "shape") else len(audio)
            duration = samples / SAMPLE_RATE
            cumulative_audio_time += duration
            yield (
                f"event: audio\ndata: "
                f'{{"type":"audio","data":"{b64}",'
                f'"sample_rate":{SAMPLE_RATE},'
                f'"duration":{duration:.2f},'
                f'"chunk":{chunk_index}}}\n\n'
            )
            chunk_index += 1

    # Final chapter event marking the end
    if chapters:
        yield (
            f"event: chapter\ndata: "
            f'{{"type":"chapter","chapter":0,'
            f'"page":0,"title":"",'
            f'"audio_time":{cumulative_audio_time:.2f}}}'
            f"\n\n"
        )

    yield f"event: done\ndata: {{}}\n\n"
