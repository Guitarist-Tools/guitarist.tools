"""Binary length-prefixed framing protocol over localhost TCP for the Jam sidecar."""

from __future__ import annotations

import json
import socket
import struct
from typing import Any

HEADER_FORMAT = "<BI"
HEADER_SIZE = struct.calcsize(HEADER_FORMAT)
MAX_PAYLOAD_BYTES = 1_048_576  # 1 MiB safety cap

# Rust -> Python messages
MSG_CONFIG = 0x01
MSG_AUDIO_IN = 0x02
MSG_RESET = 0x03
MSG_SHUTDOWN = 0x04

# Python -> Rust messages
MSG_READY = 0x10
MSG_AUDIO_OUT = 0x11
MSG_METRICS = 0x12
MSG_ERROR = 0x13
MSG_STATUS = 0x14


def recv_exact(sock: socket.socket, count: int) -> bytes | None:
    """Read exactly `count` bytes from `sock`, returning None on clean EOF."""
    chunks: list[bytes] = []
    remaining = count
    while remaining > 0:
        chunk = sock.recv(remaining)
        if not chunk:
            if not chunks:
                return None
            raise ConnectionError("Unexpected EOF while reading framed message")
        chunks.append(chunk)
        remaining -= len(chunk)
    return b"".join(chunks)


def read_frame(sock: socket.socket) -> tuple[int, bytes] | None:
    """Read one `(msg_type, payload)` frame from `sock`, or None on clean EOF."""
    header = recv_exact(sock, HEADER_SIZE)
    if header is None:
        return None
    msg_type, length = struct.unpack(HEADER_FORMAT, header)
    if length > MAX_PAYLOAD_BYTES:
        raise ValueError(f"Frame payload length {length} exceeds cap {MAX_PAYLOAD_BYTES}")
    if length == 0:
        return msg_type, b""
    payload = recv_exact(sock, length)
    if payload is None:
        raise ConnectionError("Unexpected EOF inside framed payload")
    return msg_type, payload


def write_frame(sock: socket.socket, msg_type: int, payload: bytes) -> None:
    """Write one framed message atomically to `sock`."""
    if len(payload) > MAX_PAYLOAD_BYTES:
        raise ValueError(f"Outgoing payload length {len(payload)} exceeds cap")
    header = struct.pack(HEADER_FORMAT, msg_type, len(payload))
    sock.sendall(header + payload)


def write_json_frame(sock: socket.socket, msg_type: int, body: dict[str, Any]) -> None:
    """Serialize `body` as compact UTF-8 JSON and send it as a framed message."""
    encoded = json.dumps(body, separators=(",", ":")).encode("utf-8")
    write_frame(sock, msg_type, encoded)
