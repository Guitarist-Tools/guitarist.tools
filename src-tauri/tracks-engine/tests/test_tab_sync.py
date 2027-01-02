"""Unit tests for guitar-stem DTW tab-to-audio synchronization."""

from __future__ import annotations

from pathlib import Path
import json
import numpy as np
import pytest
import soundfile as sf

from app.engines.tab_extractor.tab_sync import (
    SYNC_SR,
    _bars_in_playback_order,
    _compute_tab_fingerprint,
    align_beat_synchronous_dtw,
    align_features_with_dtw,
    expand_tab_playback_order,
    extract_audio_sync_features,
    select_sync_audio_file,
    sync_tab_to_track_dir,
    synthesize_tab_sync_features,
)
from app.routes.jobs import TabExtractionRequest, TabSyncRequest
from app.engines.tab_extractor.tab_sync_features import (
    HSMM_SR,
    align_written_tempo,
    apply_beat_map_overrides,
    extract_multistem_sync_features,
    rescale_beat_grid,
    sanitize_beat_grid,
    split_mix_into_virtual_stems,
)
from app.engines.tab_extractor.tab_sync_hsmm import (
    align_bar_locked_hsmm,
    align_measure_anchored_hsmm,
)


def _synth_guitar_riff(
    note_sequence: list[tuple[int, float]],
    sr: int = SYNC_SR,
    lead_silence_sec: float = 0.0,
    tail_silence_sec: float = 0.0,
) -> np.ndarray:
    """Synthesize a clean harmonic guitar-like test signal with known bar start times."""
    chunks: list[np.ndarray] = []
    if lead_silence_sec > 0:
        chunks.append(np.zeros(int(lead_silence_sec * sr), dtype=np.float32))
    for midi, dur_sec in note_sequence:
        n_samples = max(1, int(dur_sec * sr))
        t = np.arange(n_samples, dtype=np.float32) / sr
        f0 = 440.0 * (2.0 ** ((midi - 69) / 12.0))
        env = np.exp(-2.5 * t) * np.minimum(1.0, t / 0.01)
        sig = (
            0.7 * np.sin(2.0 * np.pi * f0 * t)
            + 0.35 * np.sin(2.0 * np.pi * f0 * 2.0 * t)
            + 0.20 * np.sin(2.0 * np.pi * f0 * 3.0 * t)
        ) * env
        chunks.append(sig.astype(np.float32))
    if tail_silence_sec > 0:
        chunks.append(np.zeros(int(tail_silence_sec * sr), dtype=np.float32))
    return np.concatenate(chunks)


def test_dtw_sync_finds_exact_intro_offset_and_tempo_shift() -> None:
    # 4 bars at 120 BPM (2.0s/bar): E2, G2, A2, B2 — but audio starts after 2.4s silence
    # and plays bars 3-4 slightly faster (~1.7s/bar).
    bars = [
        {
            "index": i,
            "stepsPerBar": 8,
            "beats": 4,
            "columns": [
                {"stepInBar": 0, "notes": [{"midiNote": midi, "durationSteps": 4}]},
                {"stepInBar": 4, "notes": [{"midiNote": midi + 7, "durationSteps": 4}]},
            ],
        }
        for i, midi in enumerate([40, 43, 45, 47])
    ]

    lead_in = 2.4
    audio = _synth_guitar_riff(
        [
            (40, 1.0),
            (47, 1.0),
            (43, 1.0),
            (50, 1.0),
            (45, 0.85),
            (52, 0.85),
            (47, 0.85),
            (54, 0.85),
        ],
        lead_silence_sec=lead_in,
        tail_silence_sec=1.5,
    )
    audio_dur = len(audio) / SYNC_SR

    audio_feats = extract_audio_sync_features(audio)
    tab_feats, bar_spans = synthesize_tab_sync_features(bars, default_bpm=120.0)
    timings, confidence = align_features_with_dtw(
        tab_feats, audio_feats, bar_spans, audio_duration_sec=audio_dur
    )

    assert len(timings) == 4
    assert confidence > 0.65
    # Bar 0 should lock near the 2.4s riff entrance (within ±0.25s)
    assert abs(timings[0].start_sec - lead_in) < 0.25
    # Bar 1 starts near 4.4s, Bar 2 near 6.4s, Bar 3 near 8.1s
    assert abs(timings[1].start_sec - 4.4) < 0.28
    assert abs(timings[2].start_sec - 6.4) < 0.30
    assert abs(timings[3].start_sec - 8.1) < 0.32
    # Strict monotonic ordering
    for i in range(1, len(timings)):
        assert timings[i].start_sec > timings[i - 1].start_sec


