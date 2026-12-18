"""Reference grids, inference and durable edits. All music is synthetic."""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import AppSettings
from app.engines.beat_grid import preview_beat_grid
from app.engines.beat_postprocess import build_beat_map
from app.engines.tab_extractor import (
    STANDARD_E_TUNING,
    ExtractionConfig,
    _compute_median_bpm,
    _resolve_bar_grids,
)
from app.engines.tab_extractor.beat_grid import build_sanitized_bar_grids
from app.engines.tab_extractor.fretboard_viterbi import assign_fretboard_viterbi
from app.engines.tab_extractor.tab_sync import _compute_tab_fingerprint, _load_beat_map_payload
from app.errors import JobBusyError
from app.main import create_app
from app.models import (
    BeatGrid,
    BeatGridRequest,
    BeatMap,
    BeatMapOverrides,
    BeatMapStatus,
    GridMeter,
    GridPulse,
    JobStatus,
    OutputFormat,
    SeparationMode,
)
from app.services.store import JobStore
from tests.test_beat_map import FakeBeatTracker
from tests.test_jobs_api import FakeStemSeparator, _make_mp3, _wait_until_terminal


def _reference(name: str) -> tuple[list[dict], float]:
    path = Path(__file__).parent / "fixtures" / f"{name}.jams"
    jams = json.loads(path.read_text())
    track = next(a for a in jams["annotations"] if a["namespace"] == "beat_position")
    return track["data"], jams["file_metadata"]["duration"]


def _detected(times: list[float], starts: list[int], duration: float) -> BeatMap:
    return build_beat_map(times, [times[i] for i in starts], duration, "test", "fake", "now")


def _pulses(beat_map: BeatMap) -> list[GridPulse]:
    return [
        GridPulse(time=b.time, source_time=b.time, downbeat=b.is_downbeat)
        for b in beat_map.beats
    ]


def _meter(time: float, groups: list[int], pulse: str = "group") -> GridMeter:
    return GridMeter(
        time=time, beats=sum(groups), unit=8, groups=tuple(groups),
        accents=tuple("accent" if i == 0 else "normal" for g in groups for i in range(g)),
        clicks="groups", pulse=pulse,
    )


def _preview(current: BeatMap, grid: BeatGrid, reanalyze: bool = False) -> BeatMap:
    result = preview_beat_grid(
        current, BeatGridRequest(revision=current.revision, grid=grid, reanalyze=reanalyze)
    )
    assert not result.conflicts
    return result.map


def _pinned_grid(detected: BeatMap, pins: set[int], *, cleared: bool = True) -> BeatGrid:
    pulses = tuple(
        pulse.model_copy(update={
            "pinned": i in pins,
            "downbeat": i in pins or (not cleared and pulse.downbeat),
        })
        for i, pulse in enumerate(_pulses(detected))
    )
    return BeatGrid(pulses=pulses, rebuild_bars=cleared)


def _example(detected: BeatMap, grid: BeatGrid, end: float | None = None) -> BeatMap:
    request = BeatGridRequest(
        revision=detected.revision, grid=grid, reanalyze=True,
        example_start=0 if end is not None else None, example_end=end,
    )
    result = preview_beat_grid(detected, request)
    assert not result.conflicts
    assert result.example_used == (end is not None)
    assert result.map.grid and not result.map.grid.rebuild_bars
    assert _preview(detected, result.map.grid) == result.map
    return result.map


def _starts(result: BeatMap) -> list[int]:
    return [i for i, beat in enumerate(result.beats) if beat.is_downbeat]


def test_clearing_barlines_retains_pulses_and_detector_evidence_in_draft() -> None:
    detected = _detected([i * .5 for i in range(438)], list(range(0, 438, 4)), 219)
    draft = _preview(detected, _pinned_grid(detected, set()))
    assert not _starts(draft)
    assert all(b.unmeasured and b.beats_per_bar == 4 for b in draft.beats)
    assert [b.time for b in draft.beats] == [b.time for b in detected.beats]
    assert draft.original_beats == detected.beats
    assert draft.grid and draft.grid.rebuild_bars
    assert _preview(draft, draft.grid) == draft
    pinned = _preview(draft, _pinned_grid(detected, {2, 6, 11}))
    assert _starts(pinned) == [2, 6, 11]
    assert [b.beats_per_bar for b in pinned.beats[2:11]] == [4] * 4 + [5] * 5
    assert all(b.unmeasured == (i < 2 or i >= 11) for i, b in enumerate(pinned.beats))


