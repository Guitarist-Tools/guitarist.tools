"""Vendored MIT-licensed inference core from facebookresearch/stem-fission.

See LICENSE and LICENSE_PupuM2D in this directory for full copyright and license terms.
"""

from .separator import CHANNELS, SAMPLE_RATE, Separator, SeparatorConfig

__all__ = [
    "AudioEncoder",
    "CHANNELS",
    "EncoderConfig",
    "MODELS",
    "Model",
    "SAMPLE_RATE",
    "Separator",
    "SeparatorConfig",
    "WEIGHTS_URL",
    "load_pretrained",
]


def __getattr__(name: str):
    if name in ("AudioEncoder", "EncoderConfig"):
        from . import encoder

        return getattr(encoder, name)
    if name in ("MODELS", "WEIGHTS_URL", "Model", "load_pretrained"):
        from . import models

        return getattr(models, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