def test_beat_synchronous_dtw_locks_bars_to_real_beats_even_with_wrong_tab_bpm() -> None:
    # Real song is 150 BPM (0.40s/beat = 1.60s/bar) starting after a 4-beat (1.6s) drum intro.
    # Tab metadata falsely claims 120 BPM, yet beat-sync DTW locks straight onto beat 4 (1.60s)!
    bars = [
        {
            "index": i,
            "stepsPerBar": 8,
            "beats": 4,
            "bpm": 120,
            "columns": [
                {"stepInBar": 0, "notes": [{"midiNote": midi, "durationSteps": 4}]},
                {"stepInBar": 4, "notes": [{"midiNote": midi + 5, "durationSteps": 4}]},
            ],
        }
        for i, midi in enumerate([40, 43, 45, 48])
    ]
    beat_dur = 0.40
    audio = _synth_guitar_riff(
        [
            (40, 0.8),
            (45, 0.8),
            (43, 0.8),
            (48, 0.8),
            (45, 0.8),
            (50, 0.8),
            (48, 0.8),
            (53, 0.8),
        ],
        lead_silence_sec=4 * beat_dur,
        tail_silence_sec=4 * beat_dur,
    )
    audio_dur = len(audio) / SYNC_SR
    beat_times = [round(k * beat_dur, 4) for k in range(25)]
    audio_feats = extract_audio_sync_features(audio)

    timings, confidence = align_beat_synchronous_dtw(
        bars=bars,
        audio_features=audio_feats,
        beat_times=beat_times,
        audio_duration_sec=audio_dur,
    )

    assert len(timings) == 4
    assert confidence > 0.70
    assert abs(timings[0].start_sec - 1.60) < 0.22
    assert abs(timings[1].start_sec - 3.20) < 0.22
    assert abs(timings[2].start_sec - 4.80) < 0.22
    assert abs(timings[3].start_sec - 6.40) < 0.22


def test_sanitize_beat_grid_folds_phantom_double_time_without_harming_real_tempo() -> None:
    # 8 normal beats at 150 BPM (0.40s) + 8 phantom double-time beats at 300 BPM (0.20s) + 4 real 200 BPM beats (0.30s)
    beats: list[dict[str, object]] = []
    t = 0.40
    for i in range(8):
        beats.append({"time": round(t, 3), "is_downbeat": i % 4 == 0})
        t += 0.40
    for _ in range(8):
        beats.append({"time": round(t, 3), "is_downbeat": False})
        t += 0.20
    for i in range(4):
        beats.append({"time": round(t, 3), "is_downbeat": i % 4 == 0})
        t += 0.30

    clean_t, _ = sanitize_beat_grid(beats, audio_duration_sec=t + 0.5)
    # Phantom 0.20s intervals should be folded back to ~0.40s while real 0.30s (200 BPM) intervals remain intact!
    interior = clean_t[(clean_t >= 0.40) & (clean_t <= t - 0.1)]
    ibis = np.diff(interior)
    assert float(np.min(ibis)) >= 0.28
    assert any(abs(dt - 0.30) < 0.03 for dt in ibis)