@pytest.mark.parametrize("cleared, end", [(False, 9), (True, 9), (True, None), (True, 7)])
def test_infer_mixed_phrase_from_pins_despite_dense_false_downbeats(cleared, end) -> None:
    detected = _detected([i * .5 for i in range(54)], list(range(0, 54, 2)), 27)
    pins = {0, 4, 9, 13}
    grid = _pinned_grid(detected, pins, cleared=cleared)
    # The 7 s endpoint cuts off the last bar after just one pulse.
    result = _example(detected, grid, end)
    assert _starts(result) == [0, 4, 9, 13, 18, 22, 27, 31, 36, 40, 45, 49]
    assert {i for i, p in enumerate(result.grid.pulses) if p.pinned} == pins
    assert [b.time for b in result.beats] == [b.time for b in detected.beats]
    assert result.original_beats == detected.beats
    assert not any(b.unmeasured for b in result.beats)


@pytest.mark.parametrize("edge", ["boundaries", "section_edges"])
def test_written_units_in_learned_pattern_stop_at_boundaries(edge: str) -> None:
    detected = _detected([i * .5 for i in range(54)], list(range(0, 54, 2)), 27)
    starts = [0, 4, 9, 13]
    meters = tuple(
        _meter(i * .5, [width], "unit").model_copy(update={"one_bar": True})
        for i, width in zip(starts, [4, 5, 4, 5], strict=True)
    )
    grid = _pinned_grid(detected, set(starts)).model_copy(update={edge: (18,), "meters": meters})
    result = _example(detected, grid, 9)
    assert _starts(result) == [0, 4, 9, 13, 18, 22, 27, 31, *range(36, 54, 2)]
    assert [b.beat_unit for b in result.beats] == [8] * 36 + [4] * 18
    assert result.grid.meters == meters
    saved = BeatMap.model_validate_json(result.model_dump_json())
    assert _preview(saved, saved.grid) == result


def test_written_phrase_fills_a_gap_without_moving_markers_or_losing_the_click() -> None:
    # Both five-eighth bars and the four-eighth bar have two physical markers.
    # Then two downbeats fall between markers. Only those starts should be added.
    steps = [0, 3, 5, 7, 9, 11, 14, 15, 25, 27, 28, 31, 33, 35, 37, 39, 42]
    times = [i / 4 for i in steps]
    detected = _detected([i / 4 for i in range(43)], [0, 5, 9, 14, 28, 33, 37], 11)
    grid = _pinned_grid(detected, {5, 14, 28})
    grid = grid.model_copy(update={"pulses": tuple(grid.pulses[i] for i in steps)})
    meters = tuple(
        _meter(times[i], groups, "unit").model_copy(update={"one_bar": True})
        for i, groups in [(0, [3, 2]), (2, [4]), (4, [2, 3]), (6, [3, 2])]
    )
    grid = grid.model_copy(update={"meters": meters})
    result = _example(detected, grid, 3.5)
    bars = [b for b in result.beats if b.is_downbeat]
    assert [(b.beats_per_bar, b.beat_unit) for b in bars[:9]] == [(5, 8), (4, 8), (5, 8)] * 3
    assert [b.time for b in bars[:10]] == [t / 4 for t in (0, 5, 9, 14, 19, 23, 28, 33, 37, 42)]
    assert [b.time for b in result.beats[:43]] == [i / 4 for i in range(43)]
    assert [b.beat_in_bar for b in result.beats if b.bar_index == 5 and b.group_start] == [1, 3]
    assert all(b.group_only for b in result.beats)
    assert result.original_beats == detected.beats
    assert result.grid is not None
    assert [(p.time, p.pinned) for p in result.grid.pulses if p.source_time is None] == [
        (4.75, False), (5.75, False),
    ]
    assert [p.time for p in result.grid.pulses if p.pinned] == [times[i] for i in (2, 6, 10)]
    assert [m.spans for m in result.grid.meters] == [(3, 2), (2, 2), (2, 3), (1, 4)]
    saved = BeatMap.model_validate_json(result.model_dump_json())
    assert _example(saved, saved.grid, 3.5) == result


