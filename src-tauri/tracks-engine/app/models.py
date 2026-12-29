"""Immutable domain models and API response schemas."""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator


class SeparationMode(StrEnum):
    """Supported local open-source separation pipelines."""

    ENSEMBLE = "ensemble"
    FAST_SIX_STEM = "fast_6stem"
    STEM_FISSION = "stem_fission"
    ULTRA_ROFORMER = "ultra_roformer"
    ULTRA_ROFORMER_SIX_STEM = "ultra_roformer_6s"
    MAX_ROFORMER_ENSEMBLE = "max_roformer_ensemble"

    @property
    def uses_demucs_instruments(self) -> bool:
        """Return True when HT-Demucs 6-stem performs the instrument split."""
        return self in (
            SeparationMode.ENSEMBLE,
            SeparationMode.FAST_SIX_STEM,
            SeparationMode.ULTRA_ROFORMER,
        )


class OutputFormat(StrEnum):
    """Supported downloadable stem audio formats."""

    WAV = "wav"
    MP3 = "mp3"


class JobStatus(StrEnum):
    """Lifecycle states for a stem separation job."""

    QUEUED = "queued"
    EXTRACTING_AUDIO = "extracting_audio"
    SEPARATING_VOCALS = "separating_vocals"
    SEPARATING_INSTRUMENTS = "separating_instruments"
    SPLITTING_GUITAR = "splitting_guitar"
    ENCODING_STEMS = "encoding_stems"
    ANALYZING_BEATS = "analyzing_beats"
    COMPLETED = "completed"
    FAILED = "failed"


class BeatMapStatus(StrEnum):
    """Availability status of the AI beat map for a track."""

    NONE = "none"
    ANALYZING = "analyzing"
    READY = "ready"
    FAILED = "failed"


BeatUnit = Literal[1, 2, 4, 8, 16, 32]
Accent = Literal["normal", "accent", "off"]
GridTime = Annotated[float, Field(ge=0, allow_inf_nan=False)]


class GridPulse(BaseModel):
    """One actual pulse. source_time points into the original detection, if available."""

    model_config = ConfigDict(frozen=True)

    time: GridTime
    downbeat: bool
    pinned: bool = False
    source_time: GridTime | None = None
    unmetered_downbeat: bool | None = None
    inferred_unit: BeatUnit | None = None
    inferred_meter: "GridMeter | None" = None


class GridMeter(BaseModel):
    """Written notation and click pattern starting at one pulse."""

    model_config = ConfigDict(frozen=True)

    time: GridTime
    beats: int = Field(ge=1, le=32)
    unit: BeatUnit
    groups: tuple[Annotated[int, Field(ge=1)], ...]
    accents: tuple[Accent, ...]
    clicks: Literal["all", "groups"]
    pulse: Literal["unit", "group"]
    one_bar: bool = False
    # A transcription may have physical markers inside an accent group or
    # span several groups. The click pattern and the timing anchors are independent.
    spans: tuple[Annotated[int, Field(ge=1)], ...] = ()

    @property
    def pulse_count(self) -> int:
        if self.spans:
            return len(self.spans)
        return len(self.groups) if self.pulse == "group" else self.beats

    @model_validator(mode="after")
    def validate_pattern(self) -> Self:
        if self.spans and sum(self.spans) != self.beats:
            raise ValueError("Pulse lengths must add up to one bar.")
        if sum(self.groups) != self.beats or len(self.accents) != self.beats:
            raise ValueError("Group lengths and accent count must match the meter numerator.")
        return self


class BeatGrid(BaseModel):
    """Editable pulses, before expanding compound groups into written beats."""

    model_config = ConfigDict(frozen=True)

    pulses: tuple[GridPulse, ...] = Field(min_length=2)
    meters: tuple[GridMeter, ...] = ()
    boundaries: tuple[GridTime, ...] = ()
    section_edges: tuple[GridTime, ...] = ()
    rebuild_bars: bool = False

    @model_validator(mode="after")
    def validate_positions(self) -> Self:
        times = [p.time for p in self.pulses]
        if any(b - a < 1e-6 for a, b in zip(times, times[1:])):
            raise ValueError("Beat times must increase.")
        anchors = {m.time for m in self.meters}
        if len(anchors) != len(self.meters) or not anchors.issubset(times):
            raise ValueError("Each meter must begin on a distinct beat.")
        return self


class BeatGridRequest(BaseModel):
    revision: int = Field(ge=0)
    grid: BeatGrid
    reanalyze: bool = False
    example_start: GridTime | None = None
    example_end: GridTime | None = None

    @model_validator(mode="after")
    def validate_example(self) -> Self:
        if self.example_start is None and self.example_end is None:
            return self
        if (not self.reanalyze or self.example_start is None or self.example_end is None
                or self.example_start >= self.example_end):
            raise ValueError("Use an ordered loop range for re-analysis only.")
        return self


class BeatMarker(BaseModel):
    """Single detected beat timestamp annotated with bar and local tempo context."""

    model_config = ConfigDict(frozen=True)

    time: float
    beat_in_bar: int
    bar_index: int
    is_downbeat: bool
    local_bpm: float
    beats_per_bar: int
    beat_unit: BeatUnit = 4
    accent: Accent | None = None
    group_start: bool = False
    group_only: bool = False
    unmeasured: bool = False