def test_multistem_bar_locked_hsmm_locks_under_heavy_fuzz_and_eb_detuning() -> None:
    # 6-bar riff written in Standard E (E2, G2, A2, B2, C3, D3), recorded in Eb (-1 semitone)
    # through heavy +20 dB hard-clipping fuzz distortion after a 4-beat (1.60s) intro!
    roots = [40, 43, 45, 47, 48, 50]
    bars = [
        {
            "index": i,
            "stepsPerBar": 8,
            "beats": 4,
            "columns": [
                {"stepInBar": 0, "notes": [{"midiNote": m, "durationSteps": 4}, {"midiNote": m + 7, "durationSteps": 4}]},
                {"stepInBar": 4, "notes": [{"midiNote": m, "durationSteps": 4}, {"midiNote": m + 7, "durationSteps": 4}]},
            ],
        }
        for i, m in enumerate(roots)
    ]
    beat_dur = 0.40
    # Synthesize Eb (-1 semitone!) clean bass + heavily fuzzed (+20 dB hard-clipped) guitar!
    bass_seq = [(m - 1 - 12, 1.60) for m in roots]
    y_bass = _synth_guitar_riff(bass_seq, sr=HSMM_SR, lead_silence_sec=4 * beat_dur, tail_silence_sec=4 * beat_dur)
    guitar_seq = [(m - 1, 0.80) for m in roots for _ in range(2)]
    y_g_clean = _synth_guitar_riff(guitar_seq, sr=HSMM_SR, lead_silence_sec=4 * beat_dur, tail_silence_sec=4 * beat_dur)
    y_guitar = np.clip(np.tanh(12.0 * y_g_clean), -0.85, 0.85).astype(np.float32)

    feats = extract_multistem_sync_features(y_guitar, y_bass, y_guitar, sr=HSMM_SR)
    raw_beats = [{"time": round(k * beat_dur, 4), "is_downbeat": k % 4 == 0} for k in range(34)]
    bt, is_db = sanitize_beat_grid(raw_beats, feats["duration_sec"])
    timings, conf, shift = align_bar_locked_hsmm(bars, feats, bt, is_db, use_bass=True)

    assert len(timings) == 6
    assert shift == -1
    assert conf > 0.55
    assert abs(timings[0][0] - 1.60) < 0.05
    assert abs(timings[5][0] - (1.60 + 5 * 1.60)) < 0.05

    # Also verify single-mix virtual stem splitter produces valid finite waveforms
    vg, vb, vr = split_mix_into_virtual_stems((y_guitar + y_bass).astype(np.float32), sr=HSMM_SR)
    assert len(vg) == len(vb) == len(vr) == len(y_guitar)
    assert np.all(np.isfinite(vb))


def _build_synthetic_features_for_bars(
    roots: list[int],
    bar_duration_sec: float,
    lead_silence_sec: float,
    tail_silence_sec: float,
    fps: float = 40.0,
) -> dict[str, object]:
    """Builds exact ground-truth multi-stem chroma/onset/activity frames without requiring librosa."""
    total_dur = lead_silence_sec + len(roots) * bar_duration_sec + tail_silence_sec
    n_frames = max(4, int(round(total_dur * fps)))
    gc = np.zeros((12, n_frames), dtype=np.float32)
    bc = np.zeros((12, n_frames), dtype=np.float32)
    on = np.zeros(n_frames, dtype=np.float32)
    ga = np.zeros(n_frames, dtype=np.float32)
    ba = np.zeros(n_frames, dtype=np.float32)

    for idx, midi in enumerate(roots):
        t0 = lead_silence_sec + idx * bar_duration_sec
        t1 = t0 + bar_duration_sec
        f0 = max(0, min(n_frames - 1, int(round(t0 * fps))))
        f1 = max(f0 + 1, min(n_frames, int(round(t1 * fps))))
        pc = midi % 12
        gc[pc, f0:f1] = 1.0
        gc[(pc + 7) % 12, f0:f1] = 0.32
        bc[pc, f0:f1] = 1.0
        ga[f0:f1] = 1.0
        ba[f0:f1] = 1.0
        on[f0] = 1.0

    gn = np.linalg.norm(gc, axis=0, keepdims=True)
    gc = np.where(gn > 1e-6, gc / np.maximum(gn, 1e-6), 0.0)
    bn = np.linalg.norm(bc, axis=0, keepdims=True)
    bc = np.where(bn > 1e-6, bc / np.maximum(bn, 1e-6), 0.0)
    return {
        "guitar_chroma": gc,
        "bass_chroma": bc,
        "onset_env": on,
        "guitar_act": ga,
        "bass_act": ba,
        "fps": fps,
        "duration_sec": total_dur,
    }