def test_grouped_phrase_includes_a_single_marker_bar_and_respects_boundaries() -> None:
    times = [i / 4 for i in (0, 3, 5, 9, 11, 14, 17, 19, 23, 25, 28, 31, 33, 35, 37, 39)]
    detected = _detected(times, [0, 2, 3, 5, 7, 8, 10, 12, 14], 10)
    grid = _pinned_grid(detected, {0, 2, 3, 5})
    meters = tuple(
        _meter(times[i], groups).model_copy(update={"one_bar": True})
        for i, groups in [(0, [3, 2]), (2, [4]), (3, [2, 3])]
    )
    grid = grid.model_copy(update={"meters": meters, "section_edges": (7,)})
    result = _example(detected, grid, 3.5)
    assert [b.beats_per_bar for b in result.beats if b.is_downbeat][:6] == [5, 4, 5] * 2
    assert all(b.beat_unit == 4 for b in result.beats if b.time >= 7)
    assert [p.time for p in result.grid.pulses] == times


def test_steady_four_does_not_follow_isolated_offbeat_accents_but_can_change_meter() -> None:
    actual = [0, 4, 8, 12, 16, 19, 23, 27, 31, 35, 39]
    detected = _detected([i * .5 for i in range(42)], [*actual, 10], 21)
    grid = _pinned_grid(detected, {0, 4, 8})
    meters = tuple(
        _meter(i * .5, [4], "unit").model_copy(update={"one_bar": True, "unit": 4})
        for i in (0, 4)
    )
    result = _example(detected, grid.model_copy(update={"meters": meters}), 4)
    assert _starts(result) == actual
    assert [b.time for b in result.beats] == [b.time for b in detected.beats]


def test_fitted_bar_stops_at_the_cut_without_squeezing_in_extra_clicks() -> None:
    detected = _detected([i / 4 for i in range(30)], [0, 4, 8, 12, 16, 18, 22, 26], 7.5)
    grid = _pinned_grid(detected, {0, 4, 8})
    meters = tuple(
        _meter(i / 4, [4], "unit").model_copy(update={"one_bar": True}) for i in (0, 4)
    )
    result = _example(detected, grid.model_copy(update={
        "meters": meters, "boundaries": (4.5,),
    }), 2)
    assert [b.time for b in result.beats] == [b.time for b in detected.beats]
    assert result.beats[16].beats_per_bar == 2
    assert result.beats[18].beat_unit == 4


def test_fully_written_example_does_not_repeat_a_single_short_interruption() -> None:
    detected = _detected([i / 4 for i in range(42)], [0, 4, 8, 10, *range(14, 42, 4)], 10.5)
    grid = _pinned_grid(detected, {0, 4, 8, 10, 14})
    meters = tuple(
        _meter(i / 4, [width], "unit").model_copy(update={"one_bar": True})
        for i, width in [(0, 4), (4, 4), (8, 2), (10, 4)]
    )
    result = _example(detected, grid.model_copy(update={"meters": meters}), 3.5)
    assert _starts(result) == [0, 4, 8, 10, *range(14, 42, 4)]


def test_relearning_drops_old_inferred_units_on_shared_pulses() -> None:
    detected = _detected([i * .5 for i in range(36)], list(range(0, 36, 2)), 18)
    grid = _pinned_grid(detected, {0, 4, 8})
    meter = _meter(0, [4], "unit").model_copy(update={"one_bar": True})
    old = _example(detected, grid.model_copy(update={"meters": (meter,)}), 6)
    assert old.grid.pulses[12].inferred_unit == 8
    alternate = tuple(
        p.model_copy(update={"pinned": i in (0, 6), "downbeat": i in (0, 6) or i >= 12 and p.downbeat})
        for i, p in enumerate(old.grid.pulses)
    )
    revised = _example(old, BeatGrid(pulses=alternate), 6)
    assert _starts(revised) == [0, 6, 12, 18, 24, 30]
    assert all(p.inferred_unit is None for p in revised.grid.pulses)
    assert all(b.beat_unit == 4 for b in revised.beats)


