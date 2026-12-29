"""Pure-stdlib streaming download and SHA-256 verification helpers."""

from __future__ import annotations

import hashlib
import os
import tempfile
import urllib.request
from pathlib import Path
from typing import Callable

DEFAULT_CHUNK_SIZE = 64 * 1024


def compute_file_sha256(path: Path, chunk_size: int = 1024 * 1024) -> str:
    """Return the lowercase hexadecimal SHA-256 digest of `path`."""
    hasher = hashlib.sha256()
    with path.open("rb") as handle:
        while True:
            chunk = handle.read(chunk_size)
            if not chunk:
                break
            hasher.update(chunk)
    return hasher.hexdigest()


def verify_file_sha256(path: Path, expected_sha256: str, label: str = "file") -> str:
    """Verify `path` matches `expected_sha256`, raising `ValueError` on mismatch."""
    norm_expected = expected_sha256.strip().lower()
    actual = compute_file_sha256(path)
    if actual != norm_expected:
        raise ValueError(
            f"{label} SHA-256 checksum mismatch (expected {norm_expected}, got {actual})"
        )
    return actual


def download_file_verified(
    url: str,
    dest: Path,
    expected_sha256: str,
    *,
    timeout_sec: float = 60.0,
    label: str = "file",
    on_progress: Callable[[int, int | None], None] | None = None,
) -> Path:
    """Atomically download `url` into `dest` with bounded timeout and SHA-256 verification."""
    norm_expected = expected_sha256.strip().lower()
    dest.parent.mkdir(parents=True, exist_ok=True)
    request = urllib.request.Request(url, headers={"User-Agent": "guitarist.tools"})
    tmp_path: Path | None = None
    hasher = hashlib.sha256()

    try:
        with tempfile.NamedTemporaryFile(
            mode="wb",
            dir=dest.parent,
            prefix=f".{dest.name}.",
            suffix=".tmp",
            delete=False,
        ) as tmp_file:
            tmp_path = Path(tmp_file.name)
            with urllib.request.urlopen(request, timeout=timeout_sec) as response:
                content_length = response.headers.get("Content-Length")
                total_bytes = int(content_length) if content_length and content_length.isdigit() else None
                downloaded = 0
                while True:
                    chunk = response.read(DEFAULT_CHUNK_SIZE)
                    if not chunk:
                        break
                    tmp_file.write(chunk)
                    hasher.update(chunk)
                    downloaded += len(chunk)
                    if on_progress is not None:
                        on_progress(downloaded, total_bytes)

        actual = hasher.hexdigest()
        if actual != norm_expected:
            raise ValueError(
                f"{label} SHA-256 checksum mismatch (expected {norm_expected}, got {actual})"
            )

        os.replace(tmp_path, dest)
        tmp_path = None
        return dest
    finally:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)