@pytest.mark.parametrize("beats,unit,step,tail", [(4, 4, 0.5, 0), (7, 8, 0.25, 1)])
def test_edited_grid_covers_last_written_beat(
    tmp_path: Path, beats: int, unit: int, step: float, tail: float,
) -> None:
    roots = [40, 43, 45, 47]
    bar_sec = beats * step
    audio = _synth_guitar_riff([(m, bar_sec) for m in roots], sr=HSMM_SR, tail_silence_sec=tail)
    sf.write(tmp_path / "guitar.wav", audio, HSMM_SR)
    markers = [
        {"time": i * step, "is_downbeat": i % beats == 0, "beat_unit": unit}
        for i in range(len(roots) * beats)
    ]
    (tmp_path / "beat_map.json").write_text(json.dumps({
        "grid": {"pulses": markers}, "revision": 1, "beats": markers, "dominant_beats_per_bar": beats,
    }))
    bars = [
        {
            "beats": beats, "beatType": unit, "stepsPerBar": beats,
            "columns": [{"stepInBar": 0, "notes": [{"midiNote": m, "durationSteps": beats}]}],
        }
        for m in roots
    ]
    result = sync_tab_to_track_dir(tmp_path, bars)
    assert [(b.start_sec, b.end_sec) for b in result.bars] == [
        (i * bar_sec, (i + 1) * bar_sec) for i in range(len(roots))
    ]
    assert result.alignment_mode == "measure_locked"
    assert result.song_measures_count == len(roots)


def test_beat_free_tab_fallback_uses_quarter_note_bpm_for_mixed_meters() -> None:
    _, spans = synthesize_tab_sync_features(
        [{"beats": 4}, {"beats": 7, "beatType": 8}], default_bpm=120, fps=40
    )
    assert spans == [(0, 80), (80, 150)]


def test_apply_beat_map_overrides_and_rescale_beat_grid() -> None:
    raw = [{"time": k * 0.5, "is_downbeat": k % 4 == 0} for k in range(16)]
    shifted = apply_beat_map_overrides(
        raw,
        {"offset_ms": 50.0, "downbeat_shift": 1, "tempo_multiplier": 1.0},
        dominant_beats_per_bar=4,
    )
    assert abs(shifted[0]["time"] - 0.05) < 1e-6
    assert shifted[0]["is_downbeat"] is False
    assert shifted[1]["is_downbeat"] is True

    halved = apply_beat_map_overrides(raw, {"tempo_multiplier": 0.5}, dominant_beats_per_bar=4)
    assert len(halved) == 8
    assert abs(halved[1]["time"] - 1.0) < 1e-6

    doubled = apply_beat_map_overrides(raw, {"tempo_multiplier": 2.0}, dominant_beats_per_bar=4)
    assert len(doubled) == 31
    assert abs(doubled[1]["time"] - 0.25) < 1e-6

    bt = np.array([k * 0.5 for k in range(16)], dtype=np.float64)
    db = np.array([k % 4 == 0 for k in range(16)], dtype=bool)
    bt_half, db_half = rescale_beat_grid(bt, db, 0.5, dominant_beats_per_bar=4)
    assert len(bt_half) == 8
    assert bool(db_half[0]) is True
    bt_double, db_double = rescale_beat_grid(bt, db, 2.0, dominant_beats_per_bar=4)
    assert len(bt_double) == 31
    assert abs(float(bt_double[1]) - 0.25) < 1e-6