@pytest.mark.parametrize("start, end", [(0, 3), (.5, 6), (0, 10)])
def test_report_skipped_loop_if_incomplete_unpinned_or_crossing_boundary(start, end) -> None:
    detected = _detected([i * .5 for i in range(24)], list(range(0, 24, 4)), 12)
    grid = _pinned_grid(detected, {0, 4, 8}).model_copy(update={"boundaries": (8,)})
    result = preview_beat_grid(detected, BeatGridRequest(
        revision=0, grid=grid, reanalyze=True, example_start=start, example_end=end,
    ))
    assert not result.conflicts and not result.example_used
    assert {0, 4, 8}.issubset(_starts(result.map))


def test_reliable_detector_can_change_meter_beyond_short_loop() -> None:
    starts = [0, 4, 8, 12, 15, 19, 23, 26, 30, 34, 38, 42, 46, 50, 54]
    detected = _detected([i * .5 for i in range(56)], starts, 28)
    result = _example(detected, _pinned_grid(detected, {0, 4, 8}), 6)
    assert _starts(result) == starts


def test_isolated_two_eighths_is_not_repeated_in_every_phrase() -> None:
    detected = _detected([i * .5 for i in range(54)], list(range(0, 54, 4)), 27)
    short = _meter(4, [2], "unit").model_copy(update={"one_bar": True})
    grid = _pinned_grid(detected, {0, 4, 8, 10}).model_copy(update={"meters": (short,)})
    result = _example(detected, grid, 7)
    assert _starts(result) == [0, 4, 8, *range(10, 54, 4)]
    assert [i for i, b in enumerate(result.beats) if b.beat_unit == 8] == [8, 9]


def test_one_bar_exceptions_restart_then_release_the_continuing_meter() -> None:
    detected = _detected([i * .5 for i in range(24)], list(range(0, 24, 4)), 12)
    meters = (
        _meter(0, [4], "unit").model_copy(update={"unit": 4}),
        _meter(2, [3], "unit").model_copy(update={"one_bar": True}),
        _meter(5.5, [2], "unit").model_copy(update={"one_bar": True}),
    )
    grid = BeatGrid(pulses=tuple(_pulses(detected)), meters=meters)
    result = _preview(detected, grid)
    assert _starts(result) == [0, 4, 7, 11, 13, 17, 21]
    assert [i for i, b in enumerate(result.beats) if b.beat_unit == 8] == [4, 5, 6, 11, 12]
    assert _preview(result, result.grid, True) == result
    restored = _preview(result, result.grid.model_copy(update={"meters": ()}))
    assert _starts(restored) == _starts(detected)
    cut = _preview(result, result.grid.model_copy(update={"boundaries": (3,), "meters": meters[:2]}))
    assert _starts(cut) == [0, 4, 8, 12, 16, 20]


def test_example_bounds_only_allowed_as_a_pair_for_preview_reanalysis() -> None:
    grid = BeatGrid(pulses=(GridPulse(time=0, downbeat=True), GridPulse(time=1, downbeat=False)))
    for reanalyze, start, end in [(False, 0, 1), (True, 1, 0), (True, 0, None), (True, None, 1)]:
        with pytest.raises(ValueError, match="ordered loop"):
            BeatGridRequest(
                revision=0, grid=grid, reanalyze=reanalyze, example_start=start, example_end=end
            )


def test_reanalysis_improves_held_out_mixed_meter_without_moving_pulses() -> None:
    reference, duration = _reference("mixed-meter")
    times = [row["time"] for row in reference]
    # Good pulse and bar lengths but every downbeat is a beat late.
    detected = _detected(times, [1, 5, 10, 12, 16, 21, 23, 27, 32], duration)
    pulses = _pulses(detected)
    pins = {0: True, 1: False, 4: True, 5: False, 9: True, 10: False}
    for i, downbeat in pins.items():
        pulses[i] = pulses[i].model_copy(update={"downbeat": downbeat, "pinned": True})
    result = _preview(detected, BeatGrid(pulses=tuple(pulses)), True)
    assert [b.time for b in result.beats] == times
    assert all(result.beats[i].is_downbeat == state for i, state in pins.items())

    def scores(beat_map: BeatMap) -> tuple[int, int]:
        barlines = meter = 0
        for i, (marker, row) in enumerate(zip(beat_map.beats, reference, strict=True)):
            if i in pins:
                continue
            value = row["value"]
            barlines += marker.is_downbeat == (value["position"] == 1)
            meter += (marker.beats_per_bar, marker.beat_unit) == (
                value["num_beats"], value["beat_units"]
            )
        return barlines, meter

    baseline = scores(detected)
    corrected = scores(result)
    assert corrected[0] > baseline[0] and corrected[1] > baseline[1]
    assert corrected == (len(times) - len(pins),) * 2
    assert result.grid and _preview(detected, result.grid) == result
    assert _preview(result, result.grid, True) == result


