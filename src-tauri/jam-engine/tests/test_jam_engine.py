"""Behavioral tests for the Magenta MRT3 Jam engine protocol, session, and TCP server."""

from __future__ import annotations

import json
import socket
import threading
from typing import Any

import numpy as np
import pytest

from app.protocol import (
    MSG_AUDIO_IN,
    MSG_AUDIO_OUT,
    MSG_CONFIG,
    MSG_METRICS,
    MSG_READY,
    MSG_RESET,
    MSG_SHUTDOWN,
    MSG_STATUS,
    read_frame,
    write_frame,
    write_json_frame,
)
from app.server import JamTcpServer
from app.session import (
    CHANNELS,
    FRAME_BYTES,
    FRAME_SAMPLES,
    JamConfig,
    JamInferenceSession,
    RealMrt3Backend,
)


class FakeMrt3Backend:
    """Deterministic lightweight stand-in for MagentaRTA2AMlxfn."""

    def __init__(self) -> None:
        self.embedded_prompts: list[str] = []
        self.last_config: JamConfig | None = None

    def embed_style(self, prompt: str) -> list[int]:
        self.embedded_prompts.append(prompt)
        return [len(prompt)]

    def generate_frame(
        self,
        samples: np.ndarray,
        config: JamConfig,
        style: Any,
        state: Any,
    ) -> tuple[np.ndarray, int]:
        self.last_config = config
        step = 1 if state is None else int(state) + 1
        # Scale input by 0.5 to prove audio round-trips cleanly.
        return (samples * 0.5).astype(np.float32), step


def test_config_validation_clamps_ranges_and_rejects_unknown_roles() -> None:
    base = JamConfig()
    updated = JamConfig.from_patch(
        base,
        {
            "prompt": "  funk bassline  ",
            "role": "drums",
            "temperature": 9.9,
            "topK": 0,
            "cfgMusiccoca": 10.0,
            "cfgAudio": -5.0,
            "cfgRole": 2.5,
        },
    )
    assert updated.prompt == "funk bassline"
    assert updated.role == "drums"
    assert updated.temperature == 2.0
    assert updated.top_k == 1
    assert updated.cfg_musiccoca == 4.0
    assert updated.cfg_audio == 0.0
    assert updated.cfg_role == 2.5

    with pytest.raises(ValueError, match="Unsupported MRT3 accompaniment role"):
        JamConfig.from_patch(base, {"role": "kazoo"})


def test_session_caches_style_embeddings_and_resets_stream_state() -> None:
    backend = FakeMrt3Backend()
    session = JamInferenceSession(backend, async_style_embed=False)
    assert len(backend.embedded_prompts) == 1

    # Changing role without changing prompt must not re-embed style.
    session.apply_config({"role": "bass"})
    assert len(backend.embedded_prompts) == 1

    # Changing prompt embeds once and caches for later reuse.
    session.apply_config({"prompt": "lofi chillhop"})
    assert len(backend.embedded_prompts) == 2
    session.apply_config({"prompt": "lofi chillhop"})
    assert len(backend.embedded_prompts) == 2

    pcm = np.full((FRAME_SAMPLES, CHANNELS), 0.4, dtype="<f4").tobytes()
    res1 = session.process_pcm_frame(pcm)
    assert len(res1.pcm_bytes) == FRAME_BYTES
    assert res1.frames_generated == 1
    out = np.frombuffer(res1.pcm_bytes, dtype="<f4").reshape((FRAME_SAMPLES, CHANNELS))
    assert np.allclose(out, 0.2, atol=1e-5)

    session.reset()
    assert session.frames_generated == 0
    session.close()


def test_session_embeds_uncached_prompt_asynchronously_without_blocking() -> None:
    gate = threading.Event()

    class SlowStyleBackend(FakeMrt3Backend):
        def embed_style(self, prompt: str) -> list[int]:
            if prompt == "slow ambient pads":
                gate.wait(timeout=2.0)
            return super().embed_style(prompt)

    backend = SlowStyleBackend()
    session = JamInferenceSession(backend, async_style_embed=True)
    try:
        # Must return immediately while embed_style waits on gate.
        session.apply_config({"prompt": "slow ambient pads"})
        assert "slow ambient pads" not in backend.embedded_prompts
        gate.set()
        for _ in range(50):
            if "slow ambient pads" in backend.embedded_prompts:
                break
            threading.Event().wait(0.01)
        assert "slow ambient pads" in backend.embedded_prompts
    finally:
        gate.set()
        session.close()


def test_session_serializes_concurrent_async_and_sync_embed_style_calls() -> None:
    entered_async = threading.Event()
    release_async = threading.Event()
    active_calls = 0
    max_concurrent = 0
    counter_lock = threading.Lock()

    class TrackingBackend(FakeMrt3Backend):
        def embed_style(self, prompt: str) -> list[int]:
            nonlocal active_calls, max_concurrent
            with counter_lock:
                active_calls += 1
                max_concurrent = max(max_concurrent, active_calls)
            try:
                if prompt == "async prompt":
                    entered_async.set()
                    release_async.wait(timeout=2.0)
                return super().embed_style(prompt)
            finally:
                with counter_lock:
                    active_calls -= 1

    backend = TrackingBackend()
    session = JamInferenceSession(backend, async_style_embed=True)
    try:
        session.apply_config({"prompt": "async prompt"})
        assert entered_async.wait(timeout=2.0)

        sync_done = threading.Event()

        def _run_reset_sync() -> None:
            session.apply_config({"prompt": "sync reset prompt", "resetState": True})
            sync_done.set()

        t = threading.Thread(target=_run_reset_sync, daemon=True)
        t.start()
        threading.Event().wait(0.05)
        assert not sync_done.is_set()
        release_async.set()
        t.join(timeout=2.0)
        assert sync_done.is_set()
        assert max_concurrent == 1
    finally:
        release_async.set()
        session.close()