def test_expand_tab_playback_order_handles_repeats_and_voltas() -> None:
    bars = [
        {"index": 0, "repeatStart": True},
        {"index": 1, "volta": 1, "repeatEnd": 2},
        {"index": 2, "volta": 2},
        {"index": 3},
    ]
    assert expand_tab_playback_order(bars) == [0, 1, 0, 2, 3]


def test_playback_order_preserves_multi_bar_endings_and_repeated_tempos() -> None:
    bars = [
        {"repeatStart": True}, {"bpm": 95}, {"volta": 1}, {"volta": 1, "repeatEnd": 2},
        {"volta": 2}, {"volta": 2}, {"repeatStart": True}, {"repeatEnd": 2},
    ]
    order = expand_tab_playback_order(bars)
    assert order == [0, 1, 2, 3, 0, 1, 4, 5, 6, 7, 6, 7]
    played = _bars_in_playback_order(bars, order, 110)
    assert [b["bpm"] for b in played[:6]] == [110, 95, 95, 95, 110, 95]
    assert "bpm" not in bars[0]
    assert expand_tab_playback_order([
        {}, {"roadmap": "segno"}, {"roadmap": "to-coda"}, {"roadmap": "ds-al-coda"},
        {}, {"roadmap": "coda"}, {},
    ]) == [0, 1, 2, 3, 1, 2, 5, 6]


@pytest.mark.parametrize("use_grid", [True, False])
def test_each_played_bar_keeps_a_timing_through_cache_reload(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, use_grid: bool,
) -> None:
    import librosa

    bars = [
        {"stepsPerBar": 4, "columns": [{"stepInBar": 0, "notes": [{"midiNote": m, "durationSteps": 4}]}]}
        for m in (42, 48, 47, 53, 50)
    ]
    bars[1]["repeatStart"] = True
    bars[2].update(volta=1, repeatEnd=2)
    bars[3]["volta"] = 2
    order = [0, 1, 2, 1, 3, 4]
    audio = _synth_guitar_riff([(m, 2.0) for m in (42, 48, 47, 48, 53, 50)])
    sf.write(tmp_path / "guitar.wav", audio, HSMM_SR)
    if use_grid:
        beats = [{"time": i / 2, "is_downbeat": i % 4 == 0} for i in range(25)]
        (tmp_path / "beat_map.json").write_text(json.dumps({"beats": beats}))
    else:
        monkeypatch.setattr(librosa.beat, "beat_track", lambda **_: (0, np.array([])))

    result = sync_tab_to_track_dir(tmp_path, bars)
    assert result.alignment_mode == ("measure_locked" if use_grid else "chroma_dtw")
    assert result.tab_bars_count == len(order)
    assert [t.bar_index for t in result.bars] == order
    assert [t.start_sec for t in result.bars] == pytest.approx(np.arange(6) * 2, abs=0.12)
    assert result.bars[-1].end_sec == pytest.approx(12.0, abs=0.08)
    assert all(a.end_sec == b.start_sec for a, b in zip(result.bars, result.bars[1:]))

    monkeypatch.setattr(librosa, "load", lambda *a, **kw: pytest.fail("expected cache hit"))
    assert sync_tab_to_track_dir(tmp_path, bars).to_dict() == result.to_dict()


def test_sync_fingerprint_covers_interior_repeat_and_same_size_beat_edits() -> None:
    bars = [{} for _ in range(8)]
    beats = [{"time": 0.0}, {"time": 0.5}, {"time": 1.0}]

    def fingerprint() -> str:
        return _compute_tab_fingerprint(bars, 120, "rhythm", beat_map=beats)

    before = fingerprint()
    bars[2]["repeatStart"] = True
    after = fingerprint()
    assert after != before
    beats[1]["time"] = 0.48
    assert fingerprint() != after