def test_local_phase_correction_preserves_correct_bars_and_short_measures() -> None:
    times = [i * .5 for i in range(40)]
    raw = [0, 4, 9, 13, 17, 21, 24, 28, 32, 34, 36, 38]
    detected = _detected(times, raw, 20)
    assert [i for i, b in enumerate(detected.beats) if b.is_downbeat] == raw
    pulses = _pulses(detected)
    for i in (8, 9, 12, 13):
        pulses[i] = pulses[i].model_copy(update={"pinned": True, "downbeat": i in (8, 12)})
    result = _preview(detected, BeatGrid(pulses=tuple(pulses)), True)
    assert [i for i, b in enumerate(result.beats) if b.is_downbeat] == [
        0, 4, 8, 12, 16, 20, 24, 28, 32, 34, 36, 38
    ]


def test_compound_pulses_expand_to_written_positions_and_round_trip() -> None:
    reference, duration = _reference("compound-meter")
    detected = _detected([0, .5, 1, 1.75, 2.25, 2.75, 3.5, 4.25, 5, 5.75], [0, 4, 8], duration)
    grid = BeatGrid(
        pulses=tuple(_pulses(detected)),
        meters=(_meter(0, [2, 2, 3]), _meter(3.5, [3, 3])),
    )
    result = _preview(detected, grid, True)
    for marker, row in zip(result.beats, reference, strict=True):
        value = row["value"]
        assert marker.time == pytest.approx(row["time"])
        assert marker.beat_in_bar == value["position"]
        assert marker.bar_index == value["measure"]
        assert marker.beats_per_bar == value["num_beats"]
        assert marker.beat_unit == value["beat_units"]
        assert marker.local_bpm == 240
        assert marker.group_only
        assert marker.group_start == (marker.accent == "accent")
    assert [b.time for b in result.beats if b.group_start] == [b.time for b in detected.beats]
    assert result.grid and len(result.grid.pulses) == len(detected.beats)
    assert _preview(detected, result.grid) == result
    assert _preview(result, result.grid.model_copy(update={"meters": ()})).grid == grid.model_copy(
        update={"meters": ()}
    )


def test_pickup_inserted_removed_and_nudged_pulses_survive_reanalysis() -> None:
    detected = _detected([i * 0.5 for i in range(18)], [2, 6, 10, 14], 9)
    pulses = _pulses(detected)
    del pulses[8]
    pulses[2] = pulses[2].model_copy(update={"time": 1.003, "pinned": True})
    pulses.insert(8, GridPulse(time=4.03, downbeat=False))
    pulses.insert(9, GridPulse(time=4.08, downbeat=False, pinned=True))
    result = _preview(detected, BeatGrid(pulses=tuple(pulses)), True)
    assert [b.time for b in result.beats] == [p.time for p in pulses]
    assert result.beats[2].is_downbeat
    assert not result.beats[0].is_downbeat and not result.beats[1].is_downbeat
    assert not result.beats[9].is_downbeat
    assert result.original_beats == detected.beats


def test_section_edges_and_boundaries_end_meter_without_leaking_phase() -> None:
    detected = _detected([i * 0.5 for i in range(32)], list(range(0, 32, 4)), 16)
    grid = BeatGrid(
        pulses=tuple(_pulses(detected)),
        meters=(_meter(0, [2, 2, 3], "unit"), _meter(8, [3, 3], "unit")),
        section_edges=(3.9,), boundaries=(12,),
    )
    result = _preview(detected, grid)
    assert [b.beat_unit for b in result.beats] == ([8] * 8 + [4] * 8) * 2
    assert result.beats[7].is_downbeat and result.beats[8].is_downbeat
    assert result.beats[22].is_downbeat and result.beats[24].is_downbeat
    assert result.beats[23].beat_in_bar == 2


