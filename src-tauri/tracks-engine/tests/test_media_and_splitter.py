"""Behavioral tests for FFmpeg media ingestion, stem output mapping, and guitar splitting."""

from __future__ import annotations

import subprocess
from pathlib import Path

import numpy as np
import pytest

from app.config import DEFAULT_ALLOWED_EXTENSIONS
from app.engines.ensemble import map_separator_outputs
from app.engines.guitar_splitter import separate_lead_and_rhythm
from app.errors import UnsupportedMediaError
from app.services.media import extract_normalized_wav, probe_media, validate_filename

ALLOWED = DEFAULT_ALLOWED_EXTENSIONS


def _generate_fixture(command: list[str]) -> None:
    subprocess.run(command, check=True, capture_output=True)


def test_should_accept_supported_audio_and_video_extensions() -> None:
    assert validate_filename("song.MP3", ALLOWED) == ".mp3"
    assert validate_filename("clip.mp4", ALLOWED) == ".mp4"
    assert validate_filename("track.m4a", ALLOWED) == ".m4a"
    assert validate_filename("master.wav", ALLOWED) == ".wav"
    assert validate_filename("lossless.FLAC", ALLOWED) == ".flac"
    assert validate_filename("vorbis.ogg", ALLOWED) == ".ogg"
    assert validate_filename("audio.oga", ALLOWED) == ".oga"
    assert validate_filename("podcast_jam.opus", ALLOWED) == ".opus"


def test_should_extract_normalized_stereo_wav_from_flac_ogg_and_opus(tmp_path: Path) -> None:
    fixtures = [
        ("sample.flac", ["-c:a", "flac"]),
        ("sample.ogg", ["-c:a", "libvorbis"]),
        ("sample.opus", ["-c:a", "libopus"]),
    ]
    for filename, codec_args in fixtures:
        src_path = tmp_path / filename
        _generate_fixture(
            [
                "ffmpeg",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:duration=1.2",
                *codec_args,
                str(src_path),
            ]
        )
        probe = probe_media(src_path)
        out_wav = extract_normalized_wav(src_path, tmp_path / f"{src_path.stem}_norm.wav", sample_rate=44100)
        out_probe = probe_media(out_wav)
        assert probe.has_audio is True
        assert probe.duration_seconds == pytest.approx(1.2, abs=0.25)
        assert out_probe.channels == 2
        assert out_probe.sample_rate == 44100


def test_should_reject_unsupported_extensions() -> None:
    with pytest.raises(UnsupportedMediaError):
        validate_filename("notes.txt", ALLOWED)
    with pytest.raises(UnsupportedMediaError):
        validate_filename("", ALLOWED)


def test_should_extract_normalized_stereo_wav_from_mp4_with_audio(tmp_path: Path) -> None:
    mp4_path = tmp_path / "video_song.mp4"
    _generate_fixture(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=black:s=64x64:d=1.5",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=1.5",
            "-c:v",
            "libx264",
            "-c:a",
            "aac",
            "-shortest",
            str(mp4_path),
        ]
    )

    probe = probe_media(mp4_path)
    out_wav = extract_normalized_wav(mp4_path, tmp_path / "normalized.wav", sample_rate=44100)
    out_probe = probe_media(out_wav)

    assert probe.has_audio is True
    assert probe.duration_seconds == pytest.approx(1.5, abs=0.25)
    assert out_probe.channels == 2
    assert out_probe.sample_rate == 44100


def test_should_reject_mp4_without_audio_stream(tmp_path: Path) -> None:
    silent_video = tmp_path / "video_only.mp4"
    _generate_fixture(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=blue:s=64x64:d=1",
            "-c:v",
            "libx264",
            str(silent_video),
        ]
    )

    with pytest.raises(UnsupportedMediaError, match="No audio track"):
        probe_media(silent_video)


def test_should_preserve_energy_and_separate_center_lead_from_wide_rhythm() -> None:
    sample_rate = 44100
    t = np.linspace(0.0, 2.0, sample_rate * 2, endpoint=False, dtype=np.float32)

    # Center-panned high melodic lead (880 Hz)
    lead_signal = 0.35 * np.sin(2.0 * np.pi * 880.0 * t)
    # Wide-panned low chordal rhythm (opposite phase in L/R -> pure Side channel)
    rhythm_signal = 0.25 * np.sin(2.0 * np.pi * 150.0 * t) + 0.2 * np.sin(2.0 * np.pi * 225.0 * t)

    left = lead_signal + rhythm_signal
    right = lead_signal - rhythm_signal
    stereo_mix = np.stack([left, right], axis=1).astype(np.float32)

    lead_est, rhythm_est = separate_lead_and_rhythm(stereo_mix, sample_rate)

    # Soft masks sum to 1, so lead + rhythm closely reconstructs the original guitar track
    reconstruction_error = float(np.mean(np.abs((lead_est + rhythm_est) - stereo_mix)))
    assert reconstruction_error < 0.01

    # Center melodic component should have higher correlation with lead_est than rhythm_est
    lead_mid = 0.5 * (lead_est[:, 0] + lead_est[:, 1])
    rhythm_side = 0.5 * (rhythm_est[:, 0] - rhythm_est[:, 1])
    assert float(np.sqrt(np.mean(lead_mid**2))) > 0.20
    assert float(np.sqrt(np.mean(rhythm_side**2))) > 0.18


def test_should_map_audio_separator_filenames_to_canonical_stems(tmp_path: Path) -> None:
    files = [
        "normalized_(Vocals)_model_bs_roformer_ep_317.wav",
        "normalized_(Instrumental)_model_bs_roformer_ep_317.wav",
        str(tmp_path / "song_(Instrumental)_bs_roformer_(Guitar)_htdemucs_6s.wav"),
        "song_(Vocals Cover)_(Drums)_htdemucs_6s.wav",
    ]
    mapped = map_separator_outputs(tmp_path, files)

    assert set(mapped.keys()) == {"vocals", "instrumental", "guitar", "drums"}
    assert mapped["guitar"] == tmp_path / "song_(Instrumental)_bs_roformer_(Guitar)_htdemucs_6s.wav"


def test_should_probe_and_normalize_flac_natively_without_ffmpeg(tmp_path: Path) -> None:
    import soundfile as sf

    flac_path = tmp_path / "riff.flac"
    sample_rate = 48000
    t = np.linspace(0.0, 0.5, sample_rate // 2, endpoint=False, dtype=np.float32)
    stereo = np.stack([0.25 * np.sin(2.0 * np.pi * 440.0 * t), 0.25 * np.cos(2.0 * np.pi * 440.0 * t)], axis=1)
    sf.write(str(flac_path), stereo, sample_rate)

    probe = probe_media(flac_path)
    assert probe.has_audio is True
    assert probe.sample_rate == 48000
    assert probe.channels == 2
    assert 0.45 <= probe.duration_seconds <= 0.55

    normalized = extract_normalized_wav(flac_path, tmp_path / "normalized.wav", sample_rate=44100)
    out_probe = probe_media(normalized)
    assert out_probe.sample_rate == 44100
    assert out_probe.channels == 2


def test_should_preserve_soundfile_error_when_fallback_fails(tmp_path: Path) -> None:
    from app.errors import MediaProcessingError

    corrupt_flac = tmp_path / "corrupt.flac"
    corrupt_flac.write_bytes(b"not a real flac file")

    with pytest.raises(MediaProcessingError, match="native soundfile probe also failed"):
        probe_media(corrupt_flac)

    with pytest.raises(MediaProcessingError, match="native soundfile decode also failed"):
        extract_normalized_wav(corrupt_flac, tmp_path / "out.wav")