@pytest.mark.parametrize("entry", [0, 0.05, 1.15, 3.3])
def test_onsets_recover_tempo_with_partial_rest_or_real_lead_in(tmp_path: Path, entry: float) -> None:
    # One written bar of rest before the first attack. The recording can begin
    # during this rest, or include additional silence before the score starts.
    rng = np.random.default_rng(19)
    bars = [{"stepsPerBar": 16, "columns": []}]
    y = np.zeros(int((entry + 25) * HSMM_SR), dtype=np.float32)
    for i in range(12):
        cols = []
        for step in [0, *sorted(rng.choice(np.arange(1, 16), 5, replace=False))]:
            midi = int(rng.integers(43, 61))
            cols.append({"stepInBar": int(step), "notes": [{"midiNote": midi, "durationSteps": 1}]})
            start = round((entry + 2 * i + step / 8) * HSMM_SR)
            tone = _synth_guitar_riff([(midi, 0.12)])
            y[start:start + len(tone)] = tone * np.linspace(1, 0, len(tone)) ** 2
        bars.append({"stepsPerBar": 16, "columns": cols})
    sf.write(tmp_path / "guitar.wav", y, HSMM_SR)
    beats = [
        {"time": float(t), "is_downbeat": i % 2 == 0}
        for i, t in enumerate(np.arange(0.01, len(y) / HSMM_SR, 0.405))
    ]
    beat_file = tmp_path / "beat_map.json"
    beat_file.write_text(json.dumps({"beats": beats}))
    result = sync_tab_to_track_dir(tmp_path, bars)
    assert result.alignment_mode == "tempo_onsets"
    assert result.offset_sec == pytest.approx(max(0, entry - 2), abs=0.05)
    assert result.bars[0].start_sec == pytest.approx(entry - 2, abs=0.05)
    assert result.bars[1].start_sec == pytest.approx(entry, abs=0.05)
    assert result.bars[-1].end_sec == pytest.approx(entry + 24, abs=0.05)

    if entry == 0:
        assert result.bars[0].end_sec == result.bars[1].start_sec == 0
    overrides = {"grid": {"pulses": beats}} if entry < 1 else {"overrides": {"offset_ms": 50}}
    beat_file.write_text(json.dumps({"beats": beats, **overrides}))
    assert sync_tab_to_track_dir(tmp_path, bars).alignment_mode != "tempo_onsets"


def test_written_tempo_rejects_ambiguous_pulses_and_an_opening_only_match() -> None:
    bars = [
        {"bpm": 120, "stepsPerBar": 4, "columns": [
            {"stepInBar": step, "notes": [{"midiNote": 40}]} for step in range(4)
        ]}
        for _ in range(12)
    ]
    onsets = np.zeros(26 * 40)
    onsets[3::20] = 1.0
    feats = {"duration_sec": 26, "fps": 40, "onset_env": onsets}
    assert align_written_tempo(bars, feats, []) is None
    onsets[10 * 40:] = 0.0
    assert align_written_tempo(bars, feats, []) is None


