"""Synchronize existing guitar tablature bars to an extracted song's real audio timeline.

Both matchers operate in playback order. Each result points back to its written bar.
When the detected beat grid drifts, test the written tempo against recorded attacks.
"""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
import math
import os
from pathlib import Path
import tempfile
from typing import Any

import numpy as np

from app.engines.tab_extractor.tab_sync_features import (
    HSMM_HOP,
    HSMM_SR,
    align_written_tempo,
    apply_beat_map_overrides,
    bar_duration_sec,
    extract_multistem_sync_features,
    sanitize_beat_grid,
    split_mix_into_virtual_stems,
)
from app.engines.tab_extractor.tab_sync_hsmm import (
    align_bar_locked_hsmm,
    align_measure_anchored_hsmm,
)

SYNC_SR = 22050
SYNC_HOP = 1024  # ~46.4 ms per frame (used by legacy/no-beat fallback DTW)
SYNC_FPS = SYNC_SR / SYNC_HOP
BEAT_SNAP_TOLERANCE_SEC = 0.075
MIN_BAR_DURATION_SEC = 0.08
CACHE_VERSION = "v6_played_occurrences"


@dataclass(frozen=True)
class SyncedBarTiming:
    """One visit to a written bar. A partial bar may extend outside the recording."""

    bar_index: int
    start_sec: float
    end_sec: float


@dataclass(frozen=True)
class TabSyncResult:
    """Complete tab-to-audio synchronization mapping for a track."""

    strategy: str
    stem_used: str
    confidence: float
    offset_sec: float
    audio_duration_sec: float
    bars: tuple[SyncedBarTiming, ...]
    tuning_cents: float = 0.0
    semitone_shift: int = 0
    beat_grid_scale: float = 1.0
    alignment_mode: str = "measure_locked"
    tab_bars_count: int = 0
    song_measures_count: int = 0
    alignment_warnings: tuple[str, ...] = ()

    def to_dict(self) -> dict[str, Any]:
        return {
            "strategy": self.strategy,
            "stem_used": self.stem_used,
            "confidence": round(self.confidence, 4),
            "offset_sec": round(self.offset_sec, 4),
            "audio_duration_sec": round(self.audio_duration_sec, 4),
            "tuning_cents": round(self.tuning_cents, 1),
            "semitone_shift": int(self.semitone_shift),
            "beat_grid_scale": float(self.beat_grid_scale),
            "alignment_mode": self.alignment_mode,
            "tab_bars_count": int(self.tab_bars_count or len(self.bars)),
            "song_measures_count": int(self.song_measures_count),
            "alignment_warnings": list(self.alignment_warnings),
            "bars": [
                {
                    "bar_index": b.bar_index,
                    "start_sec": round(b.start_sec, 4),
                    "end_sec": round(b.end_sec, 4),
                }
                for b in self.bars
            ],
        }


def _find_stem_file(track_dir: Path, names: tuple[str, ...]) -> tuple[str, Path] | None:
    for directory in (track_dir / "stems", track_dir):
        if not directory.is_dir():
            continue
        for stem_name in names:
            for ext in (".wav", ".flac", ".mp3"):
                path = directory / f"{stem_name}{ext}"
                if path.is_file():
                    return stem_name, path
    return None


def select_sync_audio_file(
    track_dir: Path,
    preferred_role: str = "rhythm",
    instrument: str = "guitar",
) -> tuple[str, Path]:
    """Pick the cleanest separated stem (`bass` for bass tabs, `guitar` for guitar tabs) for tab alignment."""
    role = preferred_role.lower().strip()
    is_bass = instrument == "bass" or role == "bass"
    if is_bass:
        candidates: tuple[str, ...] = ("bass", "guitar", "other")
    elif role in ("lead", "solo"):
        candidates = ("guitar", "lead_guitar", "rhythm_guitar", "other")
    else:
        candidates = ("guitar", "rhythm_guitar", "lead_guitar", "other")
    found = _find_stem_file(track_dir, candidates)
    if found:
        return found

    normalized = track_dir / "normalized.wav"
    if normalized.is_file():
        return "normalized", normalized

    for source_path in sorted(track_dir.glob("source.*")):
        if source_path.is_file():
            return "source", source_path

    raise FileNotFoundError(f"No audio stem or WAV file found in {track_dir}")


