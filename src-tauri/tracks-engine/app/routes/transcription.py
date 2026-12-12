"""Suggest frets for a bounded, in-memory selection without creating a Songs job."""

from __future__ import annotations

import asyncio
import io
import wave
from dataclasses import replace
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

import numpy as np
from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.config import AppSettings
from app.engines.tab_extractor.basic_pitch_onnx import (
    BASIC_PITCH_SR,
    BasicPitchOnnxEngine,
    ensure_basic_pitch_model,
)
from app.engines.tab_extractor.fretboard_viterbi import assign_fretboard_viterbi
from app.engines.tab_extractor.slot_decoder import decode_beat_synchronous_slices
from app.engines.tab_extractor.types import (
    BarGrid,
    GuitarTuning,
    InstrumentKind,
    build_extraction_config_for_instrument,
)

MAX_CLIP_BYTES = 44 + 60 * BASIC_PITCH_SR * 2  # Mono, 16-bit WAV
# Give the first attack a preceding silence without reading outside the player's selection.
LEAD_SAMPLES = BASIC_PITCH_SR // 10


class Measure(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    end_sec: float = Field(gt=0, le=60)
    beats: int = Field(ge=1, le=128)
    unit: Literal[1, 2, 4, 8, 16, 32]
    steps: int = Field(ge=1, le=4096)


class ClipGrid(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    instrument: InstrumentKind
    tuning: list[Annotated[int, Field(ge=21, le=76)]] = Field(min_length=4, max_length=8)
    capo: int = Field(ge=0, le=12)
    bars: list[Measure] = Field(min_length=1, max_length=64)

    def anchors(self, duration: float) -> tuple[BarGrid, ...]:
        if abs(self.bars[-1].end_sec - duration) > 0.001:
            raise HTTPException(422, "Timing anchors must span the selected clip.")
        if sum(bar.steps for bar in self.bars) > 4096:
            raise HTTPException(422, "Too many subdivisions.")
        start = LEAD_SAMPLES / BASIC_PITCH_SR
        grids = []
        for index, bar in enumerate(self.bars):
            end = bar.end_sec + LEAD_SAMPLES / BASIC_PITCH_SR
            length = end - start
            if length < 1 / BASIC_PITCH_SR:
                raise HTTPException(422, "Timing anchors must be increasing.")
            grids.append(BarGrid(
                bar_index=index, start_sec=start, end_sec=end,
                beats=bar.beats, bpm=240 * bar.beats / (bar.unit * length),
                steps_per_bar=bar.steps,
                slot_times=tuple(start + i * length / bar.steps for i in range(bar.steps)),
            ))
            start = end
        return tuple(grids)


@lru_cache(maxsize=1)
def _model(cache: Path) -> BasicPitchOnnxEngine:
    return BasicPitchOnnxEngine(ensure_basic_pitch_model(cache))


def _suggest(raw: bytearray, grid: ClipGrid, cache: Path) -> list[dict[str, object]]:
    # Only accept the client encoder's PCM format. Never decode a path or create a file.
    try:
        with wave.open(io.BytesIO(raw), "rb") as wav:
            if (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) != (1, 2, BASIC_PITCH_SR):
                raise HTTPException(422, "Expected a 22,050 Hz mono 16-bit WAV.")
            frames = wav.getnframes()
            if not frames or len(raw) != 44 + 2 * frames:
                raise HTTPException(422, "Invalid WAV length.")
            pcm = wav.readframes(frames)
            if len(pcm) != 2 * frames:
                raise HTTPException(422, "Truncated WAV.")
    except (EOFError, wave.Error) as exc:
        raise HTTPException(422, "Invalid WAV.") from exc

    grids = grid.anchors(frames / BASIC_PITCH_SR)
    mono = np.pad(np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768.0, (LEAD_SAMPLES, 0))
    tuning = GuitarTuning(
        name=grid.instrument,
        midi_notes=tuple(midi + grid.capo for midi in grid.tuning),
        labels=tuple(str(i + 1) for i in range(len(grid.tuning))),
        max_fret=24 - grid.capo,
    )
    cfg = build_extraction_config_for_instrument(
        grid.instrument, strategy="h2_guitar_aware_posteriorgram", string_count=len(grid.tuning)
    )
    # The bass posterior often anticipates a low attack by a slot, then repeats it.
    cfg = replace(cfg, tuning=tuning, frame_threshold=0.40 if grid.instrument == "bass" else cfg.frame_threshold)
    try:
        engine = _model(cache)
    except OSError as exc:
        raise HTTPException(503, "Unable to load the Basic Pitch model.") from exc
    post = engine.predict_array(mono)
    slices, _ = decode_beat_synchronous_slices(post, mono, grids, cfg)
    return [bar.to_frontend_dict() for bar in assign_fretboard_viterbi(slices, grids, tuning)]


def build_transcription_router(settings: AppSettings) -> APIRouter:
    router = APIRouter(prefix="/api/transcription", tags=["transcription"])
    inference = asyncio.Lock()

    @router.post("/suggest")
    async def suggest(request: Request, x_tab_grid: str = Header(max_length=8192)) -> list[dict[str, object]]:
        """Read a mono WAV with clip-relative timing and return sparse suggested columns."""
        origin = request.headers.get("origin")
        if origin and origin not in settings.cors_origins:
            raise HTTPException(403, "Unsupported origin.")
        if request.headers.get("content-type") != "audio/wav":
            raise HTTPException(415, "Expected audio/wav.")
        try:
            grid = ClipGrid.model_validate_json(x_tab_grid)
        except ValidationError as exc:
            raise HTTPException(422, "Invalid clip grid.") from exc
        if inference.locked():
            raise HTTPException(409, "Another transcription is running.")
        async with inference:
            raw = bytearray()
            async for chunk in request.stream():
                if len(raw) + len(chunk) > min(MAX_CLIP_BYTES, settings.max_upload_bytes):
                    raise HTTPException(413, "Clip too large.")
                raw.extend(chunk)
            return await asyncio.to_thread(_suggest, raw, grid, settings.models_cache_dir)

    return router
