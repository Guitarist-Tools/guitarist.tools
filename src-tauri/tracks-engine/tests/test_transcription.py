"""Passage extraction through the real DSP and fingering pipeline, offline."""

from __future__ import annotations

import io
import json
import wave
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.config import AppSettings
from app.engines.tab_extractor.basic_pitch_onnx import (
    ANNOTATIONS_FPS,
    BASIC_PITCH_SR,
    FFT_HOP,
    MIDI_OFFSET,
    OVERLAP_SAMPLES,
    BasicPitchPosteriorgram,
    _slice_overlapping_windows,
    _unwrap_windows,
)
from app.main import create_app
from app.routes import transcription

ENDPOINT = "/api/transcription/suggest"
GRID = {
    "instrument": "bass", "tuning": [43, 38, 33, 26], "capo": 2,
    "bars": [
        {"end_sec": 1.4, "beats": 7, "unit": 8, "steps": 14},
        {"end_sec": 2.0, "beats": 3, "unit": 4, "steps": 6},
    ],
}
HEADERS = {"Content-Type": "audio/wav", "X-Tab-Grid": json.dumps(GRID)}


def test_window_stitching_stays_aligned_with_audio_samples() -> None:
    # Represent each model output frame with the index of its source sample.
    samples = np.arange(56 * BASIC_PITCH_SR, dtype=np.float32)
    windows = _slice_overlapping_windows(np.pad(samples, (OVERLAP_SAMPLES // 2, 0)))
    frames = windows[:, ::FFT_HOP, np.newaxis]
    expected = samples[::FFT_HOP]
    np.testing.assert_array_equal(_unwrap_windows(frames, len(expected))[:, 0], expected)


@pytest.fixture
def client(tmp_path: Path):
    settings = AppSettings(
        storage_dir=tmp_path / "songs",
        models_cache_dir=tmp_path / "models",
        database_path=tmp_path / "jobs.sqlite3",
    )
    with TestClient(create_app(settings=settings)) as client:
        yield client


def clip(rate: int = BASIC_PITCH_SR) -> bytes:
    data = io.BytesIO()
    with wave.open(data, "wb") as output:
        output.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        output.writeframes(np.full(2 * rate, 8000, dtype="<i2").tobytes())
    return data.getvalue()


def test_custom_tuning_capo_and_mixed_meter(client, monkeypatch, tmp_path) -> None:
    class TestModel:
        def predict_array(self, mono: np.ndarray) -> BasicPitchPosteriorgram:
            assert len(mono) == 2 * BASIC_PITCH_SR + transcription.LEAD_SAMPLES
            duration = len(mono) / BASIC_PITCH_SR
            frames = int(np.ceil(duration * ANNOTATIONS_FPS))
            notes = np.zeros((frames, 88), dtype=np.float32)
            onsets = np.zeros_like(notes)
            contours = np.zeros((frames, 264), dtype=np.float32)
            for time, midi in [(0.0, 28), (1.6, 30)]:
                frame = round((time + transcription.LEAD_SAMPLES / BASIC_PITCH_SR) * ANNOTATIONS_FPS)
                notes[frame:frame + 17, midi - MIDI_OFFSET] = 0.94
                onsets[frame, midi - MIDI_OFFSET] = 0.97
            return BasicPitchPosteriorgram(notes, onsets, contours, ANNOTATIONS_FPS, duration)

    monkeypatch.setattr(transcription, "_model", lambda _: TestModel())
    response = client.post(ENDPOINT, headers={**HEADERS, "Origin": "tauri://localhost"}, content=clip())
    assert response.status_code == 200
    assert response.headers["Access-Control-Allow-Origin"] == "tauri://localhost"
    bars = response.json()
    assert [(b["index"], b["stepsPerBar"], b["bpm"]) for b in bars] == [(0, 14, 150), (1, 6, 300)]
    assert [
        (c["barIndex"], c["stepInBar"], n["stringIndex"], n["fret"], n["midiNote"])
        for b in bars for c in b["columns"] for n in c["notes"]
    ] == [(0, 0, 3, 0, 28), (1, 2, 3, 2, 30)]
    assert client.get("/api/jobs").json() == []
    assert not list(tmp_path.rglob("*.wav"))


def test_clip_limits_and_metadata_are_checked_before_inference(client, monkeypatch) -> None:
    monkeypatch.setattr(transcription, "_model", lambda _: pytest.fail("Should reject before inference"))
    assert client.post(ENDPOINT, headers=HEADERS, content=b"invalid").status_code == 422
    assert client.post(ENDPOINT, headers=HEADERS, content=clip()[:-5]).status_code == 422
    assert client.post(ENDPOINT, headers=HEADERS, content=clip(44100)).status_code == 422
    oversized = bytes(transcription.MAX_CLIP_BYTES + 1)
    assert client.post(ENDPOINT, headers=HEADERS, content=oversized).status_code == 413
    for change in [
        {"path": "/tmp/file.wav"}, {"tuning": [45, 30]}, {"capo": 99},
        {"bars": GRID["bars"][:1]}, {"bars": GRID["bars"][1:] * 2},
        {"bars": GRID["bars"] * 33},
    ]:
        headers = {**HEADERS, "X-Tab-Grid": json.dumps({**GRID, **change})}
        assert client.post(ENDPOINT, headers=headers, content=clip()).status_code == 422
    headers = {**HEADERS, "Origin": "https://example.invalid"}
    assert client.post(ENDPOINT, headers=headers, content=clip()).status_code == 403