def test_tcp_server_round_trips_config_audio_reset_and_shutdown() -> None:
    backend = FakeMrt3Backend()
    ready_port: list[int] = []
    ready_event = threading.Event()

    def _on_ready(port: int) -> None:
        ready_port.append(port)
        ready_event.set()

    server = JamTcpServer(
        host="127.0.0.1",
        port=0,
        backend_factory=lambda on_status: (on_status("warming_up", "fake"), backend)[1],
    )
    thread = threading.Thread(target=server.serve_forever, args=(_on_ready,), daemon=True)
    thread.start()
    assert ready_event.wait(timeout=3.0)

    with socket.create_connection(("127.0.0.1", ready_port[0]), timeout=3.0) as client:
        # Initial warming_up status then READY
        msg_type, _ = read_frame(client) or (0, b"")
        assert msg_type == MSG_STATUS
        msg_type, payload = read_frame(client) or (0, b"")
        assert msg_type == MSG_READY
        ready_info = json.loads(payload.decode("utf-8"))
        assert ready_info["model"] == "mrt3_base"
        assert ready_info["sampleRate"] == 48_000

        # Live config update
        write_json_frame(client, MSG_CONFIG, {"prompt": "bossa nova", "role": "bass+drums"})
        msg_type, _ = read_frame(client) or (0, b"")
        assert msg_type == MSG_STATUS
        assert backend.last_config is None

        # Audio frame in -> METRICS (frame #1 emits metrics) then AUDIO_OUT
        pcm_in = np.full((FRAME_SAMPLES, CHANNELS), 0.25, dtype="<f4").tobytes()
        write_frame(client, MSG_AUDIO_IN, pcm_in)
        msg_type, metrics_raw = read_frame(client) or (0, b"")
        assert msg_type == MSG_METRICS
        metrics = json.loads(metrics_raw.decode("utf-8"))
        assert metrics["framesGenerated"] == 1
        assert metrics["activePrompt"] == "bossa nova"
        assert metrics["activeRole"] == "bass+drums"
        msg_type, pcm_out = read_frame(client) or (0, b"")
        assert msg_type == MSG_AUDIO_OUT
        assert len(pcm_out) == FRAME_BYTES

        # Reset + Shutdown
        write_frame(client, MSG_RESET, b"")
        msg_type, _ = read_frame(client) or (0, b"")
        assert msg_type == MSG_STATUS
        write_frame(client, MSG_SHUTDOWN, b"")

    thread.join(timeout=3.0)
    assert not thread.is_alive()


def test_real_backend_rejects_unknown_mlxfn_name() -> None:
    with pytest.raises(ValueError, match="Unsupported Magenta MRT3 model"):
        RealMrt3Backend(mlxfn_name="../evil")

    with pytest.raises(ValueError, match="Unsupported Magenta MRT3 model"):
        RealMrt3Backend(mlxfn_name="mrt3_unknown")


def test_tcp_server_reports_selected_q4_model_in_ready_payload() -> None:
    backend = FakeMrt3Backend()
    ready_port: list[int] = []
    ready_event = threading.Event()

    def _on_ready(port: int) -> None:
        ready_port.append(port)
        ready_event.set()

    server = JamTcpServer(
        host="127.0.0.1",
        port=0,
        model_name="mrt3_base_q4_g64",
        backend_factory=lambda on_status: (on_status("warming_up", "fake"), backend)[1],
    )
    thread = threading.Thread(target=server.serve_forever, args=(_on_ready,), daemon=True)
    thread.start()
    assert ready_event.wait(timeout=3.0)

    with socket.create_connection(("127.0.0.1", ready_port[0]), timeout=3.0) as client:
        msg_type, _ = read_frame(client) or (0, b"")
        assert msg_type == MSG_STATUS
        msg_type, payload = read_frame(client) or (0, b"")
        assert msg_type == MSG_READY
        ready_info = json.loads(payload.decode("utf-8"))
        assert ready_info["model"] == "mrt3_base_q4_g64"
        write_frame(client, MSG_SHUTDOWN, b"")

    thread.join(timeout=3.0)
    assert not thread.is_alive()


def test_valid_mlxfn_names_include_all_five_variants() -> None:
    from app.session import VALID_MLXFN_NAMES

    for expected in (
        "mrt3_base",
        "mrt3_q8_cb8",
        "mrt3_q6_g64",
        "mrt3_mixed_d8_b5",
        "mrt3_base_q4_g64",
    ):
        assert expected in VALID_MLXFN_NAMES
