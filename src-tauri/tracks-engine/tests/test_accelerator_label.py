"""Accelerator label detection tests for the health endpoint."""

from __future__ import annotations

from types import SimpleNamespace

from app.engines.torch_runtime import accelerator_label_from_torch


def _torch(
    *,
    hip: str | None = None,
    xpu: str | None = None,
    cuda_available: bool = False,
    xpu_available: bool = False,
):
    return SimpleNamespace(
        version=SimpleNamespace(hip=hip, xpu=xpu),
        cuda=SimpleNamespace(is_available=lambda: cuda_available),
        xpu=(
            SimpleNamespace(is_available=lambda: xpu_available)
            if xpu is not None
            else None
        ),
    )


def test_rocm_label_when_hip_build_has_a_usable_gpu() -> None:
    torch = _torch(hip="7.2.53211", cuda_available=True)

    assert accelerator_label_from_torch(torch) == "ROCm GPU"


def test_rocm_build_without_a_usable_gpu_falls_back_to_cpu() -> None:
    torch = _torch(hip="7.2.53211", cuda_available=False)

    assert accelerator_label_from_torch(torch) == "CPU"


def test_cuda_label_when_cuda_is_available() -> None:
    assert accelerator_label_from_torch(_torch(cuda_available=True)) == "CUDA GPU"


def test_xpu_label_when_xpu_is_available() -> None:
    torch = _torch(xpu="1.3.0", xpu_available=True)

    assert accelerator_label_from_torch(torch) == "XPU GPU"


def test_xpu_build_without_a_usable_gpu_falls_back_to_cpu() -> None:
    torch = _torch(xpu="1.3.0", xpu_available=False)

    assert accelerator_label_from_torch(torch) == "CPU"


def test_cpu_label_when_no_accelerator_is_available() -> None:
    assert accelerator_label_from_torch(_torch()) == "CPU"