def test_measure_anchored_hsmm_locks_exact_measures_and_handles_double_time_beats() -> None:
    roots = [40, 43, 45, 47, 48, 50, 52, 47]
    bars = [
        {
            "index": i,
            "stepsPerBar": 8,
            "beats": 4,
            "columns": [{"stepInBar": 0, "notes": [{"midiNote": m, "durationSteps": 8}]}],
        }
        for i, m in enumerate(roots)
    ]
    # True bar duration is 2.0s (0.5s/beat), after 1 bar (2.0s) intro.
    # Beat tracker ran double-time (0.25s/beat, 8 beats per tab measure)!
    feats = _build_synthetic_features_for_bars(roots, bar_duration_sec=2.0, lead_silence_sec=2.0, tail_silence_sec=2.0)
    double_time_beats = np.array([k * 0.25 for k in range(81)], dtype=np.float64)
    double_time_db = np.array([k % 8 == 0 for k in range(81)], dtype=bool)

    outcome = align_measure_anchored_hsmm(
        bars=bars,
        feats=feats,
        beat_times=double_time_beats,
        is_downbeat=double_time_db,
        use_bass=True,
        try_semitone_shifts=(0,),
        try_grid_scales=True,
    )
    assert len(outcome.timings) == len(roots)
    assert outcome.beat_grid_scale == 0.5
    assert outcome.alignment_mode == "measure_locked"
    assert outcome.confidence > 0.85
    assert abs(outcome.timings[0][0] - 2.0) < 0.02
    assert abs(outcome.timings[-1][1] - 18.0) < 0.02


def test_bass_tab_sync_anchors_on_bass_stem_and_aligns_low_register_riff(tmp_path: Path) -> None:
    stems_dir = tmp_path / "stems"
    stems_dir.mkdir(parents=True)

    # 4-bar 4-string bass riff: E1 (28), G1 (31), A1 (33), B1 (35) at 150 BPM (1.60s/bar) after 1.60s intro
    bass_roots = [28, 31, 33, 35]
    beat_dur = 0.40
    bass_seq = [(m, 0.80) for m in bass_roots for _ in range(2)]
    y_bass = _synth_guitar_riff(
        bass_seq, sr=HSMM_SR, lead_silence_sec=4 * beat_dur, tail_silence_sec=4 * beat_dur
    )
    # Write unrelated silence to guitar.wav to prove bass sync truly anchors on bass.wav!
    sf.write(str(stems_dir / "bass.wav"), y_bass, HSMM_SR)
    sf.write(str(stems_dir / "guitar.wav"), np.zeros_like(y_bass), HSMM_SR)

    stem_bass, _ = select_sync_audio_file(tmp_path, preferred_role="bass", instrument="bass")
    assert stem_bass == "bass"
    stem_guitar, _ = select_sync_audio_file(tmp_path, preferred_role="rhythm", instrument="guitar")
    assert stem_guitar == "guitar"

    beats = [
        {"time": round(k * beat_dur, 4), "is_downbeat": k % 4 == 0}
        for k in range(25)
    ]
    (tmp_path / "beat_map.json").write_text(
        json.dumps({"dominant_beats_per_bar": 4, "beats": beats}),
        encoding="utf-8",
    )

    bars = [
        {
            "index": i,
            "stepsPerBar": 8,
            "beats": 4,
            "columns": [
                {"stepInBar": 0, "notes": [{"midiNote": m, "durationSteps": 4}]},
                {"stepInBar": 4, "notes": [{"midiNote": m, "durationSteps": 4}]},
            ],
        }
        for i, m in enumerate(bass_roots)
    ]

    result = sync_tab_to_track_dir(
        track_dir=tmp_path,
        bars=bars,
        default_bpm=150.0,
        preferred_role="bass",
        instrument="bass",
    )
    assert result.stem_used == "bass"
    assert result.strategy == "bass_bar_hsmm"
    assert len(result.bars) == 4
    assert result.confidence > 0.65
    assert abs(result.bars[0].start_sec - 1.60) < 0.08
    assert abs(result.bars[3].start_sec - (1.60 + 3 * 1.60)) < 0.08

    # Verify cache isolation: syncing identical bars for guitar writes a separate fingerprint entry
    guitar_result = sync_tab_to_track_dir(
        track_dir=tmp_path,
        bars=bars,
        default_bpm=150.0,
        preferred_role="rhythm",
        instrument="guitar",
    )
    cache_entries = json.loads((tmp_path / "tab_sync_cache.json").read_text(encoding="utf-8"))
    assert len(cache_entries) == 2
    assert guitar_result.stem_used == "guitar+bass"

    # Verify single-mix virtual bass split (no stems/ dir, only normalized.wav)
    mix_dir = tmp_path / "single_mix"
    mix_dir.mkdir()
    sf.write(str(mix_dir / "normalized.wav"), y_bass, HSMM_SR)
    (mix_dir / "beat_map.json").write_text(
        json.dumps({"dominant_beats_per_bar": 4, "beats": beats}),
        encoding="utf-8",
    )
    mix_result = sync_tab_to_track_dir(
        track_dir=mix_dir,
        bars=bars,
        default_bpm=150.0,
        preferred_role="bass",
        instrument="bass",
    )
    assert mix_result.strategy == "single_mix_bass_hsmm"
    assert mix_result.stem_used == "normalized (virtual bass)"
    assert len(mix_result.bars) == 4

    # Verify beat-free fallback DTW path for bass (`bass_chroma_dtw`) on a short clip with < 8 beats
    short_dir = tmp_path / "short_bass"
    (short_dir / "stems").mkdir(parents=True)
    short_bass = _synth_guitar_riff([(28, 0.5), (33, 0.5)], sr=HSMM_SR)
    sf.write(str(short_dir / "stems" / "bass.wav"), short_bass, HSMM_SR)
    short_bars = [
        {
            "index": 0,
            "stepsPerBar": 8,
            "beats": 4,
            "columns": [
                {"stepInBar": 0, "notes": [{"midiNote": 28, "durationSteps": 4}]},
                {"stepInBar": 4, "notes": [{"midiNote": 33, "durationSteps": 4}]},
            ],
        }
    ]
    dtw_result = sync_tab_to_track_dir(
        track_dir=short_dir,
        bars=short_bars,
        default_bpm=120.0,
        preferred_role="bass",
        instrument="bass",
    )
    assert dtw_result.strategy == "bass_chroma_dtw"
    assert dtw_result.stem_used == "bass"
    assert len(dtw_result.bars) == 1

    # Verify Pydantic request schemas default safely to guitar and accept bass
    assert TabExtractionRequest().instrument == "guitar"
    assert TabExtractionRequest(instrument="bass").instrument == "bass"
    assert TabSyncRequest(bars=[]).instrument == "guitar"
    assert TabSyncRequest(instrument="bass", bars=[]).instrument == "bass"


