"""Localhost TCP streaming server bridging Rust native audio with Magenta MRT3."""

from __future__ import annotations

import argparse
import json
import logging
import signal
import socket
import sys
import time
from typing import Callable

from app.protocol import (
    MSG_AUDIO_IN,
    MSG_AUDIO_OUT,
    MSG_CONFIG,
    MSG_ERROR,
    MSG_METRICS,
    MSG_READY,
    MSG_RESET,
    MSG_SHUTDOWN,
    MSG_STATUS,
    read_frame,
    write_frame,
    write_json_frame,
)
from app.session import (
    DEFAULT_MLXFN_NAME,
    FRAME_SAMPLES,
    SAMPLE_RATE,
    VALID_MLXFN_NAMES,
    JamInferenceSession,
    Mrt3Backend,
    RealMrt3Backend,
)

LOGGER = logging.getLogger("jam.server")
METRICS_EVERY_N_FRAMES = 4


class JamTcpServer:
    """Single-client localhost TCP server that keeps MRT3 warm across jam sessions."""

    def __init__(
        self,
        host: str,
        port: int,
        backend_factory: Callable[[Callable[[str, str], None]], Mrt3Backend],
        model_name: str = DEFAULT_MLXFN_NAME,
    ) -> None:
        self._host = host
        self._port = port
        self._backend_factory = backend_factory
        self._model_name = model_name
        self._session: JamInferenceSession | None = None
        self._load_ms: float = 0.0
        self._stop_requested = False

    def request_stop(self) -> None:
        self._stop_requested = True

    def serve_forever(self, ready_callback: Callable[[int], None] | None = None) -> None:
        """Bind TCP listener, serve sequential sessions, and exit on shutdown."""
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as server_sock:
            server_sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            server_sock.bind((self._host, self._port))
            server_sock.listen(1)
            server_sock.settimeout(0.5)
            bound_port = int(server_sock.getsockname()[1])
            if ready_callback:
                ready_callback(bound_port)

            while not self._stop_requested:
                try:
                    client_sock, _ = server_sock.accept()
                except TimeoutError:
                    continue
                except OSError:
                    break

                with client_sock:
                    client_sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                    self._handle_client(client_sock)
        if self._session is not None:
            self._session.close()

    def _ensure_session(self, client_sock: socket.socket) -> JamInferenceSession:
        if self._session is not None:
            self._session.reset()
            return self._session

        started = time.perf_counter()

        def _emit_status(stage: str, message: str) -> None:
            write_json_frame(client_sock, MSG_STATUS, {"stage": stage, "message": message})

        backend = self._backend_factory(_emit_status)
        self._session = JamInferenceSession(backend)
        self._load_ms = (time.perf_counter() - started) * 1000.0
        return self._session

    def _handle_client(self, client_sock: socket.socket) -> None:
        try:
            session = self._ensure_session(client_sock)
            write_json_frame(
                client_sock,
                MSG_READY,
                {
                    "model": self._model_name,
                    "sampleRate": SAMPLE_RATE,
                    "frameSamples": FRAME_SAMPLES,
                    "loadMs": round(self._load_ms, 1),
                    "activeRole": session.config.role,
                    "activePrompt": session.config.prompt,
                },
            )
            self._run_message_loop(client_sock, session)
        except (BrokenPipeError, ConnectionResetError, ConnectionError):
            LOGGER.info("Jam client disconnected cleanly")
        except Exception as exc:  # noqa: BLE001
            LOGGER.exception("Jam worker error")
            try:
                write_json_frame(client_sock, MSG_ERROR, {"message": str(exc)})
            except OSError:
                pass

    def _run_message_loop(
        self, client_sock: socket.socket, session: JamInferenceSession
    ) -> None:
        while not self._stop_requested:
            frame = read_frame(client_sock)
            if frame is None:
                return
            msg_type, payload = frame

            if msg_type == MSG_SHUTDOWN:
                self._stop_requested = True
                return
            if msg_type == MSG_RESET:
                session.reset()
                write_json_frame(
                    client_sock,
                    MSG_STATUS,
                    {"stage": "live", "message": "Musical context reset"},
                )
                continue
            if msg_type == MSG_CONFIG:
                patch = json.loads(payload.decode("utf-8"))
                cfg = session.apply_config(patch)
                write_json_frame(
                    client_sock,
                    MSG_STATUS,
                    {
                        "stage": "live",
                        "message": f"Accompaniment updated ({cfg.role or 'auto'})",
                    },
                )
                continue
            if msg_type == MSG_AUDIO_IN:
                result = session.process_pcm_frame(payload)
                if (
                    result.frames_generated == 1
                    or result.frames_generated % METRICS_EVERY_N_FRAMES == 0
                ):
                    write_json_frame(
                        client_sock,
                        MSG_METRICS,
                        {
                            "stepMs": round(result.step_ms, 2),
                            "rtf": round(result.rtf, 3),
                            "framesGenerated": result.frames_generated,
                            "activeRole": session.config.role,
                            "activePrompt": session.config.prompt,
                        },
                    )
                write_frame(client_sock, MSG_AUDIO_OUT, result.pcm_bytes)
                continue
            write_json_frame(
                client_sock,
                MSG_ERROR,
                {"message": f"Unknown jam protocol message type: {msg_type}"},
            )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Guitarist Tools Magenta MRT3 Jam Engine")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument(
        "--model-name",
        default=DEFAULT_MLXFN_NAME,
        choices=VALID_MLXFN_NAMES,
    )
    args = parser.parse_args(argv)

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        stream=sys.stderr,
    )

    server = JamTcpServer(
        host=args.host,
        port=args.port,
        model_name=args.model_name,
        backend_factory=lambda on_status: RealMrt3Backend(
            on_status=on_status,
            mlxfn_name=args.model_name,
        ),
    )

    def _on_signal(_signum: int, _frame: object) -> None:
        server.request_stop()

    signal.signal(signal.SIGTERM, _on_signal)
    signal.signal(signal.SIGINT, _on_signal)
    server.serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
