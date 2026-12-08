"""Open-source stem separation ensemble combining MDX-Net/BS-RoFormer and HT-Demucs 6-stem."""

from __future__ import annotations

import logging
import re
from pathlib import Path

from app.engines.base import ProgressCallback, ProgressDetail
from app.engines.guitar_splitter import split_guitar_wav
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


class OpenSourceEnsembleSeparator:
    """Multi-mode open-source stem separator powered by audio-separator.

    Modes:
      - ENSEMBLE: CoreML MDX-Net HQ4 vocal/instrumental split -> HT-Demucs 6-stem
        on the vocal-free instrumental -> Stage 2 lead/rhythm guitar splitter.
      - FAST_SIX_STEM: Single-pass HT-Demucs 6-stem -> Stage 2 lead/rhythm guitar.
      - ULTRA_ROFORMER: BS-RoFormer vocal/instrumental split -> HT-Demucs 6-stem
        on the vocal-free instrumental -> Stage 2 lead/rhythm guitar splitter.
    """

    def __init__(
        self,
        models_cache_dir: Path,
        mdx_vocal_model_name: str,
        roformer_model_name: str,
        demucs_model_name: str,
    ) -> None:
        self._models_cache_dir = models_cache_dir
        self._mdx_vocal_model_name = mdx_vocal_model_name
        self._roformer_model_name = roformer_model_name
        self._demucs_model_name = demucs_model_name

    def separate(
        self, request: SeparationRequest, on_progress: ProgressCallback
    ) -> dict[str, Path]:
        """Run the configured open-source separation pipeline and return raw WAV stems."""
        raw_dir = Path(request.output_dir) / "raw"
        raw_dir.mkdir(parents=True, exist_ok=True)
        source_wav = Path(request.normalized_wav_path)

        if request.mode is SeparationMode.FAST_SIX_STEM:
            stems = self._run_fast_six_stem_pipeline(source_wav, raw_dir, on_progress)
        elif request.mode is SeparationMode.ULTRA_ROFORMER:
            stems = self._run_two_stage_pipeline(
                source_wav,
                raw_dir,
                self._roformer_model_name,
                "BS-RoFormer",
                "Isolating vocals with BS-RoFormer (high precision)...",
                use_autocast=True,
                on_progress=on_progress,
            )
        else:
            stems = self._run_two_stage_pipeline(
                source_wav,
                raw_dir,
                self._mdx_vocal_model_name,
                "UVR MDX-Net HQ4",
                "Isolating vocals with UVR MDX-Net HQ4 (CoreML accelerated)...",
                use_autocast=False,
                on_progress=on_progress,
            )

        if request.split_guitar and "guitar" in stems:
            stems = self._attach_guitar_sub_stems(stems, raw_dir, on_progress)

        return stems

    def _run_two_stage_pipeline(
        self,
        source_wav: Path,
        raw_dir: Path,
        vocal_model: str,
        vocal_model_label: str,
        vocal_message: str,
        use_autocast: bool,
        on_progress: ProgressCallback,
    ) -> dict[str, Path]:
        on_progress(
            JobStatus.SEPARATING_VOCALS,
            20,
            vocal_message,
            ProgressDetail(stage_progress=0, stage_detail=f"Initializing {vocal_model_label}..."),
        )
        vocal_outputs = self._run_audio_separator(
            input_path=source_wav,
            output_dir=raw_dir / "stage1_vocals",
            model_filename=vocal_model,
            model_label=vocal_model_label,
            stage_status=JobStatus.SEPARATING_VOCALS,
            stage_message=vocal_message,
            progress_start=20,
            progress_end=50,
            use_autocast=use_autocast,
            on_progress=on_progress,
        )
        vocals_path = vocal_outputs.get("vocals")
        instrumental_path = vocal_outputs.get("instrumental")
        if vocals_path is None or instrumental_path is None:
            raise SeparationError(
                f"Model '{vocal_model}' did not produce expected vocals/instrumental outputs."
            )

        instrument_msg = "Extracting drums, bass, guitar, piano, and other with HT-Demucs 6-stem..."
        on_progress(
            JobStatus.SEPARATING_INSTRUMENTS,
            52,
            instrument_msg,
            ProgressDetail(stage_progress=0, stage_detail="Initializing HT-Demucs 6-stem..."),
        )
        instrument_outputs = self._run_audio_separator(
            input_path=instrumental_path,
            output_dir=raw_dir / "stage2_instruments",
            model_filename=self._demucs_model_name,
            model_label="HT-Demucs 6-stem",
            stage_status=JobStatus.SEPARATING_INSTRUMENTS,
            stage_message=instrument_msg,
            progress_start=52,
            progress_end=76,
            use_autocast=False,
            on_progress=on_progress,
        )

        merged: dict[str, Path] = {"vocals": vocals_path}
        for stem_id in ("drums", "bass", "guitar", "piano", "other"):
            if stem_id in instrument_outputs:
                merged[stem_id] = instrument_outputs[stem_id]
        return merged

    def _run_fast_six_stem_pipeline(
        self, source_wav: Path, raw_dir: Path, on_progress: ProgressCallback
    ) -> dict[str, Path]:
        fast_msg = "Extracting 6 stems with HT-Demucs (Apple Silicon MPS)..."
        on_progress(
            JobStatus.SEPARATING_INSTRUMENTS,
            20,
            fast_msg,
            ProgressDetail(stage_progress=0, stage_detail="Initializing HT-Demucs 6-stem..."),
        )
        outputs = self._run_audio_separator(
            input_path=source_wav,
            output_dir=raw_dir / "demucs_6s",
            model_filename=self._demucs_model_name,
            model_label="HT-Demucs 6-stem",
            stage_status=JobStatus.SEPARATING_INSTRUMENTS,
            stage_message=fast_msg,
            progress_start=20,
            progress_end=76,
            use_autocast=False,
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