class TempoSegment(BaseModel):
    """Contiguous region of bars sharing a consistent tempo and meter."""

    model_config = ConfigDict(frozen=True)

    start_time: float
    end_time: float
    start_bar: int
    end_bar: int
    average_bpm: float
    beats_per_bar: int
    beat_unit: BeatUnit = 4


class BeatMapOverrides(BaseModel):
    """User-persisted feel, phase, and timing adjustments layered on a BeatMap."""

    model_config = ConfigDict(frozen=True)

    tempo_multiplier: Literal[0.5, 1.0, 2.0] = 1.0
    downbeat_shift: int = Field(default=0, ge=0, le=15)
    offset_ms: float = Field(default=0.0, ge=-150.0, le=150.0)


class BeatMapOverridesPatch(BaseModel):
    """Partial update payload for PATCH /api/jobs/{job_id}/beat-map."""

    model_config = ConfigDict(frozen=True)

    tempo_multiplier: Literal[0.5, 1.0, 2.0] | None = None
    downbeat_shift: int | None = Field(default=None, ge=0, le=15)
    offset_ms: float | None = Field(default=None, ge=-150.0, le=150.0)


class BeatMap(BaseModel):
    """Complete variable-tempo beat and downbeat map for an extracted track."""

    model_config = ConfigDict(frozen=True)

    version: int = 1
    engine: str
    model: str
    analyzed_at: str
    duration_seconds: float
    median_bpm: float
    min_bpm: float
    max_bpm: float
    is_variable_tempo: bool
    dominant_beats_per_bar: int
    dominant_beat_unit: BeatUnit = 4
    overrides: BeatMapOverrides = BeatMapOverrides()
    beats: tuple[BeatMarker, ...] = ()
    segments: tuple[TempoSegment, ...] = ()
    revision: int = 0
    grid: BeatGrid | None = None
    original_beats: tuple[BeatMarker, ...] = ()


class BeatGridPreview(BaseModel):
    map: BeatMap
    conflicts: tuple[str, ...] = ()
    example_used: bool = False


class StemMetadata(BaseModel):
    """Metadata describing a single extracted audio stem."""

    model_config = ConfigDict(frozen=True)

    id: str
    label: str
    group: str
    filename: str
    format: OutputFormat
    size_bytes: int
    is_experimental: bool = False
    is_sub_stem: bool = False
    parent_stem: str | None = None


class CrossoverSegment(BaseModel):
    """Time span (in seconds) where bass and guitar register crossover is suspected."""

    model_config = ConfigDict(frozen=True)

    start_seconds: float = Field(ge=0.0)
    end_seconds: float = Field(ge=0.0)


class SeparationDiagnostics(BaseModel):
    """Non-destructive post-separation quality signals surfaced to the user."""

    model_config = ConfigDict(frozen=True)

    bass_guitar_crossover_suspected: bool = False
    crossover_segments: tuple[CrossoverSegment, ...] = ()


class ReseparateJobRequest(BaseModel):
    """Payload for POST /api/jobs/{job_id}/reseparate."""

    model_config = ConfigDict(frozen=True)

    mode: SeparationMode
    output_format: OutputFormat | None = None
    split_guitar: bool | None = None


class JobMetadataPatch(BaseModel):
    """Partial user-editable metadata update for PATCH /api/jobs/{job_id}."""

    model_config = ConfigDict(frozen=True)

    song_title: str | None = Field(default=None, max_length=200)
    artist: str | None = Field(default=None, max_length=200)
    album: str | None = Field(default=None, max_length=200)


class JobRecord(BaseModel):
    """Serializable snapshot of a separation job."""

    model_config = ConfigDict(frozen=True)

    id: str
    original_filename: str
    song_title: str | None = None
    artist: str | None = None
    album: str | None = None
    mode: SeparationMode
    output_format: OutputFormat
    split_guitar: bool
    status: JobStatus
    progress: int
    stage_message: str
    stage_progress: int | None = None
    stage_detail: str | None = None
    stage_started_at: str | None = None
    stage_eta_seconds: float | None = None
    stage_items_completed: int | None = None
    stage_items_total: int | None = None
    stage_unit: str | None = None
    separation_started_at: str | None = None
    duration_seconds: float | None = None
    created_at: str
    updated_at: str
    error_message: str | None = None
    stems: tuple[StemMetadata, ...] = ()
    beat_map_status: BeatMapStatus = BeatMapStatus.NONE
    median_bpm: float | None = None
    dominant_beats_per_bar: int | None = None
    dominant_beat_unit: BeatUnit = 4
    is_variable_tempo: bool = False
    has_artwork: bool = False
    diagnostics: SeparationDiagnostics | None = None


@dataclass(frozen=True)
class MediaProbeResult:
    """Validated audio metadata extracted by ffprobe."""

    duration_seconds: float
    sample_rate: int
    channels: int
    has_audio: bool


@dataclass(frozen=True)
class SeparationRequest:
    """Parameters passed to a separation engine execution."""

    job_id: str
    normalized_wav_path: str
    output_dir: str
    mode: SeparationMode
    split_guitar: bool