def extract_audio_sync_features(
    mono_audio: np.ndarray,
    sr: int = SYNC_SR,
    hop_length: int = SYNC_HOP,
    instrument: str = "guitar",
) -> np.ndarray:
    """Compute (13, T) L2-normalized instrument-range CQT chroma + RMS activity (fallback DTW helper)."""
    import librosa

    if len(mono_audio) < hop_length:
        return np.zeros((13, 1), dtype=np.float32)

    is_bass = instrument == "bass"
    chroma = librosa.feature.chroma_cqt(
        y=mono_audio.astype(np.float32),
        sr=sr,
        hop_length=hop_length,
        fmin=librosa.note_to_hz("B0" if is_bass else "E2"),
        n_octaves=4 if is_bass else 5,
        bins_per_octave=24,
    ).astype(np.float32)
    rms = librosa.feature.rms(
        y=mono_audio.astype(np.float32), frame_length=hop_length * 2, hop_length=hop_length
    )[0].astype(np.float32)
    n_frames = min(chroma.shape[1], len(rms))
    chroma, rms = chroma[:, :n_frames], rms[:n_frames]
    p85 = float(np.percentile(rms, 85)) if n_frames > 0 else 0.0
    activity = np.clip(rms / max(p85, 1e-5), 0.0, 1.0)
    norms = np.linalg.norm(chroma, axis=0, keepdims=True)
    chroma_norm = np.where(norms > 1e-6, chroma / np.maximum(norms, 1e-6), 0.0)
    chroma_norm *= (activity > 0.08).astype(np.float32)[None, :]
    return np.vstack([chroma_norm * 0.90, activity[None, :] * 0.45]).astype(np.float32)


def _safe_bpm(value: Any, fallback: float = 120.0) -> float:
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return fallback
    if not math.isfinite(parsed):
        return fallback
    return max(35.0, min(320.0, parsed))


def _safe_repeat_end(value: Any) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(parsed) or parsed < 2:
        return None
    return min(99, int(parsed))


def _safe_steps_per_bar(value: Any) -> int:
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return 8
    if not math.isfinite(parsed):
        return 8
    return max(1, min(4096, int(parsed)))