def test_sync_handles_empty_audio_and_malformed_bar_fields(tmp_path: Path) -> None:
    import math
    import pytest
    from pydantic import ValidationError
    from app.engines.tab_extractor.tab_sync import expand_tab_playback_order
    from app.engines.tab_extractor.tab_sync_features import bar_duration_sec

    empty_dir = tmp_path / "empty_audio"
    (empty_dir / "stems").mkdir(parents=True)
    sf.write(str(empty_dir / "stems" / "guitar.wav"), np.zeros(0, dtype=np.float32), HSMM_SR)
    res = sync_tab_to_track_dir(
        track_dir=empty_dir,
        bars=[{"index": 0, "stepsPerBar": 8, "beats": 4, "columns": []}],
        default_bpm=120.0,
    )
    assert res.strategy == "empty_audio"
    assert res.bars == ()

    # Malformed repeatEnd and huge/non-finite beats must never crash or OOM
    order = expand_tab_playback_order([
        {"index": 0, "repeatEnd": "invalid"},
        {"index": 1, "repeatEnd": float("nan")},
        {"index": 2, "repeatEnd": float("inf")},
    ])
    assert order == [0, 1, 2]
    assert math.isfinite(bar_duration_sec({"beats": 100_000_000, "beatType": 4}, 120.0))
    assert math.isfinite(bar_duration_sec({"beats": float("nan"), "beatType": 4}, float("inf")))

    with pytest.raises(ValidationError):
        TabSyncRequest(bpm=float("nan"), bars=[])
    with pytest.raises(ValidationError):
        TabSyncRequest(bars=[{} for _ in range(1025)])



