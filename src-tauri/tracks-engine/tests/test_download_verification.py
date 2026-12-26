"""Unit tests for SHA-256 verification and safe atomic downloads."""

from __future__ import annotations

import hashlib
import http.server
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.engines.beat_tracker import BEAT_THIS_CHECKPOINT_SHA256, BeatThisTracker
from app.engines.download_verify import compute_file_sha256, download_file_verified
from app.engines.tab_extractor import basic_pitch_onnx
from app.errors import BeatAnalysisError


def _start_server(payload: bytes, delay_sec: float = 0.0) -> tuple[str, threading.Thread, http.server.ThreadingHTTPServer]:
    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802
            if delay_sec > 0:
                time.sleep(delay_sec)
            self.send_response(200)
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            try:
                self.wfile.write(payload)
            except BrokenPipeError:
                pass

        def log_message(self, format: str, *args: object) -> None:  # noqa: A002
            return

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    host, port = server.server_address
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return f"http://{host}:{port}/artifact.bin", thread, server


def test_download_file_verified_accepts_valid_digest_and_rejects_mismatch(tmp_path: Path) -> None:
    payload = b"verified-model-payload"
    valid_sha = hashlib.sha256(payload).hexdigest()
    url, thread, server = _start_server(payload)
    try:
        good_dest = tmp_path / "models" / "good.bin"
        download_file_verified(url, good_dest, valid_sha, timeout_sec=5.0, label="test")
        assert good_dest.read_bytes() == payload
        assert compute_file_sha256(good_dest) == valid_sha

        bad_dest = tmp_path / "models" / "bad.bin"
        with pytest.raises(ValueError, match="SHA-256 checksum mismatch"):
            download_file_verified(url, bad_dest, "0" * 64, timeout_sec=5.0, label="test")
        assert not bad_dest.exists()
        assert list(bad_dest.parent.glob("*.tmp")) == []
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2.0)


def test_download_file_verified_enforces_timeout_and_cleans_temp_file(tmp_path: Path) -> None:
    url, thread, server = _start_server(b"slow-bytes", delay_sec=0.5)
    try:
        dest = tmp_path / "timeout.bin"
        with pytest.raises(TimeoutError):
            download_file_verified(url, dest, "0" * 64, timeout_sec=0.05, label="slow")
        assert not dest.exists()
        assert list(tmp_path.glob("*.tmp")) == []
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2.0)


def test_beat_this_tracker_rejects_unpinned_and_tampered_checkpoints(tmp_path: Path) -> None:
    unpinned = BeatThisTracker(models_cache_dir=tmp_path, model_name="unknown-model")
    fake_torch = SimpleNamespace(
        hub=SimpleNamespace(download_url_to_file=lambda _u, _p, progress=False: None)
    )
    with pytest.raises(BeatAnalysisError, match="without pinned SHA-256"):
        unpinned._resolve_checkpoint_file(fake_torch)

    def write_tampered(_url: str, path: str, progress: bool = False) -> None:
        Path(path).write_bytes(b"corrupt-checkpoint")

    tracker = BeatThisTracker(models_cache_dir=tmp_path, model_name="final0")
    tampered_torch = SimpleNamespace(hub=SimpleNamespace(download_url_to_file=write_tampered))
    with pytest.raises(BeatAnalysisError, match="SHA-256 checksum mismatch"):
        tracker._resolve_checkpoint_file(tampered_torch)

    cache_dir = tmp_path / "beat_this"
    assert not (cache_dir / "beat_this-final0.ckpt").exists()
    assert list(cache_dir.glob("*.tmp")) == []

    # Matching digest succeeds and returns cached file on subsequent lookup.
    good_payload = b"valid-beat-this-bytes" * 60_000  # > 1 MB
    good_sha = hashlib.sha256(good_payload).hexdigest()
    orig_sha = BEAT_THIS_CHECKPOINT_SHA256["final0"]
    BEAT_THIS_CHECKPOINT_SHA256["final0"] = good_sha
    calls = 0
    try:
        def write_valid(_url: str, path: str, progress: bool = False) -> None:
            nonlocal calls
            calls += 1
            Path(path).write_bytes(good_payload)

        valid_torch = SimpleNamespace(hub=SimpleNamespace(download_url_to_file=write_valid))
        ckpt = tracker._resolve_checkpoint_file(valid_torch)
        assert ckpt.is_file()
        assert calls == 1

        # Second call reuses verified cached file without re-downloading.
        assert tracker._resolve_checkpoint_file(valid_torch) == ckpt
        assert calls == 1
    finally:
        BEAT_THIS_CHECKPOINT_SHA256["final0"] = orig_sha


def test_basic_pitch_model_url_pinned_and_rejects_tampered_download(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert "/main/" not in basic_pitch_onnx.NMP_ONNX_URL
    assert basic_pitch_onnx.NMP_ONNX_COMMIT in basic_pitch_onnx.NMP_ONNX_URL
    assert len(basic_pitch_onnx.NMP_ONNX_SHA256) == 64

    url, thread, server = _start_server(b"tampered-onnx-bytes")
    try:
        monkeypatch.setattr(basic_pitch_onnx, "NMP_ONNX_URL", url)
        monkeypatch.setattr(basic_pitch_onnx, "NMP_ONNX_SHA256", "a" * 64)
        with pytest.raises(ValueError, match="SHA-256 checksum mismatch"):
            basic_pitch_onnx.ensure_basic_pitch_model(tmp_path)
        bp_dir = tmp_path / "basic_pitch"
        assert not (bp_dir / "nmp.onnx").exists()
        assert list(bp_dir.glob("*.tmp")) == []
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2.0)