def test_manual_two_beat_bars_are_not_merged_by_tab_extraction() -> None:
    detected = _detected([i * 0.5 for i in range(16)], [0, 4, 8, 12], 8)
    grid = BeatGrid(
        pulses=tuple(_pulses(detected)), meters=(_meter(2, [2], "unit"),), boundaries=(4,)
    )
    result = _preview(detected, grid)
    bars = build_sanitized_bar_grids(result.model_dump())
    assert [bar.beats for bar in bars] == [4, 2, 2, 4, 4]


@pytest.mark.parametrize("offset", [0, 1.75])
def test_tab_extraction_preserves_written_meter_and_quarter_note_tempo(offset: float) -> None:
    times = [i / 4 for i in range(14)] + [3.5, 4, 4.5, 5]
    detected = _detected(times, [0, 7, 14], 5.5)
    grid = BeatGrid(
        pulses=tuple(_pulses(detected)), meters=(_meter(0, [2, 2, 3], "unit"),), boundaries=(3.5,)
    )
    edited = _preview(detected, grid).model_dump()
    bars = _resolve_bar_grids(edited, 5.5 - offset, ExtractionConfig(start_sec=offset))
    extracted = assign_fretboard_viterbi((), bars, STANDARD_E_TUNING)
    written = [bar.to_frontend_dict() for bar in extracted]
    expected = [(7, 8), (7, 8), (4, 4)]
    assert [(b["beats"], b.get("beatType", 4)) for b in written] == (expected[1:] if offset else expected)
    assert "beatType" not in written[-1]
    assert all(b["bpm"] == 120 for b in written)
    assert _compute_median_bpm(bars, edited) == 120


def test_preview_save_conflict_revision_and_destructive_replacement(tmp_path: Path) -> None:
    settings = AppSettings(tmp_path / "songs", tmp_path / "models", tmp_path / "test.sqlite")
    store = JobStore(settings.database_path, settings.storage_dir)
    store.create_job("song", "song.wav", SeparationMode.ENSEMBLE, OutputFormat.WAV, False)
    store.update_job("song", status=JobStatus.COMPLETED)
    (store.job_dir("song") / "normalized.wav").write_bytes(b"fake detector")
    detected = _detected([i * 0.5 for i in range(12)], [0, 4, 8], 6)
    store.save_beat_map("song", detected)
    path = store.beat_map_path("song")
    initial = path.read_bytes()
    grid = BeatGrid(pulses=tuple(_pulses(detected)), meters=(_meter(0, [3, 3], "unit"),))
    url = "/api/jobs/song/beat-map"
    with TestClient(create_app(settings, FakeStemSeparator(), FakeBeatTracker())) as client:
        body = {"grid": grid.model_dump(mode="json"), "revision": 0}
        body["grid"]["pulses"][4]["pinned"] = True
        conflict = client.post(url + "/preview", json=body)
        assert conflict.status_code == 200 and conflict.json()["conflicts"]
        assert client.put(url, json=body).status_code == 422
        body["grid"]["pulses"][4]["pinned"] = False
        preview = client.post(url + "/preview", json={**body, "reanalyze": True}).json()
        assert not preview["conflicts"]
        assert client.put(url, json={**body, "reanalyze": True}).status_code == 422
        assert path.read_bytes() == initial
        body["grid"] = preview["map"]["grid"]
        saved = client.put(url, json=body)
        assert saved.status_code == 200
        assert saved.json() == {**preview["map"], "revision": 1}
        assert client.get(url).json() == saved.json()
        assert client.get("/api/jobs/song").json()["dominant_beat_unit"] == 8
        assert client.put(url, json=body).status_code == 409
        assert client.patch(url, json={"downbeat_shift": 1}).status_code == 409
        assert client.post(url + "?force=true").status_code == 409
        assert client.post(url + "?force=true&replace_revision=0").status_code == 409
        assert client.get(url).json() == saved.json()

        _, _, _, revision, edited = _load_beat_map_payload(path.parent)
        assert revision == 1 and edited
        assert _compute_tab_fingerprint([], 120, "rhythm", beat_count=12) != _compute_tab_fingerprint(
            [], 120, "rhythm", beat_count=12, beat_revision=revision
        )
        replacement = client.post(url + "?force=true&replace_revision=1").json()
        assert replacement["grid"] is None and replacement["revision"] == 2


