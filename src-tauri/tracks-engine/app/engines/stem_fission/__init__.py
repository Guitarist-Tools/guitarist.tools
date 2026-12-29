"""Vendored MIT-licensed inference core from facebookresearch/stem-fission.

See LICENSE and LICENSE_PupuM2D in this directory for full copyright and license terms.
"""

from .encoder import AudioEncoder, EncoderConfig
from .models import MODELS, WEIGHTS_URL, Model, load_pretrained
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
