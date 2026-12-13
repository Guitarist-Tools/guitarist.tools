"""Domain-specific exception hierarchy for audio ingestion and stem separation."""

from __future__ import annotations


class TracksError(Exception):
    """Base error for all Tracks domain failures."""

    status_code: int = 500

    def __init__(self, message: str, status_code: int | None = None) -> None:
        super().__init__(message)
        if status_code is not None:
            self.status_code = status_code


class UnsupportedMediaError(TracksError):
    """Raised when an uploaded file has an unsupported extension or unreadable stream."""

    status_code = 400


class FileTooLargeError(TracksError):
    """Raised when an uploaded media file exceeds configured size limits."""

    status_code = 413


class MediaProcessingError(TracksError):
    """Raised when FFmpeg fails to probe, extract, or encode audio."""

    status_code = 422


class SeparationError(TracksError):
    """Raised when a stem separation model fails during inference."""

    status_code = 500


class JobNotFoundError(TracksError):
    """Raised when a requested job ID does not exist."""

    status_code = 404


class StemNotFoundError(TracksError):
    """Raised when a requested stem does not exist for a job."""

    status_code = 404


class BeatMapNotFoundError(TracksError):
    """Raised when a beat map has not been generated for a job yet."""

    status_code = 404


class BeatAnalysisError(TracksError):
    """Raised when neural or DSP beat tracking fails."""

    status_code = 500


class ArtworkNotFoundError(TracksError):
    """Raised when no embedded artwork is available for a job."""

    status_code = 404


class JobCancelledError(TracksError):
    """Raised internally to abort an active job when it is deleted or cancelled."""

    status_code = 409


class JobBusyError(TracksError):
    """Raised when a job is already queued or running and cannot be re-separated."""

    status_code = 409


class SourceAudioUnavailableError(TracksError):
    """Raised when original or normalized audio is unavailable for re-separation."""

    status_code = 422
