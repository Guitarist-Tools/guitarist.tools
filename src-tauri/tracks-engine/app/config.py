"""Application configuration loaded from environment variables with safe defaults."""

from __future__ import annotations

import os
import platform
import sys
from dataclasses import dataclass
from pathlib import Path

DEFAULT_MAX_UPLOAD_BYTES = 200 * 1024 * 1024  # 200 MB
DEFAULT_SAMPLE_RATE = 44100
DEFAULT_ALLOWED_EXTENSIONS = frozenset(
    {".mp3", ".mp4", ".m4a", ".wav", ".flac", ".ogg", ".oga", ".opus"}
)
DEFAULT_CORS_ORIGINS = (
    "http://localhost:5179",
    "http://127.0.0.1:5179",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "tauri://localhost",
    "https://tauri.localhost",
    "http://tauri.localhost",
)
MDX_VOCAL_MODEL = "UVR-MDX-NET-Inst_HQ_4.onnx"
BS_ROFORMER_MODEL = "model_bs_roformer_ep_317_sdr_12.9755.ckpt"
BS_ROFORMER_SIX_STEM_MODEL = "BS-Roformer-SW.ckpt"
DEMUCS_SIX_STEM_MODEL = "htdemucs_6s.yaml"
BEAT_THIS_CHECKPOINT = "final0"


MIN_STEM_FISSION_MPS_MEMORY_BYTES = 12 * 1024 * 1024 * 1024  # 12 GiB unified memory
GPU_ACCELERATOR_LABELS = frozenset({"CUDA GPU", "ROCm GPU"})


def supports_roformer_six_stem() -> bool:
    """Return False on legacy Intel macOS where audio-separator is pinned to 0.24.1."""
    return not (sys.platform == "darwin" and platform.machine() == "x86_64")


def _total_physical_memory_bytes() -> int | None:
    """Return host physical memory in bytes when available via POSIX sysconf."""
    sysconf = getattr(os, "sysconf", None)
    if sysconf is None:
        return None
    try:
        page_size = int(sysconf("SC_PAGE_SIZE"))
        phys_pages = int(sysconf("SC_PHYS_PAGES"))
        if page_size > 0 and phys_pages > 0:
            return page_size * phys_pages
    except (OSError, ValueError):
        return None
    return None


def supports_stem_fission() -> bool:
    """Return True on hosts with GPU acceleration suitable for Stem Fission v1-Small."""
    if not supports_roformer_six_stem():
        return False
    if sys.platform == "darwin" and platform.machine() == "arm64":
        mem_bytes = _total_physical_memory_bytes()
        return mem_bytes is None or mem_bytes >= MIN_STEM_FISSION_MPS_MEMORY_BYTES
    from app.engines.torch_runtime import detect_accelerator_label

    return detect_accelerator_label() in GPU_ACCELERATOR_LABELS


@dataclass(frozen=True)
class AppSettings:
    """Immutable runtime settings for storage, media limits, and ML models."""

    storage_dir: Path
    models_cache_dir: Path
    database_path: Path
    max_upload_bytes: int = DEFAULT_MAX_UPLOAD_BYTES
    sample_rate: int = DEFAULT_SAMPLE_RATE
    allowed_extensions: frozenset[str] = DEFAULT_ALLOWED_EXTENSIONS
    cors_origins: tuple[str, ...] = DEFAULT_CORS_ORIGINS
    mdx_vocal_model_name: str = MDX_VOCAL_MODEL
    roformer_model_name: str = BS_ROFORMER_MODEL
    roformer_six_stem_model_name: str = BS_ROFORMER_SIX_STEM_MODEL
    demucs_model_name: str = DEMUCS_SIX_STEM_MODEL
    beat_model_name: str = BEAT_THIS_CHECKPOINT

    def ensure_directories(self) -> None:
        """Create required runtime directories if they do not yet exist."""
        self.storage_dir.mkdir(parents=True, exist_ok=True)
        self.models_cache_dir.mkdir(parents=True, exist_ok=True)
        self.database_path.parent.mkdir(parents=True, exist_ok=True)


def load_settings() -> AppSettings:
    """Build immutable settings from environment variables or workspace defaults."""
    project_root = Path(__file__).resolve().parents[2]
    storage_dir = Path(os.getenv("TRACKS_STORAGE_DIR", str(project_root / "storage")))
    models_cache_dir = Path(
        os.getenv("TRACKS_MODELS_DIR", str(project_root / "backend" / "models_cache"))
    )
    database_path = Path(
        os.getenv("TRACKS_DB_PATH", str(storage_dir / "jobs.sqlite3"))
    )
    max_upload_mb = int(os.getenv("TRACKS_MAX_UPLOAD_MB", "200"))

    return AppSettings(
        storage_dir=storage_dir,
        models_cache_dir=models_cache_dir,
        database_path=database_path,
        max_upload_bytes=max_upload_mb * 1024 * 1024,
    )
