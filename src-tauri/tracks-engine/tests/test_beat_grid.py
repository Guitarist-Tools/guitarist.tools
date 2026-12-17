"""Reference grids, inference and durable edits. All music is synthetic."""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import AppSettings
from app.engines.beat_grid import preview_beat_grid
from app.engines.beat_postprocess import build_beat_map
from app.engines.tab_extractor.beat_grid import build_sanitized_bar_grids
from app.engines.tab_extractor.tab_sync import _compute_tab_fingerprint, _load_beat_map_payload
from app.errors import JobBusyError
from app.main import create_app
from app.models import (
    BeatGrid,
    BeatGridRequest,
    BeatMap,
    BeatMapOverrides,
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


def test_edited_grid_survives_reseparation(tmp_path: Path) -> None:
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
        assert client.post(
            f"/api/jobs/{job_id}/reseparate", json={"mode": "fast_6stem", "output_format": "wav"}
        ).status_code == 202
        assert _wait_until_terminal(client, job_id)["status"] == "completed"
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
