"""Immutable domain types for experimental audio-to-tablature extraction."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

TechniqueTag = Literal["h", "p", "b", "s", "v", "pm"]
InstrumentKind = Literal["guitar", "bass"]
ExtractionStrategy = Literal[
    "h1_basic_pitch_standard",
    "h2_guitar_aware_posteriorgram",
    "h3_guitar_bass_fused",
    "h4_hybrid_cleaned_onset",
]


@dataclass(frozen=True)
class GuitarTuning:
    """Open-string MIDI pitches ordered high-to-low (index 0 = high e, 5 = low E)."""

    name: str
    midi_notes: tuple[int, ...]
    labels: tuple[str, ...]
    max_fret: int = 22

    @property
    def string_count(self) -> int:
        return len(self.midi_notes)

    @property
    def min_midi(self) -> int:
        return min(self.midi_notes)

    @property
    def max_midi(self) -> int:
        return max(self.midi_notes) + self.max_fret


STANDARD_E_TUNING = GuitarTuning(
    name="E Standard",
    midi_notes=(64, 59, 55, 50, 45, 40),
    labels=("e", "B", "G", "D", "A", "E"),
    max_fret=22,
)

STANDARD_BASS_4_TUNING = GuitarTuning(
    name="4-String Bass E Standard",
    midi_notes=(43, 38, 33, 28),
    labels=("G", "D", "A", "E"),
    max_fret=24,
)

STANDARD_BASS_5_TUNING = GuitarTuning(
    name="5-String Bass B Standard",
    midi_notes=(43, 38, 33, 28, 23),
    labels=("G", "D", "A", "E", "B"),
    max_fret=24,
)

STANDARD_BASS_6_TUNING = GuitarTuning(
    name="6-String Bass B-C Standard",
    midi_notes=(48, 43, 38, 33, 28, 23),
    labels=("C", "G", "D", "A", "E", "B"),
    max_fret=24,
)


@dataclass(frozen=True)
class DetectedNote:
    """Continuous-time MIDI note transcribed from guitar audio."""

    midi_note: int
    start_sec: float
    end_sec: float
    confidence: float
    bend_semitones: float = 0.0
    is_palm_muted: bool = False


@dataclass(frozen=True)
class BarGrid:
    """Sanitized single musical measure mapped to wall-clock time."""

    bar_index: int
    start_sec: float
    end_sec: float
    beats: int
    bpm: float
    steps_per_bar: int
    slot_times: tuple[float, ...]
    beat_unit: int = 4


@dataclass(frozen=True)
class QuantizedPitchSlice:
    """Set of simultaneously active guitar MIDI pitches on a single grid slot."""

    bar_index: int
    step_in_bar: int
    time_sec: float
    pitches: tuple[int, ...]
    durations_steps: tuple[int, ...]
    confidences: tuple[float, ...]
    tied_flags: tuple[bool, ...] = ()
    techniques: tuple[TechniqueTag | None, ...] = ()
    is_palm_muted: bool = False


@dataclass(frozen=True)
class TabNoteData:
    """Single fretted note matching frontend TabNote JSON schema."""

    string_index: int
    fret: int
    midi_note: int
    duration_steps: int = 1
    tied: bool = False
    technique: TechniqueTag | None = None

    def to_frontend_dict(self) -> dict[str, object]:
        out: dict[str, object] = {
            "stringIndex": self.string_index,
            "fret": self.fret,
            "midiNote": self.midi_note,
            "durationSteps": self.duration_steps,
        }
        if self.tied:
            out["tied"] = True
        if self.technique is not None:
            out["technique"] = self.technique
        return out


@dataclass(frozen=True)
class TabColumnData:
    """Single rhythmic column in a TabBar matching frontend TabColumn JSON schema."""

    bar_index: int
    step_in_bar: int
    notes: tuple[TabNoteData, ...]
    is_palm_muted: bool = False

    def to_frontend_dict(self) -> dict[str, object]:
        out: dict[str, object] = {
            "id": f"b{self.bar_index}-s{self.step_in_bar}",
            "barIndex": self.bar_index,
            "stepInBar": self.step_in_bar,
            "notes": [note.to_frontend_dict() for note in self.notes],
        }
        if self.is_palm_muted:
            out["isPalmMuted"] = True
        return out


@dataclass(frozen=True)
class TabBarData:
    """Single bar matching frontend TabBar JSON schema."""

    index: int
    steps_per_bar: int
    beats: int
    bpm: float
    start_sec: float
    end_sec: float
    columns: tuple[TabColumnData, ...]
    beat_unit: int = 4

    def to_frontend_dict(self) -> dict[str, object]:
        return {
            "index": self.index,
            "barNumber": self.index + 1,
            "stepsPerBar": self.steps_per_bar,
            "beats": self.beats,
            **({"beatType": self.beat_unit} if self.beat_unit != 4 else {}),
            "bpm": round(self.bpm, 1),
            "columns": [col.to_frontend_dict() for col in self.columns],
        }


@dataclass(frozen=True)
class ExtractionConfig:
    """Tunable parameters for experimental audio-to-tab extraction."""

    strategy: ExtractionStrategy = "h2_guitar_aware_posteriorgram"
    instrument: InstrumentKind = "guitar"
    tuning: GuitarTuning = field(default_factory=lambda: STANDARD_E_TUNING)
    stem_name: str = "guitar"
    onset_threshold: float = 0.42
    frame_threshold: float = 0.28
    min_note_duration_sec: float = 0.045
    max_polyphony: int = 3
    harmonic_octave_suppression: float = 0.65
    harmonic_twelfth_suppression: float = 0.55
    pick_onset_weight: float = 0.40
    bass_octave_boost: float = 0.45
    subdivision_per_beat: int = 4  # 4 = 16th-note grid, 2 = 8th-note grid
    start_sec: float | None = None
    end_sec: float | None = None

    def __post_init__(self) -> None:
        # Guard direct `ExtractionConfig(instrument="bass")` construction so guitar defaults never clip bass pitches
        if self.instrument == "bass":
            if self.tuning == STANDARD_E_TUNING:
                object.__setattr__(self, "tuning", STANDARD_BASS_4_TUNING)
            if self.stem_name == "guitar":
                object.__setattr__(self, "stem_name", "bass")
            if self.bass_octave_boost > 0.0:
                object.__setattr__(self, "bass_octave_boost", 0.0)


def build_extraction_config_for_instrument(
    instrument: InstrumentKind = "guitar",
    strategy: ExtractionStrategy = "h4_hybrid_cleaned_onset",
    stem_name: str | None = None,
    string_count: int = 4,
    start_sec: float | None = None,
    end_sec: float | None = None,
) -> ExtractionConfig:
    """Builds an instrument-appropriate ExtractionConfig (Guitar vs 4/5/6-string Bass)."""
    if instrument == "bass":
        if string_count >= 6:
            bass_tuning = STANDARD_BASS_6_TUNING
        elif string_count == 5:
            bass_tuning = STANDARD_BASS_5_TUNING
        else:
            bass_tuning = STANDARD_BASS_4_TUNING
        return ExtractionConfig(
            strategy=strategy,
            instrument="bass",
            tuning=bass_tuning,
            stem_name=stem_name or "bass",
            max_polyphony=2,
            harmonic_octave_suppression=0.55,
            harmonic_twelfth_suppression=0.45,
            bass_octave_boost=0.0,
            start_sec=start_sec,
            end_sec=end_sec,
        )
    return ExtractionConfig(
        strategy=strategy,
        instrument="guitar",
        tuning=STANDARD_E_TUNING,
        stem_name=stem_name or "guitar",
        start_sec=start_sec,
        end_sec=end_sec,
    )


@dataclass(frozen=True)
class ExtractedTabResult:
    """Complete output of an audio-to-tab extraction run."""

    strategy: ExtractionStrategy
    stem_name: str
    bpm: float
    tuning: GuitarTuning
    bars: tuple[TabBarData, ...]
    detected_notes: tuple[DetectedNote, ...]
    raw_ascii: str
    elapsed_sec: float
    metadata: dict[str, object] = field(default_factory=dict)

    def to_frontend_dict(self) -> dict[str, object]:
        return {
            "strategy": self.strategy,
            "stemName": self.stem_name,
            "bpm": round(self.bpm, 1),
            "tuning": {
                "name": self.tuning.name,
                "midiNotes": list(self.tuning.midi_notes),
                "labels": list(self.tuning.labels),
            },
            "bars": [bar.to_frontend_dict() for bar in self.bars],
            "rawAscii": self.raw_ascii,
            "elapsedSec": round(self.elapsed_sec, 3),
            "metadata": self.metadata,
        }