@pytest.mark.parametrize("query", ["", "?force=true"])
def test_detection_recovers_unreadable_map_and_keeps_original_bytes(tmp_path: Path, query: str) -> None:
    settings = AppSettings(tmp_path / "songs", tmp_path / "models", tmp_path / "test.sqlite")
    store = JobStore(settings.database_path, settings.storage_dir)
    store.create_job("song", "song.wav", SeparationMode.ENSEMBLE, OutputFormat.WAV, False)
    store.update_job("song", status=JobStatus.COMPLETED)
    (store.job_dir("song") / "normalized.wav").write_bytes(b"fake detector")
    path = store.beat_map_path("song")
    broken = b'{"grid":{"pulses":['
    path.write_bytes(broken)
    url = "/api/jobs/song/beat-map"
    with TestClient(create_app(settings, FakeStemSeparator(), FakeBeatTracker())) as client:
        assert client.get(url).status_code == 422
        assert path.read_bytes() == broken
        response = client.post(url + query)
        assert response.status_code == 200
        assert response.json() == client.get(url).json()
        assert store.load_beat_map("song").beats
        assert [p.read_bytes() for p in path.parent.glob("beat_map.invalid-*.json")] == [broken]


@pytest.mark.parametrize("interrupted", [False, True])
def test_edited_grid_survives_reseparation(tmp_path: Path, interrupted: bool) -> None:
    settings = AppSettings(tmp_path / "songs", tmp_path / "models", tmp_path / "test.sqlite")
    with TestClient(create_app(settings, FakeStemSeparator(), FakeBeatTracker())) as client:
        song = _make_mp3(tmp_path / "song.mp3")
        with song.open("rb") as file:
            job = client.post("/api/jobs", files={"file": ("song.mp3", file, "audio/mpeg")})
        job_id = job.json()["id"]
        assert _wait_until_terminal(client, job_id)["status"] == "completed"
        url = f"/api/jobs/{job_id}/beat-map"
        detected = BeatMap.model_validate(client.get(url).json())
        grid = BeatGrid(pulses=tuple(_pulses(detected)), meters=(_meter(0.25, [2, 2, 3]),))
        saved = client.put(url, json={"grid": grid.model_dump(), "revision": 0})
        assert saved.status_code == 200
        if interrupted:
            store = JobStore(settings.database_path, settings.storage_dir)
            store.update_job(job_id, beat_map_status=BeatMapStatus.ANALYZING)
        assert client.post(
            f"/api/jobs/{job_id}/reseparate", json={"mode": "fast_6stem", "output_format": "wav"}
        ).status_code == 202
        completed = _wait_until_terminal(client, job_id)
        assert completed["status"] == "completed"
        assert completed["beat_map_status"] == "ready"
        assert client.get(url).json() == saved.json()


def test_stale_and_failed_writes_preserve_last_committed_grid(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = JobStore(tmp_path / "jobs.sqlite", tmp_path / "songs")
    store.create_job("song", "song.wav", SeparationMode.ENSEMBLE, OutputFormat.WAV, False)
    detected = _detected([0, 0.5, 1, 1.5], [0], 2)
    store.save_beat_map("song", detected)
    updated = detected.model_copy(update={"revision": 1, "overrides": BeatMapOverrides(offset_ms=10)})
    with pytest.raises(JobBusyError):
        store.save_beat_map("song", updated, expected_revision=99)
    with pytest.raises(JobBusyError):
        store.save_beat_map("song", updated)  # delayed initial detection

    def fail(*args, **kwargs):
        raise OSError("Disk full")

    monkeypatch.setattr(store, "update_job", fail)
    with pytest.raises(OSError):
        store.save_beat_map("song", updated, expected_revision=0)
    assert store.load_beat_map("song") == detected
