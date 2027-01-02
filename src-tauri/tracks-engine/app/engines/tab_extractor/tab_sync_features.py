"""Distortion-proof multi-stem feature extraction & beat-grid sanitization for tab-to-song sync."""

from __future__ import annotations

import math
from typing import Any

import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.signal import butter, correlate, sosfilt

HSMM_SR = 22050
HSMM_HOP = 512  # ~23.2 ms high-resolution frame hop (~43.07 fps)
HSMM_FPS = HSMM_SR / HSMM_HOP
MAX_QUARTER_NOTE_DT_FOLD_SEC = 0.255  # > ~235 BPM indicates double-time beat-tracker glitch
ONSET_LAG = 2
ONSET_FFT = 2048


def split_mix_into_virtual_stems(
    y_mix: np.ndarray,
    sr: int = HSMM_SR,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Splits an unseparated full-mix track into virtual (guitar, bass, rhythm) bands via 4th-order IIR filters."""
    if len(y_mix) < 64:
        empty = y_mix.astype(np.float32)
        return empty, empty, empty
    sos_low = butter(4, 240.0, btype="lowpass", fs=sr, output="sos")
    sos_mid = butter(4, [240.0, 4500.0], btype="bandpass", fs=sr, output="sos")
    y_bass = sosfilt(sos_low, y_mix).astype(np.float32)
    y_guitar = sosfilt(sos_mid, y_mix).astype(np.float32)
    return y_guitar, y_bass, y_guitar


def _fold_double_time_runs(
    times: list[float],
    dbs: list[bool],
) -> tuple[list[float], list[bool]]:
    """Folds ultra-fast phantom 2x beat runs (>235 BPM) while preserving genuine tempo changes."""
    folded_t: list[float] = [times[0]]
    folded_db: list[bool] = [dbs[0]]
    i = 1
    while i < len(times):
        dt = times[i] - folded_t[-1]
        if dt < MAX_QUARTER_NOTE_DT_FOLD_SEC and i + 1 < len(times):
            i += 1
            folded_t.append(times[i])
            folded_db.append(dbs[i] or dbs[i - 1])
        else:
            folded_t.append(times[i])
            folded_db.append(dbs[i])
        i += 1
    return folded_t, folded_db


def _fill_dead_beat_gaps(
    times: list[float],
    dbs: list[bool],
) -> tuple[list[float], list[bool], float]:
    """Interpolates moderate interior dead gaps (2–12 beats) without fabricating beats across long intros."""
    bt = np.asarray(times, dtype=np.float64)
    med_dt = float(np.median(np.diff(bt))) if len(bt) > 1 else 0.5
    clean_t: list[float] = [times[0]]
    clean_db: list[bool] = [dbs[0]]
    for k in range(1, len(times)):
        gap = times[k] - clean_t[-1]
        if gap > max(1.8 * med_dt, 1.25):
            n_fill = int(round(gap / max(med_dt, 0.1)))
            if 2 <= n_fill <= 12:
                for m in range(1, n_fill):
                    clean_t.append(clean_t[-1] + gap / n_fill)
                    clean_db.append(False)
        clean_t.append(times[k])
        clean_db.append(dbs[k])
    return clean_t, clean_db, med_dt


def apply_beat_map_overrides(
    beats_raw: list[dict[str, Any]],
    overrides: dict[str, Any] | None = None,
    dominant_beats_per_bar: int = 4,
    audio_duration_sec: float | None = None,
) -> list[dict[str, Any]]:
    """Applies user BeatMapOverrides (offset_ms, downbeat_shift, tempo_multiplier) to raw beat markers."""
    valid = [
        {"time": float(b["time"]), "is_downbeat": bool(b.get("is_downbeat"))}
        for b in beats_raw
        if isinstance(b, dict) and "time" in b
    ]
    valid.sort(key=lambda b: b["time"])
    if not valid:
        return []

    ov = overrides or {}
    offset_sec = float(ov.get("offset_ms") or 0.0) / 1000.0
    shift = max(0, int(ov.get("downbeat_shift") or 0))
    mult = float(ov.get("tempo_multiplier") or 1.0)
    bpb = max(1, int(dominant_beats_per_bar or 4))

    shifted: list[dict[str, Any]] = []
    for b in valid:
        t = max(0.0, b["time"] + offset_sec)
        if audio_duration_sec is not None and t > audio_duration_sec:
            continue
        shifted.append({"time": t, "is_downbeat": b["is_downbeat"]})

    if not shifted:
        return []

    first_db = next((i for i, b in enumerate(shifted) if b["is_downbeat"]), 0)
    if shift > 0:
        for i, b in enumerate(shifted):
            b["is_downbeat"] = ((i - first_db - shift) % bpb) == 0
        first_db = next((i for i, b in enumerate(shifted) if b["is_downbeat"]), 0)

    if abs(mult - 0.5) < 1e-6:
        halved: list[dict[str, Any]] = []
        for i, b in enumerate(shifted):
            if ((i - first_db) % 2) == 0:
                halved.append(b)
        return halved

    if abs(mult - 2.0) < 1e-6:
        doubled: list[dict[str, Any]] = []
        for i, b in enumerate(shifted):
            doubled.append({"time": b["time"], "is_downbeat": b["is_downbeat"]})
            if i + 1 < len(shifted):
                mid = 0.5 * (b["time"] + shifted[i + 1]["time"])
                if mid > b["time"] + 0.03:
                    doubled.append({"time": mid, "is_downbeat": False})
        return doubled

    return shifted


def rescale_beat_grid(
    beat_times: np.ndarray,
    is_downbeat: np.ndarray,
    scale: float,
    dominant_beats_per_bar: int = 4,
) -> tuple[np.ndarray, np.ndarray]:
    """Rescales a sanitized beat grid by 0.5x (half-time) or 2.0x (double-time) for meter matching."""
    n = len(beat_times)
    if n < 4 or abs(scale - 1.0) < 1e-6:
        return beat_times, is_downbeat

    bpb = max(1, int(dominant_beats_per_bar or 4))
    db_indices = np.nonzero(is_downbeat)[0]
    anchor = int(db_indices[0]) if len(db_indices) > 0 else 0

    if abs(scale - 0.5) < 1e-6:
        parity = anchor % 2
        idx = np.arange(parity, n, 2)
        if len(idx) < 4:
            return beat_times, is_downbeat
        new_t = beat_times[idx]
        # Preserve original downbeats even if they fell on the dropped odd beat immediately adjacent
        new_db = np.zeros(len(idx), dtype=bool)
        for out_k, src_i in enumerate(idx):
            prev_db = bool(is_downbeat[src_i - 1]) if src_i > 0 else False
            new_db[out_k] = bool(is_downbeat[src_i]) or prev_db
        if not np.any(new_db):
            new_db[::bpb] = True
        return new_t, new_db

    if abs(scale - 2.0) < 1e-6:
        out_t: list[float] = []
        out_db: list[bool] = []
        for i in range(n):
            out_t.append(float(beat_times[i]))
            out_db.append(bool(is_downbeat[i]))
            if i + 1 < n:
                mid = 0.5 * (float(beat_times[i]) + float(beat_times[i + 1]))
                if mid - float(beat_times[i]) > 0.04:
                    out_t.append(mid)
                    out_db.append(False)
        return np.asarray(out_t, dtype=np.float64), np.asarray(out_db, dtype=bool)

    return beat_times, is_downbeat


def sanitize_beat_grid(
    beats_raw: list[dict[str, Any]],
    audio_duration_sec: float,
) -> tuple[np.ndarray, np.ndarray]:
    """Returns sanitized `(beat_times, is_downbeat)` with folded 2x glitches and boundary pickup/outro padding."""
    valid = [b for b in beats_raw if "time" in b and 0.0 <= float(b["time"]) <= audio_duration_sec]
    valid.sort(key=lambda b: float(b["time"]))
    if len(valid) < 4:
        return np.array([], dtype=np.float64), np.array([], dtype=bool)

    raw_t = [float(b["time"]) for b in valid]
    raw_db = [bool(b.get("is_downbeat")) for b in valid]
    folded_t, folded_db = _fold_double_time_runs(raw_t, raw_db)
    clean_t, clean_db, med_dt = _fill_dead_beat_gaps(folded_t, folded_db)

    first_dt = (
        float(np.median(np.diff(clean_t[: min(12, len(clean_t))]))) if len(clean_t) > 2 else med_dt
    )
    last_dt = (
        float(np.median(np.diff(clean_t[max(0, len(clean_t) - 12) :])))
        if len(clean_t) > 2
        else med_dt
    )

    pre_t: list[float] = []
    pre_db: list[bool] = []
    cur = clean_t[0] - first_dt
    while cur >= -0.02 and len(pre_t) < 4:
        pre_t.append(max(0.0, cur))
        pre_db.append(False)
        cur -= first_dt
    pre_t.reverse()
    pre_db.reverse()
    if (not pre_t or pre_t[0] > 0.15) and clean_t[0] > 0.15:
        pre_t.insert(0, 0.0)
        pre_db.insert(0, False)

    post_t: list[float] = []
    post_db: list[bool] = []
    cur = clean_t[-1] + last_dt
    while cur <= audio_duration_sec + 0.05 and len(post_t) < 8:
        post_t.append(min(audio_duration_sec, cur))
        post_db.append(False)
        cur += last_dt
    if not post_t or audio_duration_sec - post_t[-1] > 0.15:
        post_t.append(audio_duration_sec)
        post_db.append(False)

    all_t = np.asarray(pre_t + clean_t + post_t, dtype=np.float64)
    all_db = np.asarray(pre_db + clean_db + post_db, dtype=bool)
    keep = np.concatenate([[True], np.diff(all_t) > 0.08])
    return all_t[keep], all_db[keep]


def _extract_log_cqt_chroma(
    y: np.ndarray,
    sr: int,
    hop: int,
    fmin_note: str,
    n_bins: int,
    tuning: float,
    log_scale: float,
) -> tuple[np.ndarray, np.ndarray]:
    """Computes log-compressed CQT folded to 12 pitch classes alongside normalized RMS activity."""
    import librosa

    cqt = np.abs(
        librosa.cqt(
            y=y.astype(np.float32),
            sr=sr,
            hop_length=hop,
            fmin=librosa.note_to_hz(fmin_note),
            n_bins=n_bins,
            bins_per_octave=12,
            tuning=tuning,
        )
    )
    log_cqt = np.log1p(log_scale * cqt)
    chroma = np.zeros((12, log_cqt.shape[1]), dtype=np.float32)
    base_pc = int(round(librosa.note_to_midi(fmin_note))) % 12
    for b in range(log_cqt.shape[0]):
        chroma[(b + base_pc) % 12] += log_cqt[b]
    rms = librosa.feature.rms(y=y.astype(np.float32), frame_length=hop * 2, hop_length=hop)[0]
    p85 = float(np.percentile(rms, 85)) if len(rms) else 1e-5
    act = np.clip(rms / max(p85, 1e-5), 0.0, 1.0).astype(np.float32)
    return chroma, act


def extract_multistem_sync_features(
    y_guitar: np.ndarray,
    y_bass: np.ndarray | None = None,
    y_rhythm: np.ndarray | None = None,
    sr: int = HSMM_SR,
    hop: int = HSMM_HOP,
    instrument: str = "guitar",
) -> dict[str, Any]:
    """Extracts 4 complementary distortion-proof feature streams (~43 Hz) with auto fine-tuning."""
    import librosa

    if len(y_guitar) < hop:
        return {
            "guitar_chroma": np.zeros((12, 1), dtype=np.float32),
            "bass_chroma": np.zeros((12, 1), dtype=np.float32),
            "onset_env": np.zeros(1, dtype=np.float32),
            "guitar_act": np.zeros(1, dtype=np.float32),
            "bass_act": np.zeros(1, dtype=np.float32),
            "tuning_cents": 0.0,
            "fps": sr / hop,
            "duration_sec": len(y_guitar) / sr,
        }

    is_bass = instrument == "bass"
    # Estimate fine fractional tuning on bass (cleanest fundamental) falling back to guitar
    y_tune_src = y_bass if (y_bass is not None and len(y_bass) > sr * 2) else y_guitar
    try:
        tuning = float(librosa.estimate_tuning(y=y_tune_src[: min(len(y_tune_src), sr * 120)], sr=sr))
    except Exception:
        tuning = 0.0

    if is_bass:
        # Cover 4-, 5-, and 6-string bass range (B0 = 30.87 Hz through A#4) cleanly
        y_bass_src = y_bass if (y_bass is not None and len(y_bass) >= hop) else y_guitar
        g_chr, g_act = _extract_log_cqt_chroma(y_bass_src, sr, hop, "B0", 48, tuning, 15.0)
        b_chr, b_act = g_chr.copy(), g_act.copy()
    else:
        g_chr, g_act = _extract_log_cqt_chroma(y_guitar, sr, hop, "E2", 60, tuning, 12.0)

        if y_bass is not None and len(y_bass) >= hop:
            b_chr, b_act = _extract_log_cqt_chroma(y_bass, sr, hop, "E1", 48, tuning, 15.0)
        else:
            b_chr, b_act = g_chr.copy(), g_act.copy()

    y_on_src = y_rhythm if (y_rhythm is not None and len(y_rhythm) >= hop) else y_guitar
    mel = librosa.feature.melspectrogram(
        y=y_on_src.astype(np.float32),
        sr=sr,
        n_fft=1024,
        hop_length=hop,
        n_mels=64,
        fmin=35 if is_bass else 80,
        fmax=2400 if is_bass else 6000,
    )
    mel_db = librosa.power_to_db(mel, ref=np.max)
    on_env = librosa.onset.onset_strength(
        S=mel_db, sr=sr, hop_length=hop, n_fft=ONSET_FFT, lag=ONSET_LAG, max_size=3,
    ).astype(np.float32)
    on_p95 = float(np.percentile(on_env, 95)) if len(on_env) else 1e-5
    on_env = np.clip(on_env / max(on_p95, 1e-5), 0.0, 1.0)

    n_frames = min(g_chr.shape[1], b_chr.shape[1], len(g_act), len(b_act), len(on_env))
    g_chr, b_chr = g_chr[:, :n_frames], b_chr[:, :n_frames]
    g_act, b_act, on_env = g_act[:n_frames], b_act[:n_frames], on_env[:n_frames]

    g_n = np.linalg.norm(g_chr, axis=0, keepdims=True)
    g_chr = np.where((g_n > 1e-6) & (g_act[None, :] > 0.10), g_chr / np.maximum(g_n, 1e-6), 0.0)
    b_n = np.linalg.norm(b_chr, axis=0, keepdims=True)
    b_chr = np.where((b_n > 1e-6) & (b_act[None, :] > 0.10), b_chr / np.maximum(b_n, 1e-6), 0.0)

    return {
        "guitar_chroma": g_chr.astype(np.float32),
        "bass_chroma": b_chr.astype(np.float32),
        "onset_env": on_env.astype(np.float32),
        "guitar_act": g_act.astype(np.float32),
        "bass_act": b_act.astype(np.float32),
        "tuning_cents": round(tuning * 100.0, 1),
        "fps": sr / hop,
        "duration_sec": len(y_guitar) / sr,
    }


def bar_duration_sec(bar: dict[str, Any], bpm: float) -> float:
    """The written BPM counts quarter notes, including in eighth-note meters."""
    try:
        raw_beats = float(bar.get("beats") or 4.0)
    except (TypeError, ValueError):
        raw_beats = 4.0
    beats = 4.0 if not math.isfinite(raw_beats) else max(0.5, min(128.0, raw_beats))
    try:
        raw_bpm = float(bpm)
    except (TypeError, ValueError):
        raw_bpm = 120.0
    safe_bpm = 120.0 if not math.isfinite(raw_bpm) else max(20.0, min(400.0, raw_bpm))
    unit = bar.get("beatType")
    return beats * (4 / unit if unit in (1, 2, 4, 8, 16, 32) else 1) * 60 / safe_bpm


def align_written_tempo(
    bars: list[dict[str, Any]],
    feats: dict[str, Any],
    grid: list[tuple[float, float]],
) -> tuple[list[tuple[float, float]], float] | None:
    """Try the score's tempo only if recorded attacks support it across the song.

    Align the first actual attack, so an unrecorded rest may start before zero.
    A single offset preserves written tempo changes, repeats and real lead-ins.
    """
    if len(bars) < 8 or len(feats["onset_env"]) < 4:
        return None
    onset_env = np.asarray(feats["onset_env"], dtype=np.float64)
    if not np.all(np.isfinite(onset_env)):
        return None
    boundaries = np.cumsum([0.0] + [bar_duration_sec(b, b["bpm"]) for b in bars])
    if not np.all(np.isfinite(boundaries)) or not 0.8 * feats["duration_sec"] <= boundaries[-1] <= 1.2 * feats["duration_sec"]:
        return None

    attacks = []
    grid_attacks = []
    for i, bar in enumerate(bars):
        steps = max(1, int(bar.get("stepsPerBar") or 8))
        for col in bar.get("columns", []):
            if not any(not n.get("tied") for n in col.get("notes") or []):
                continue
            fraction = max(0, min(steps - 1, int(col.get("stepInBar", 0)))) / steps
            attacks.append(boundaries[i] + fraction * (boundaries[i + 1] - boundaries[i]))
            if grid:
                start, end = grid[i]
                grid_attacks.append(start + fraction * (end - start))
    if len(attacks) < 32:
        return None

    fps = float(feats["fps"])
    if not math.isfinite(fps) or fps <= 0.0:
        return None
    envelope = gaussian_filter1d(onset_env, sigma=0.85)
    # onset_strength centers its spectrogram and measures change over ONSET_LAG frames.
    delay = ONSET_FFT // (2 * HSMM_HOP) + ONSET_LAG // 2
    first = min(attacks)
    raw_frames = (np.array(attacks, dtype=np.float64) - first) * fps
    if raw_frames.size == 0 or not np.all(np.isfinite(raw_frames)):
        return None
    frames = np.rint(raw_frames).astype(int)
    if frames.size == 0 or frames.min() < 0 or frames.max() >= len(envelope):
        return None
    scores = correlate(envelope, np.bincount(frames), mode="valid") / len(frames)
    peak = int(scores.argmax())
    # A regular pulse alone may produce equally good matches a beat or a bar apart.
    rivals = scores[np.abs(np.arange(len(scores)) - peak) > 0.12 * fps]
    if rivals.size and scores[peak] < rivals.max() + 0.01:
        return None

    aligned = frames + peak
    hits = envelope[aligned]
    if grid:
        previous = np.rint(np.asarray(grid_attacks) * fps).astype(int) + delay
        grid_hits = envelope[np.clip(previous, 0, len(envelope) - 1)]
    # Reject isolated coincidences and drift. Require a clear improvement in each
    # quarter of the recording, including both the opening and the last section.
    for quarter in np.array_split(np.arange(len(envelope)), 4):
        here = (aligned >= quarter[0]) & (aligned <= quarter[-1])
        if here.sum() < 8 or hits[here].mean() < envelope[quarter].mean() + 0.03:
            return None
        if grid and hits[here].mean() < grid_hits[here].mean() + 0.02:
            return None

    # Report the mean percentile of the matched attacks in the recorded envelope.
    confidence = float(np.searchsorted(np.sort(envelope), hits).mean() / len(envelope))
    boundaries += max(0, peak - delay) / fps - first
    return [(float(a), float(b)) for a, b in zip(boundaries, boundaries[1:])], confidence


def build_tab_bar_templates(
    bars: list[dict[str, Any]],
    sub_per_beat: int = 2,
) -> list[dict[str, Any]]:
    """Pre-renders each tab bar into distortion-aware guitar, bass-root, onset, and activity templates."""
    templates: list[dict[str, Any]] = []
    for bar in bars:
        try:
            raw_beats = float(bar.get("beats") or 4.0)
        except (TypeError, ValueError):
            raw_beats = 4.0
        beats = 4 if not math.isfinite(raw_beats) else max(1, min(128, int(round(raw_beats))))
        n_sub = beats * sub_per_beat
        try:
            raw_steps = float(bar.get("stepsPerBar") or 8)
        except (TypeError, ValueError):
            raw_steps = 8.0
        steps = 8 if not math.isfinite(raw_steps) else max(1, min(4096, int(raw_steps)))

        gc = np.zeros((12, n_sub), dtype=np.float32)
        bc = np.zeros((12, n_sub), dtype=np.float32)
        on = np.zeros(n_sub, dtype=np.float32)
        ac = np.zeros(n_sub, dtype=np.float32)

        for col in bar.get("columns", []):
            notes = col.get("notes") or []
            if not notes:
                continue
            step = max(0, int(col.get("stepInBar", 0)))
            s0 = min(n_sub - 1, int(round((step / steps) * n_sub)))
            low_midi = min(int(n.get("midiNote", 40)) for n in notes)
            if any(not n.get("tied") for n in notes):
                on[s0] = 1.0
            for nt in notes:
                midi = int(nt.get("midiNote", 40))
                dur_s = max(1.0, float(nt.get("durationSteps") or 1.0))
                s1 = max(s0 + 1, min(n_sub, int(round(((step + dur_s) / steps) * n_sub))))
                pc = midi % 12
                w = 0.75 if nt.get("tied") else 1.0
                gc[pc, s0:s1] += w
                gc[(pc + 7) % 12, s0:s1] += 0.32 * w
                gc[(pc + 4) % 12, s0:s1] += 0.10 * w
                ac[s0:s1] = 1.0
                if midi == low_midi:
                    bc[pc, s0:s1] += w
                    bc[(pc + 7) % 12, s0:s1] += 0.18 * w

        gn = np.linalg.norm(gc, axis=0, keepdims=True)
        gc = np.where(gn > 1e-6, gc / np.maximum(gn, 1e-6), 0.0)
        bn = np.linalg.norm(bc, axis=0, keepdims=True)
        bc = np.where(bn > 1e-6, bc / np.maximum(bn, 1e-6), 0.0)
        templates.append({"beats": beats, "S": n_sub, "gc": gc, "bc": bc, "on": on, "ac": ac})
    return templates


def pool_features_to_subbeats(
    feats: dict[str, Any],
    beat_times: np.ndarray,
    sub_per_beat: int = 2,
) -> dict[str, np.ndarray]:
    """Pools frame-level multi-stem audio features onto every sub-beat interval."""
    fps = float(feats["fps"])
    g_chr, b_chr = feats["guitar_chroma"], feats["bass_chroma"]
    on_env, g_act, b_act = feats["onset_env"], feats["guitar_act"], feats["bass_act"]
    n_frames = g_chr.shape[1]

    sub_times: list[float] = []
    for k in range(len(beat_times) - 1):
        t0, t1 = float(beat_times[k]), float(beat_times[k + 1])
        for s in range(sub_per_beat):
            sub_times.append(t0 + (s / sub_per_beat) * (t1 - t0))
    sub_times.append(float(beat_times[-1]))
    sub_t = np.asarray(sub_times, dtype=np.float64)
    n_slots = len(sub_t) - 1

    pg = np.zeros((12, n_slots), dtype=np.float32)
    pb = np.zeros((12, n_slots), dtype=np.float32)
    po = np.zeros(n_slots, dtype=np.float32)
    pa_g = np.zeros(n_slots, dtype=np.float32)
    pa_b = np.zeros(n_slots, dtype=np.float32)

    for j in range(n_slots):
        f0 = max(0, min(n_frames - 1, int(round(sub_t[j] * fps))))
        f1 = max(f0 + 1, min(n_frames, int(round(sub_t[j + 1] * fps))))
        f_on_end = max(f0 + 1, min(n_frames, f0 + max(2, int(round((f1 - f0) * 0.65)))))
        po[j] = float(np.max(on_env[f0:f_on_end]))
        pa_g[j] = float(np.mean(g_act[f0:f1]))
        pa_b[j] = float(np.mean(b_act[f0:f1]))

        sg = np.mean(g_chr[:, f0:f1], axis=1)
        gn = float(np.linalg.norm(sg))
        if gn > 1e-6 and pa_g[j] > 0.12:
            pg[:, j] = sg / gn

        sb = np.mean(b_chr[:, f0:f1], axis=1)
        bn = float(np.linalg.norm(sb))
        if bn > 1e-6 and pa_b[j] > 0.12:
            pb[:, j] = sb / bn

    return {"sub_times": sub_t, "gc": pg, "bc": pb, "on": po, "ga": pa_g, "ba": pa_b}