def _write_cache_atomic(cache_path: Path, payload: dict[str, Any], max_entries: int = 32) -> None:
    if len(payload) > max_entries:
        keys = list(payload.keys())[-max_entries:]
        payload = {k: payload[k] for k in keys}
    fd, tmp_name = tempfile.mkstemp(prefix=".tab_sync_cache_", suffix=".tmp", dir=str(cache_path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, indent=2)
        os.replace(tmp_name, cache_path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def synthesize_tab_sync_features(
    bars: list[dict[str, Any]],
    default_bpm: float = 120.0,
    fps: float = SYNC_FPS,
) -> tuple[np.ndarray, list[tuple[int, int]]]:
    """Render TabBar[] into a frame-level (13, T_tab) matrix for beat-free fallback DTW."""
    current_bpm = _safe_bpm(default_bpm, 120.0)
    bar_spans: list[tuple[int, int]] = []
    chroma_blocks: list[np.ndarray] = []
    activity_blocks: list[np.ndarray] = []
    cursor_frame = 0

    for bar in bars:
        raw_bpm = bar.get("bpm")
        if raw_bpm is not None:
            cand_bpm = _safe_bpm(raw_bpm, 0.0)
            if cand_bpm >= 35.0:
                current_bpm = cand_bpm
        steps_per_bar = _safe_steps_per_bar(bar.get("stepsPerBar") or 8)
        n_frames = max(2, int(round(bar_duration_sec(bar, current_bpm) * fps)))
        bar_chroma = np.zeros((12, n_frames), dtype=np.float32)
        bar_act = np.zeros(n_frames, dtype=np.float32)

        for col in bar.get("columns", []):
            notes = col.get("notes") or []
            if not notes:
                continue
            step = max(0, int(col.get("stepInBar", 0)))
            f_start = min(n_frames - 1, int(round((step / steps_per_bar) * n_frames)))
            for note in notes:
                midi = int(note.get("midiNote", 40))
                dur_steps = max(1.0, float(note.get("durationSteps") or 1.0))
                f_end = max(
                    f_start + 1,
                    min(n_frames, int(round(((step + dur_steps) / steps_per_bar) * n_frames))),
                )
                w = 0.75 if note.get("tied") else 1.0
                bar_chroma[midi % 12, f_start:f_end] += w
                bar_chroma[(midi + 7) % 12, f_start:f_end] += 0.25 * w
                bar_act[f_start:f_end] = 1.0

        norms = np.linalg.norm(bar_chroma, axis=0, keepdims=True)
        bar_chroma = np.where(norms > 1e-6, bar_chroma / np.maximum(norms, 1e-6), 0.0)
        chroma_blocks.append(bar_chroma)
        activity_blocks.append(bar_act)
        bar_spans.append((cursor_frame, cursor_frame + n_frames))
        cursor_frame += n_frames

    if not chroma_blocks:
        return np.zeros((13, 1), dtype=np.float32), []
    return (
        np.vstack(
            [np.concatenate(chroma_blocks, axis=1) * 0.90, np.concatenate(activity_blocks, axis=0)[None, :] * 0.45]
        ).astype(np.float32),
        bar_spans,
    )


def _finalize_monotonic_timings(
    raw_pairs: list[tuple[float, float]],
    audio_duration_sec: float,
) -> tuple[SyncedBarTiming, ...]:
    timings: list[SyncedBarTiming] = []
    for i, (t_start, t_end) in enumerate(raw_pairs):
        st = max(0.0, min(audio_duration_sec - MIN_BAR_DURATION_SEC, t_start))
        if i > 0:
            prev = timings[-1]
            st = max(prev.start_sec + MIN_BAR_DURATION_SEC, st)
            timings[-1] = SyncedBarTiming(prev.bar_index, prev.start_sec, st)
        en = max(st + MIN_BAR_DURATION_SEC, min(audio_duration_sec, t_end))
        timings.append(SyncedBarTiming(bar_index=i, start_sec=st, end_sec=en))
    return tuple(timings)


def align_features_with_dtw(
    tab_features: np.ndarray,
    audio_features: np.ndarray,
    bar_spans: list[tuple[int, int]],
    audio_duration_sec: float,
    beat_times: list[float] | None = None,
    fps: float = SYNC_FPS,
) -> tuple[tuple[SyncedBarTiming, ...], float]:
    """Fallback frame-level slope-constrained DTW when no beat grid is available."""
    import librosa

    n_tab, n_audio = tab_features.shape[1], audio_features.shape[1]
    if n_tab == 0 or n_audio == 0 or not bar_spans:
        return (), 0.0

    t_c, a_c = tab_features[:12], audio_features[:12]
    t_u = t_c / np.maximum(np.linalg.norm(t_c, axis=0, keepdims=True), 1e-6)
    a_u = a_c / np.maximum(np.linalg.norm(a_c, axis=0, keepdims=True), 1e-6)
    t_act = (tab_features[12] > 0.04).astype(np.float32)
    a_act = (audio_features[12] > 0.04).astype(np.float32)
    both_act = np.outer(t_act, a_act)
    both_sil = np.outer(1.0 - t_act, 1.0 - a_act)
    cost = (both_act * (1.0 - np.clip(t_u.T @ a_u, 0.0, 1.0))) + (both_sil * 0.08) + ((1.0 - both_act - both_sil) * 1.15)

    use_subseq = n_audio >= int(n_tab * 1.02)
    if n_tab - 1 > 2 * max(0, n_audio - 1):
        step_sizes = np.array([[1, 1], [1, 0], [0, 1]], dtype=np.int32)
        weights = np.array([1.0, 1.5, 1.5], dtype=np.float64)
        use_subseq = False
    else:
        step_sizes = np.array([[1, 1], [1, 2], [2, 1]], dtype=np.int32)
        weights = np.array([1.0, 2.25, 2.25], dtype=np.float64)
    try:
        _, wp = librosa.sequence.dtw(
            C=cost.astype(np.float64),
            step_sizes_sigma=step_sizes,
            weights_mul=weights,
            subseq=use_subseq,
            backtrack=True,
        )
    except Exception:
        return (), 0.0
    path = wp[::-1]
    tab_idx, aud_idx = path[:, 0], path[:, 1]
    tab_to_aud = np.zeros(n_tab, dtype=np.float64)
    counts = np.zeros(n_tab, dtype=np.float64)
    np.add.at(tab_to_aud, tab_idx, aud_idx)
    np.add.at(counts, tab_idx, 1.0)
    valid = counts > 0
    if np.any(valid):
        vf = np.nonzero(valid)[0]
        tab_to_aud = np.interp(np.arange(n_tab), vf, tab_to_aud[valid] / counts[valid])

    pairs: list[tuple[float, float]] = []
    for f0, f1 in bar_spans:
        st = float(tab_to_aud[min(n_tab - 1, max(0, f0))]) / fps
        en = (float(tab_to_aud[min(n_tab - 1, max(0, f1 - 1))]) + 1.0) / fps
        pairs.append((st, en))

    if beat_times:
        beats_arr = np.asarray(sorted(beat_times), dtype=np.float64)
        snapped: list[tuple[float, float]] = []
        for st, en in pairs:
            idx = int(np.searchsorted(beats_arr, st))
            best_t, best_d = st, BEAT_SNAP_TOLERANCE_SEC
            for ci in (idx - 1, idx):
                if 0 <= ci < len(beats_arr) and abs(float(beats_arr[ci]) - st) <= best_d:
                    best_d = abs(float(beats_arr[ci]) - st)
                    best_t = float(beats_arr[ci])
            snapped.append((best_t, en))
        pairs = snapped

    active_mask = np.linalg.norm(t_c[:, tab_idx], axis=0) > 0.1
    if np.any(active_mask):
        dots = np.sum(t_u[:, tab_idx][:, active_mask] * a_u[:, aud_idx][:, active_mask], axis=0)
        conf = float(np.clip(np.mean(dots), 0.0, 1.0))
    else:
        conf = 0.5
    return _finalize_monotonic_timings(pairs, audio_duration_sec), conf


def align_beat_synchronous_dtw(
    bars: list[dict[str, Any]],
    audio_features: np.ndarray,
    beat_times: list[float],
    audio_duration_sec: float,
    fps: float = SYNC_FPS,
) -> tuple[tuple[SyncedBarTiming, ...], float]:
    """Compatibility wrapper aligning tab bars onto beats via Bar-Locked HSMM."""
    if not bars or len(beat_times) < 6:
        return (), 0.0
    g_chr = audio_features[:12]
    g_act = np.clip(audio_features[12] / 0.45, 0.0, 1.0)
    on_env = np.maximum(0.0, np.diff(g_act, prepend=g_act[:1]))
    on_max = float(np.max(on_env)) + 1e-6
    feats = {
        "guitar_chroma": g_chr,
        "bass_chroma": g_chr,
        "onset_env": (on_env / on_max).astype(np.float32),
        "guitar_act": g_act.astype(np.float32),
        "bass_act": g_act.astype(np.float32),
        "fps": fps,
        "duration_sec": audio_duration_sec,
    }
    raw_beats = [{"time": t, "is_downbeat": False} for t in beat_times]
    bt, is_db = sanitize_beat_grid(raw_beats, audio_duration_sec)
    pairs, conf, _ = align_bar_locked_hsmm(
        bars, feats, bt, is_db, use_bass=False, sub_per_beat=2, try_semitone_shifts=(0,)
    )
    return _finalize_monotonic_timings(pairs, audio_duration_sec), conf


def expand_tab_playback_order(bars: list[dict[str, Any]], max_bars: int = 4096) -> list[int]:
    """Follow the same repeats, endings and roadmaps as buildPlaybackBarOrder in Tabs."""
    n_written = len(bars)
    if n_written == 0:
        return []

    order: list[int] = []
    pass_count_by_end: dict[int, int] = {}
    segno = next((k for k, b in enumerate(bars) if b.get("roadmap") == "segno"), None)
    coda = next((k for k, b in enumerate(bars) if b.get("roadmap") == "coda"), None)
    jumped = False
    repeat_anchor = 0
    i = 0

    while i < n_written and len(order) < max_bars:
        bar = bars[i]
        if bar.get("repeatStart"):
            repeat_anchor = i

        upcoming_end = -1
        for k in range(i, n_written):
            if k > i and bars[k].get("repeatStart"):
                break
            rep_end = _safe_repeat_end(bars[k].get("repeatEnd"))
            if rep_end is not None:
                upcoming_end = k
                break

        current_pass = (pass_count_by_end.get(upcoming_end, 0) + 1) if upcoming_end >= 0 else 1
        volta = bar.get("volta")
        if volta == 1 and current_pass > 1 and upcoming_end >= i:
            next_after = upcoming_end + 1
            if next_after < n_written and bars[next_after].get("volta") == 2:
                repeat_anchor = next_after
                i = next_after
                continue

        order.append(i)
        mark = bar.get("roadmap")
        if jumped:
            if mark == "fine":
                break
            if mark == "to-coda" and coda is not None and coda != i:
                i = coda
                continue

        rep_end = _safe_repeat_end(bar.get("repeatEnd"))
        if rep_end is not None:
            completed = pass_count_by_end.get(i, 0) + 1
            pass_count_by_end[i] = completed
            if completed < rep_end:
                i = repeat_anchor
                continue
            repeat_anchor = i + 1

        if not jumped:
            if mark in ("ds-al-coda", "ds-al-fine") and segno is not None:
                jumped = True
                i = segno
                continue
            if mark in ("dc-al-coda", "dc-al-fine"):
                jumped = True
                i = 0
                continue
        i += 1

    return order


def _bars_in_playback_order(
    bars: list[dict[str, Any]], order: list[int], default_bpm: float,
) -> list[dict[str, Any]]:
    """Resolve inherited tempos before a repeat can carry a later tempo back to its start."""
    bpm = _safe_bpm(default_bpm, 120.0)
    written = []
    for bar in bars:
        raw_bpm = bar.get("bpm")
        if raw_bpm is not None:
            cand_bpm = _safe_bpm(raw_bpm, 0.0)
            if cand_bpm >= 35.0:
                bpm = cand_bpm
        written.append({**bar, "bpm": bpm})
    return [written[i] for i in order]


def _load_beat_map_payload(
    track_dir: Path,
) -> tuple[list[dict[str, Any]], dict[str, Any], int, int, bool]:
    beat_path = track_dir / "beat_map.json"
    if not beat_path.is_file():
        return [], {}, 4, 0, False
    try:
        payload = json.loads(beat_path.read_text(encoding="utf-8"))
        beats = [b for b in payload.get("beats", []) if isinstance(b, dict) and "time" in b]
        overrides = payload.get("overrides") if isinstance(payload.get("overrides"), dict) else {}
        dominant_bpb = max(1, int(payload.get("dominant_beats_per_bar") or 4))
        return beats, overrides, dominant_bpb, int(payload.get("revision", 0)), bool(payload.get("grid"))
    except Exception:
        return [], {}, 4, 0, False


def _load_beat_map_beats(track_dir: Path) -> list[dict[str, Any]]:
    beats, overrides, dominant_bpb, _, _ = _load_beat_map_payload(track_dir)
    return apply_beat_map_overrides(beats, overrides, dominant_beats_per_bar=dominant_bpb)


def _compute_tab_fingerprint(
    bars: list[dict[str, Any]],
    default_bpm: float,
    preferred_role: str,
    beat_overrides: dict[str, Any] | None = None,
    beat_count: int = 0,
    instrument: str = "guitar",
    beat_revision: int = 0,
    *,
    beat_map: list[dict[str, Any]] | None = None,
    dominant_bpb: int = 4,
    edited: bool = False,
    sources: tuple[Path, ...] = (),
) -> str:
    # Include interior edits, even when the total number of bars or beats stays the same.
    # Use file versions so cache hits don't decode or reread hundreds of MB of stems.
    source_versions = []
    for source in sources:
        stat = source.stat()
        source_versions.append((source.name, stat.st_size, stat.st_mtime_ns))
    inputs = (
        CACHE_VERSION, instrument, preferred_role, float(default_bpm), bars,
        beat_count, beat_revision, beat_overrides, beat_map, dominant_bpb, edited, source_versions,
    )
    return hashlib.sha256(json.dumps(inputs, sort_keys=True).encode("utf-8")).hexdigest()[:32]


def _load_cached_result(cache_path: Path, fingerprint: str, order: list[int]) -> TabSyncResult | None:
    if not cache_path.is_file():
        return None
    try:
        cached = json.loads(cache_path.read_text(encoding="utf-8")).get(fingerprint)
        if not isinstance(cached, dict) or [b["bar_index"] for b in cached.get("bars", [])] != order:
            return None
        return TabSyncResult(
            strategy=str(cached.get("strategy", "multistem_bar_hsmm")),
            stem_used=str(cached.get("stem_used", "guitar+bass")),
            confidence=float(cached.get("confidence", 0.0)),
            offset_sec=float(cached.get("offset_sec", 0.0)),
            audio_duration_sec=float(cached.get("audio_duration_sec", 0.0)),
            tuning_cents=float(cached.get("tuning_cents", 0.0)),
            semitone_shift=int(cached.get("semitone_shift", 0)),
            beat_grid_scale=float(cached.get("beat_grid_scale", 1.0)),
            alignment_mode=str(cached.get("alignment_mode", "measure_locked")),
            tab_bars_count=len(order),
            song_measures_count=int(cached.get("song_measures_count", 0)),
            alignment_warnings=tuple(str(w) for w in cached.get("alignment_warnings", [])),
            bars=tuple(
                SyncedBarTiming(int(b["bar_index"]), float(b["start_sec"]), float(b["end_sec"]))
                for b in cached["bars"]
            ),
        )
    except Exception:
        return None


def sync_tab_to_track_dir(
    track_dir: Path,
    bars: list[dict[str, Any]],
    default_bpm: float = 120.0,
    preferred_role: str = "rhythm",
    force: bool = False,
    instrument: str = "guitar",
) -> TabSyncResult:
    """Synchronize existing TabBar[] JSON to a track directory using Measure-Locked & Bar-Locked HSMM."""
    import librosa

    if not bars:
        return TabSyncResult("multistem_bar_hsmm", "none", 0.0, 0.0, 0.0, ())

    resolved_instrument = (
        "bass"
        if (instrument == "bass" or preferred_role.lower().strip() == "bass")
        else "guitar"
    )
    raw_beat_map, beat_overrides, dominant_bpb, revision, edited = _load_beat_map_payload(track_dir)
    expanded_order = expand_tab_playback_order(bars)
    stem_used, primary_path = select_sync_audio_file(
        track_dir, preferred_role=preferred_role, instrument=resolved_instrument
    )
    bass_hit = rhythm_hit = None
    if resolved_instrument == "guitar":
        bass_hit = _find_stem_file(track_dir, ("bass",))
        onset_candidates = (
            ("lead_guitar", "guitar")
            if preferred_role.lower().strip() in ("lead", "solo")
            else ("rhythm_guitar", "guitar")
        )
        rhythm_hit = _find_stem_file(track_dir, onset_candidates)
    cache_path = track_dir / "tab_sync_cache.json"
    fingerprint = _compute_tab_fingerprint(
        bars,
        default_bpm,
        preferred_role,
        beat_overrides=beat_overrides,
        beat_count=len(raw_beat_map),
        beat_revision=revision,
        instrument=resolved_instrument,
        beat_map=raw_beat_map,
        dominant_bpb=dominant_bpb,
        edited=edited,
        sources=(primary_path, *(hit[1] for hit in (bass_hit, rhythm_hit) if hit)),
    )
    if not force:
        cached = _load_cached_result(cache_path, fingerprint, expanded_order)
        if cached is not None:
            return cached

    y_primary, _ = librosa.load(str(primary_path), sr=HSMM_SR, mono=True)
    audio_dur = float(len(y_primary)) / HSMM_SR
    if not math.isfinite(audio_dur) or audio_dur <= 0.0:
        return TabSyncResult(
            strategy="empty_audio",
            stem_used=stem_used,
            confidence=0.0,
            offset_sec=0.0,
            audio_duration_sec=0.0,
            bars=(),
            tuning_cents=0.0,
            tab_bars_count=len(expanded_order),
            alignment_warnings=("Audio track is empty; skipped tab synchronization.",),
        )

    if resolved_instrument == "bass":
        if stem_used in ("normalized", "source"):
            _, y_bass_band, _ = split_mix_into_virtual_stems(y_primary, sr=HSMM_SR)
            y_guitar = y_bass_band
            y_bass = y_bass_band
            y_rhythm = y_bass_band
            strategy = "single_mix_bass_hsmm"
            stem_label = f"{stem_used} (virtual bass)"
        else:
            y_guitar = y_primary
            y_bass = y_primary
            y_rhythm = y_primary
            strategy = "bass_bar_hsmm"
            stem_label = stem_used
        feats = extract_multistem_sync_features(
            y_guitar, y_bass, y_rhythm, sr=HSMM_SR, hop=HSMM_HOP, instrument="bass"
        )
        use_hsmm_bass_stream = False
    else:
        if stem_used in ("normalized", "source") and bass_hit is None:
            y_guitar, y_bass, y_rhythm = split_mix_into_virtual_stems(y_primary, sr=HSMM_SR)
            strategy = "single_mix_bar_hsmm"
            stem_label = f"{stem_used} (virtual split)"
        else:
            y_guitar = y_primary
            y_bass = librosa.load(str(bass_hit[1]), sr=HSMM_SR, mono=True)[0] if bass_hit else None
            y_rhythm = (
                y_primary
                if (rhythm_hit is None or rhythm_hit[1] == primary_path)
                else librosa.load(str(rhythm_hit[1]), sr=HSMM_SR, mono=True)[0]
            )
            strategy = "multistem_bar_hsmm"
            stem_label = f"{stem_used}+bass" if y_bass is not None else stem_used

        feats = extract_multistem_sync_features(
            y_guitar, y_bass, y_rhythm, sr=HSMM_SR, hop=HSMM_HOP, instrument="guitar"
        )
        use_hsmm_bass_stream = y_bass is not None
    warnings: list[str] = []

    raw_beats = apply_beat_map_overrides(
        raw_beat_map,
        beat_overrides,
        dominant_beats_per_bar=dominant_bpb,
        audio_duration_sec=audio_dur,
    )
    if not edited and len(raw_beats) < 12:
        warnings.append("Beat map not ready; used fallback onset beat grid.")
        _, beat_frames = librosa.beat.beat_track(
            onset_envelope=feats["onset_env"], sr=HSMM_SR, hop_length=HSMM_HOP,
            start_bpm=max(50.0, min(220.0, float(default_bpm or 120.0))), trim=False,
        )
        raw_beats = [{"time": float(t), "is_downbeat": False} for t in librosa.frames_to_time(beat_frames, sr=HSMM_SR, hop_length=HSMM_HOP)]

    alignment_bars = _bars_in_playback_order(bars, expanded_order, default_bpm)
    if expanded_order != list(range(len(bars))):
        warnings.append(
            f"Followed playback order ({len(bars)} written bars, {len(alignment_bars)} played bars)."
        )

    if edited:
        # Folding fast beats or filling a gap would undo the user's corrections.
        # HSMM consumes intervals, so close the last pulse at most one beat later.
        # This endpoint is for alignment only, never a new click or barline.
        times = [b["time"] for b in raw_beats]
        downbeats = [b["is_downbeat"] for b in raw_beats]
        if len(times) >= 2 and times[-1] < audio_dur:
            times.append(min(audio_dur, times[-1] + (times[-1] - times[-2])))
            downbeats.append(False)
        beat_times = np.array(times, dtype=np.float64)
        is_db = np.array(downbeats, dtype=bool)
    else:
        beat_times, is_db = sanitize_beat_grid(raw_beats, audio_dur)
    timings: tuple[SyncedBarTiming, ...] = ()
    confidence = 0.0
    semitone_shift = 0
    beat_grid_scale = 1.0
    alignment_mode = "measure_locked"
    song_measures_count = max(1, int(np.sum(is_db))) if len(is_db) else 0

    if len(beat_times) >= 8:
        outcome = align_measure_anchored_hsmm(
            bars=alignment_bars,
            feats=feats,
            beat_times=beat_times,
            is_downbeat=is_db,
            use_bass=use_hsmm_bass_stream,
            sub_per_beat=2,
            allow_bar_skips=True,
            dominant_beats_per_bar=dominant_bpb,
            try_grid_scales=not edited,
        )
        confidence = outcome.confidence
        semitone_shift = outcome.semitone_shift
        beat_grid_scale = outcome.beat_grid_scale
        alignment_mode = outcome.alignment_mode
        song_measures_count = outcome.song_measures_count
        if outcome.timings:
            timings = _finalize_monotonic_timings(outcome.timings, audio_dur)

    # A manually corrected beat grid always takes precedence.
    user_grid = (
        edited
        or beat_overrides.get("offset_ms")
        or beat_overrides.get("downbeat_shift")
        or beat_overrides.get("tempo_multiplier", 1.0) != 1.0
    )
    if not user_grid and confidence < 0.7:
        alternative = align_written_tempo(
            alignment_bars, feats, [(t.start_sec, t.end_sec) for t in timings],
        )
        if alternative:
            pairs, confidence = alternative
            timings = tuple(SyncedBarTiming(i, st, en) for i, (st, en) in enumerate(pairs))
            strategy = "written_tempo_onsets"
            alignment_mode = "tempo_onsets"
            beat_grid_scale = 1.0
            semitone_shift = 0
            warnings.append("Timing follows the TAB tempo matched to attacks in the recording.")

    if timings and alignment_mode != "tempo_onsets":
        if abs(beat_grid_scale - 1.0) > 1e-6:
            warnings.append(f"Auto-scaled metronome beat grid by {beat_grid_scale:g}x to match tab meter.")
        if song_measures_count > 0:
            bar_ratio = len(alignment_bars) / float(song_measures_count)
            if bar_ratio < 0.78:
                warnings.append(
                    f"Tab has fewer measures ({len(alignment_bars)}) than song ({song_measures_count}); may omit intro/outro or repeat sections."
                )
            elif bar_ratio > 1.25:
                warnings.append(
                    f"Tab has more measures ({len(alignment_bars)}) than detected song measures ({song_measures_count})."
                )

    if not timings:
        strategy = "bass_chroma_dtw" if resolved_instrument == "bass" else "guitar_chroma_dtw"
        alignment_mode = "chroma_dtw"
        warnings.append("Beat-locked alignment could not fit; fell back to beat-free chroma DTW.")
        af = extract_audio_sync_features(
            y_guitar, sr=SYNC_SR, hop_length=SYNC_HOP, instrument=resolved_instrument
        )
        tf, spans = synthesize_tab_sync_features(alignment_bars, default_bpm=default_bpm, fps=SYNC_FPS)
        timings, confidence = align_features_with_dtw(tf, af, spans, audio_dur, fps=SYNC_FPS)

    if confidence < 0.45 and alignment_mode != "tempo_onsets":
        warnings.append("Low harmonic match confidence; tab tuning or song version may differ from audio.")

    result = TabSyncResult(
        strategy=strategy,
        stem_used=stem_label,
        confidence=confidence,
        offset_sec=max(0.0, timings[0].start_sec) if timings else 0.0,
        audio_duration_sec=audio_dur,
        bars=tuple(
            SyncedBarTiming(index, timing.start_sec, timing.end_sec)
            for index, timing in zip(expanded_order, timings, strict=True)
        ) if len(timings) == len(expanded_order) else (),
        tuning_cents=float(feats.get("tuning_cents", 0.0)),
        semitone_shift=semitone_shift,
        beat_grid_scale=beat_grid_scale,
        alignment_mode=alignment_mode,
        tab_bars_count=len(alignment_bars),
        song_measures_count=song_measures_count,
        alignment_warnings=tuple(warnings),
    )

    try:
        existing_cache = json.loads(cache_path.read_text(encoding="utf-8")) if cache_path.is_file() else {}
        if not isinstance(existing_cache, dict):
            existing_cache = {}
        existing_cache[fingerprint] = result.to_dict()
        _write_cache_atomic(cache_path, existing_cache)
    except Exception:
        pass
    return result
