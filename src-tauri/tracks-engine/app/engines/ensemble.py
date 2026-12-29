"""Open-source stem separation ensemble combining MDX-Net/BS-RoFormer and HT-Demucs 6-stem."""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from pathlib import Path

from app.config import (
    BS_ROFORMER_SIX_STEM_MODEL,
    supports_roformer_six_stem,
    supports_stem_fission,
)
from app.engines.base import ProgressCallback, ProgressDetail
from app.engines.guitar_splitter import split_guitar_wav
from app.engines.stem_fission_hybrid import (
    STEM_FISSION_MODEL_LABEL,
    apply_ratio_mask_split,
    run_stem_fission_stage,
)
from app.engines.progress_capture import (
    TqdmProgressTick,
    capture_tqdm_progress,
    check_job_cancelled,
    format_eta_short,
    interpolate_progress,
    torch_cancellation_guard,
)
from app.engines.torch_runtime import load_torch
from app.errors import JobCancelledError, SeparationError
from app.models import JobStatus, SeparationMode, SeparationRequest

logger = logging.getLogger(__name__)

KNOWN_STEM_ALIASES: dict[str, str] = {
    "vocals": "vocals",
    "vocal": "vocals",
    "instrumental": "instrumental",
    "no_vocals": "instrumental",
    "drums": "drums",
    "bass": "bass",
    "guitar": "guitar",
    "piano": "piano",
    "other": "other",
}

TUNED_DEMUCS_PARAMS: dict[str, object] = {
    "segment_size": "Default",
    "shifts": 1,
    "overlap": 0.25,
    "segments_enabled": True,
}

TUNED_MDX_PARAMS: dict[str, object] = {
    "hop_length": 1024,
    "segment_size": 256,
    "overlap": 0.25,
    "batch_size": 4,
    "enable_denoise": False,
}

TUNED_MDXC_PARAMS: dict[str, object] = {
    "segment_size": 256,
    "override_model_segment_size": False,
    "batch_size": 4,
    "overlap": 2,
    "pitch_shift": 0,
}


@dataclass(frozen=True)
class _StageConfig:
    model_filename: str
    model_label: str
    message: str
    use_autocast: bool
    subdir: str


class OpenSourceEnsembleSeparator:
    """Multi-mode open-source stem separator powered by audio-separator.

    Modes:
      - STEM_FISSION: Stem Fission v1-Small 4-stem -> masked HT-Demucs 6-stem on `other`.
      - ENSEMBLE: MDX-Net HQ4 vocal/instrumental split -> HT-Demucs 6-stem.
      - FAST_SIX_STEM: Single-pass HT-Demucs 6-stem.
      - ULTRA_ROFORMER: BS-RoFormer vocal/instrumental split -> HT-Demucs 6-stem.
      - ULTRA_ROFORMER_SIX_STEM: Single-pass BS-RoFormer 6-stem (SW).
      - MAX_ROFORMER_ENSEMBLE: BS-RoFormer vocal split -> BS-RoFormer 6-stem (SW).
    """

    def __init__(
        self,
        models_cache_dir: Path,
        mdx_vocal_model_name: str,
        roformer_model_name: str,
        demucs_model_name: str,
        roformer_six_stem_model_name: str = BS_ROFORMER_SIX_STEM_MODEL,
    ) -> None:
        self._models_cache_dir = models_cache_dir
        self._mdx_vocal_model_name = mdx_vocal_model_name
        self._roformer_model_name = roformer_model_name
        self._demucs_model_name = demucs_model_name
        self._roformer_six_stem_model_name = roformer_six_stem_model_name

    def separate(
        self, request: SeparationRequest, on_progress: ProgressCallback
    ) -> dict[str, Path]:
        """Run the configured open-source separation pipeline and return raw WAV stems."""
        raw_dir = Path(request.output_dir) / "raw"
        raw_dir.mkdir(parents=True, exist_ok=True)
        source_wav = Path(request.normalized_wav_path)

        stems = self._dispatch_pipeline(request.mode, source_wav, raw_dir, on_progress)
        if request.split_guitar and "guitar" in stems:
            stems = self._attach_guitar_sub_stems(stems, raw_dir, on_progress)
        return stems

    def _dispatch_pipeline(
        self,
        mode: SeparationMode,
        source_wav: Path,
        raw_dir: Path,
        on_progress: ProgressCallback,
    ) -> dict[str, Path]:
        demucs_stage = _StageConfig(
            model_filename=self._demucs_model_name,
            model_label="HT-Demucs 6-stem",
            message="Extracting drums, bass, guitar, piano, and other with HT-Demucs 6-stem...",
            use_autocast=False,
            subdir="stage2_instruments",
        )
        roformer_sw_stage = _StageConfig(
            model_filename=self._roformer_six_stem_model_name,
            model_label="BS-RoFormer 6-stem (SW)",
            message="Extracting all 6 stems with BS-RoFormer SW (high precision)...",
            use_autocast=True,
            subdir="roformer_6s",
        )
        roformer_vocal_stage = _StageConfig(
            model_filename=self._roformer_model_name,
            model_label="BS-RoFormer",
            message="Isolating vocals with BS-RoFormer (high precision)...",
            use_autocast=True,
            subdir="stage1_vocals",
        )
        mdx_vocal_stage = _StageConfig(
            model_filename=self._mdx_vocal_model_name,
            model_label="UVR MDX-Net HQ4",
            message="Isolating vocals with UVR MDX-Net HQ4 (CoreML accelerated)...",
            use_autocast=False,
            subdir="stage1_vocals",
        )

        if mode in (
            SeparationMode.ULTRA_ROFORMER_SIX_STEM,
            SeparationMode.MAX_ROFORMER_ENSEMBLE,
        ) and not supports_roformer_six_stem():
            raise SeparationError(
                "BS-RoFormer 6-Stem (SW) is not supported on legacy Intel macOS. "
                "Choose Ultra BS-RoFormer, Studio Ensemble, or Fast 6-Stem instead."
            )

        if mode is SeparationMode.STEM_FISSION:
            if supports_stem_fission():
                return self._run_stem_fission_hybrid_pipeline(
                    source_wav, raw_dir, demucs_stage, on_progress
                )
            if supports_roformer_six_stem():
                return self._run_single_stage_six_stem(
                    source_wav, raw_dir, roformer_sw_stage, on_progress
                )
            return self._run_two_stage_pipeline(
                source_wav,
                raw_dir,
                vocal_stage=mdx_vocal_stage,
                instrument_stage=demucs_stage,
                on_progress=on_progress,
            )
        if mode is SeparationMode.FAST_SIX_STEM:
            return self._run_single_stage_six_stem(
                source_wav,
                raw_dir,
                _StageConfig(
                    model_filename=self._demucs_model_name,
                    model_label="HT-Demucs 6-stem",
                    message="Extracting 6 stems with HT-Demucs (Apple Silicon MPS)...",
                    use_autocast=False,
                    subdir="demucs_6s",
                ),
                on_progress,
            )
        if mode is SeparationMode.ULTRA_ROFORMER_SIX_STEM:
            return self._run_single_stage_six_stem(
                source_wav, raw_dir, roformer_sw_stage, on_progress
            )
        if mode is SeparationMode.MAX_ROFORMER_ENSEMBLE:
            return self._run_two_stage_pipeline(
                source_wav,
                raw_dir,
                vocal_stage=roformer_vocal_stage,
                instrument_stage=_StageConfig(
                    model_filename=self._roformer_six_stem_model_name,
                    model_label="BS-RoFormer 6-stem (SW)",
                    message="Extracting drums, bass, guitar, piano, and other with BS-RoFormer SW...",
                    use_autocast=True,
                    subdir="stage2_instruments",
                ),
                on_progress=on_progress,
            )
        if mode is SeparationMode.ULTRA_ROFORMER:
            return self._run_two_stage_pipeline(
                source_wav,
                raw_dir,
                vocal_stage=roformer_vocal_stage,
                instrument_stage=demucs_stage,
                on_progress=on_progress,
            )
        return self._run_two_stage_pipeline(
            source_wav,
            raw_dir,
            vocal_stage=mdx_vocal_stage,
            instrument_stage=demucs_stage,
            on_progress=on_progress,
        )

    def _run_two_stage_pipeline(
        self,
        source_wav: Path,
        raw_dir: Path,
        *,
        vocal_stage: _StageConfig,
        instrument_stage: _StageConfig,
        on_progress: ProgressCallback,
    ) -> dict[str, Path]:
        on_progress(
            JobStatus.SEPARATING_VOCALS,
            20,
            vocal_stage.message,
            ProgressDetail(
                stage_progress=0, stage_detail=f"Initializing {vocal_stage.model_label}..."
            ),
        )
        vocal_outputs = self._run_audio_separator(
            input_path=source_wav,
            output_dir=raw_dir / vocal_stage.subdir,
            model_filename=vocal_stage.model_filename,
            model_label=vocal_stage.model_label,
            stage_status=JobStatus.SEPARATING_VOCALS,
            stage_message=vocal_stage.message,
            progress_start=20,
            progress_end=50,
            use_autocast=vocal_stage.use_autocast,
            on_progress=on_progress,
        )
        vocals_path = vocal_outputs.get("vocals")
        instrumental_path = vocal_outputs.get("instrumental")
        if vocals_path is None or instrumental_path is None:
            raise SeparationError(
                f"Model '{vocal_stage.model_filename}' did not produce expected vocals/instrumental outputs."
            )

        on_progress(
            JobStatus.SEPARATING_INSTRUMENTS,
            52,
            instrument_stage.message,
            ProgressDetail(
                stage_progress=0,
                stage_detail=f"Initializing {instrument_stage.model_label}...",
            ),
        )
        instrument_outputs = self._run_audio_separator(
            input_path=instrumental_path,
            output_dir=raw_dir / instrument_stage.subdir,
            model_filename=instrument_stage.model_filename,
            model_label=instrument_stage.model_label,
            stage_status=JobStatus.SEPARATING_INSTRUMENTS,
            stage_message=instrument_stage.message,
            progress_start=52,
            progress_end=76,
            use_autocast=instrument_stage.use_autocast,
            on_progress=on_progress,
        )

        merged: dict[str, Path] = {"vocals": vocals_path}
        for stem_id in ("drums", "bass", "guitar", "piano", "other"):
            if stem_id in instrument_outputs:
                merged[stem_id] = instrument_outputs[stem_id]
        return merged

    def _run_stem_fission_hybrid_pipeline(
        self,
        source_wav: Path,
        raw_dir: Path,
        demucs_stage: _StageConfig,
        on_progress: ProgressCallback,
    ) -> dict[str, Path]:
        stage1_msg = f"Separating vocals, drums, bass, and instruments with {STEM_FISSION_MODEL_LABEL}..."
        sf_outputs = run_stem_fission_stage(
            source_wav=source_wav,
            output_dir=raw_dir / "stage1_stem_fission",
            models_cache_dir=self._models_cache_dir,
            stage_status=JobStatus.SEPARATING_VOCALS,
            stage_message=stage1_msg,
            progress_start=20,
            progress_end=58,
            on_progress=on_progress,
        )
        other_path = sf_outputs.get("other")
        if other_path is None:
            raise SeparationError(
                f"{STEM_FISSION_MODEL_LABEL} did not produce expected 'other' stem."
            )

        stage2_msg = "Refining guitar, piano, and other stems with masked HT-Demucs 6-stem..."
        demucs_outputs = self._run_audio_separator(
            input_path=other_path,
            output_dir=raw_dir / "stage2_demucs_other",
            model_filename=demucs_stage.model_filename,
            model_label=demucs_stage.model_label,
            stage_status=JobStatus.SEPARATING_INSTRUMENTS,
            stage_message=stage2_msg,
            progress_start=60,
            progress_end=74,
            use_autocast=False,
            on_progress=on_progress,
        )
        d_guitar = demucs_outputs.get("guitar")
        d_piano = demucs_outputs.get("piano")
        d_other = demucs_outputs.get("other")
        if d_guitar is None or d_piano is None or d_other is None:
            raise SeparationError(
                f"Model '{demucs_stage.model_filename}' did not produce expected guitar/piano/other stems."
            )

        masked = apply_ratio_mask_split(
            source_other_wav=other_path,
            demucs_guitar_wav=d_guitar,
            demucs_piano_wav=d_piano,
            demucs_other_wav=d_other,
            output_dir=raw_dir / "stage2_masked_other",
        )
        on_progress(
            JobStatus.SEPARATING_INSTRUMENTS,
            76,
            stage2_msg,
            ProgressDetail(stage_progress=100, stage_detail="Guitar, piano, and other stems refined"),
        )
        merged: dict[str, Path] = {}
        for stem_id in ("vocals", "drums", "bass"):
            if stem_id in sf_outputs:
                merged[stem_id] = sf_outputs[stem_id]
        merged.update(masked)
        return merged

    def _run_single_stage_six_stem(
        self,
        source_wav: Path,
        raw_dir: Path,
        stage: _StageConfig,
        on_progress: ProgressCallback,
    ) -> dict[str, Path]:
        on_progress(
            JobStatus.SEPARATING_INSTRUMENTS,
            20,
            stage.message,
            ProgressDetail(
                stage_progress=0, stage_detail=f"Initializing {stage.model_label}..."
            ),
        )
        outputs = self._run_audio_separator(
            input_path=source_wav,
            output_dir=raw_dir / stage.subdir,
            model_filename=stage.model_filename,
            model_label=stage.model_label,
            stage_status=JobStatus.SEPARATING_INSTRUMENTS,
            stage_message=stage.message,
            progress_start=20,
            progress_end=76,
            use_autocast=stage.use_autocast,
            on_progress=on_progress,
        )
        return {
            stem_id: outputs[stem_id]
            for stem_id in ("vocals", "drums", "bass", "guitar", "piano", "other")
            if stem_id in outputs
        }

    def _attach_guitar_sub_stems(
        self, stems: dict[str, Path], raw_dir: Path, on_progress: ProgressCallback
    ) -> dict[str, Path]:
        on_progress(
            JobStatus.SPLITTING_GUITAR,
            78,
            "Splitting guitar stem into lead and rhythm tracks...",
            ProgressDetail(
                stage_progress=15,
                stage_detail="Analyzing mid/side stereo field & spectral salience...",
            ),
        )
        guitar_dir = raw_dir / "stage3_guitar"
        lead_path, rhythm_path = split_guitar_wav(
            guitar_wav_path=stems["guitar"],
            lead_output_path=guitar_dir / "lead_guitar.wav",
            rhythm_output_path=guitar_dir / "rhythm_guitar.wav",
        )
        on_progress(
            JobStatus.SPLITTING_GUITAR,
            84,
            "Splitting guitar stem into lead and rhythm tracks...",
            ProgressDetail(stage_progress=100, stage_detail="Lead & rhythm guitar tracks ready"),
        )
        return {**stems, "lead_guitar": lead_path, "rhythm_guitar": rhythm_path}

    def _run_audio_separator(
        self,
        input_path: Path,
        output_dir: Path,
        model_filename: str,
        model_label: str,
        stage_status: JobStatus,
        stage_message: str,
        progress_start: int,
        progress_end: int,
        use_autocast: bool,
        on_progress: ProgressCallback,
    ) -> dict[str, Path]:
        output_dir.mkdir(parents=True, exist_ok=True)
        check_job_cancelled()
        try:
            load_torch()
            from audio_separator.separator import Separator

            separator = Separator(
                log_level=logging.WARNING,
                model_file_dir=str(self._models_cache_dir),
                output_dir=str(output_dir),
                output_format="WAV",
                use_soundfile=True,
                use_autocast=use_autocast,
                demucs_params=dict(TUNED_DEMUCS_PARAMS),
                mdx_params=dict(TUNED_MDX_PARAMS),
                mdxc_params=dict(TUNED_MDXC_PARAMS),
            )
            on_progress(
                stage_status,
                progress_start,
                stage_message,
                ProgressDetail(
                    stage_progress=0,
                    stage_detail=f"Loading {model_label} weights ({model_filename})...",
                ),
            )
            with capture_tqdm_progress(
                lambda tick: _emit_separator_tick(
                    tick,
                    model_label=model_label,
                    stage_status=stage_status,
                    stage_message=stage_message,
                    progress_start=progress_start,
                    progress_end=progress_end,
                    on_progress=on_progress,
                )
            ):
                separator.load_model(model_filename=model_filename)
                check_job_cancelled()
                on_progress(
                    stage_status,
                    progress_start + 1,
                    stage_message,
                    ProgressDetail(
                        stage_progress=2,
                        stage_detail=f"{model_label} loaded — starting chunked inference...",
                    ),
                )
                with torch_cancellation_guard():
                    output_files = separator.separate(str(input_path))
        except JobCancelledError:
            raise
        except Exception as exc:
            logger.exception("audio-separator failed for model %s", model_filename)
            raise SeparationError(f"Model '{model_filename}' failed: {exc}") from exc

        on_progress(
            stage_status,
            progress_end,
            stage_message,
            ProgressDetail(stage_progress=100, stage_detail=f"{model_label} separation complete"),
        )
        return map_separator_outputs(output_dir, output_files)


def _emit_separator_tick(
    tick: TqdmProgressTick,
    *,
    model_label: str,
    stage_status: JobStatus,
    stage_message: str,
    progress_start: int,
    progress_end: int,
    on_progress: ProgressCallback,
) -> None:
    eta_text = format_eta_short(tick.eta_seconds)
    eta_suffix = f" · ~{eta_text} left" if eta_text else ""

    if tick.is_download:
        detail_text = f"Downloading {model_label} ({tick.completed} / {tick.total} MB){eta_suffix}"
        on_progress(
            stage_status,
            progress_start,
            stage_message,
            ProgressDetail(
                stage_progress=tick.percent,
                stage_detail=detail_text,
                stage_eta_seconds=tick.eta_seconds,
                stage_items_completed=tick.completed,
                stage_items_total=tick.total,
                stage_unit=tick.unit,
            ),
        )
        return

    overall = interpolate_progress(progress_start, progress_end, tick.percent)
    if tick.completed == 0:
        detail_text = f"Running {model_label} — chunk 1 of {tick.total} in progress..."
    elif tick.completed >= tick.total:
        detail_text = f"Finished {tick.total} / {tick.total} chunks — assembling stems..."
    else:
        detail_text = f"Processed {tick.completed} / {tick.total} chunks ({tick.percent}%){eta_suffix}"

    on_progress(
        stage_status,
        overall,
        stage_message,
        ProgressDetail(
            stage_progress=tick.percent,
            stage_detail=detail_text,
            stage_eta_seconds=tick.eta_seconds,
            stage_items_completed=tick.completed,
            stage_items_total=tick.total,
            stage_unit=tick.unit,
        ),
    )


def map_separator_outputs(output_dir: Path, output_files: list[str]) -> dict[str, Path]:
    """Map audio-separator output filenames like 'song_(Guitar)_model.wav' to stem IDs."""
    mapped: dict[str, Path] = {}
    for entry in output_files:
        candidate = Path(entry)
        resolved = candidate if candidate.is_absolute() else output_dir / candidate
        stem_id = _infer_stem_id(resolved.stem)
        if stem_id is not None:
            mapped[stem_id] = resolved
    return mapped


def _infer_stem_id(file_stem: str) -> str | None:
    lowered = file_stem.lower()
    for tag in reversed(re.findall(r"\(([^()]+)\)", lowered)):
        canonical = KNOWN_STEM_ALIASES.get(tag.strip())
        if canonical is not None:
            return canonical
    for alias, canonical in KNOWN_STEM_ALIASES.items():
        if lowered.endswith(f"_{alias}") or lowered == alias:
            return canonical
    return None
