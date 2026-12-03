"""Regression tests for single-attempt PyTorch loading and non-poisoning health probes (Issue #5)."""

from __future__ import annotations

import builtins
import sys
import types
import unittest
from pathlib import Path
from unittest import mock

# Ensure `app` package resolves when invoked via either pytest or `python -m unittest`.
_ENGINE_ROOT = Path(__file__).resolve().parents[1]
if str(_ENGINE_ROOT) not in sys.path:
    sys.path.insert(0, str(_ENGINE_ROOT))

from app.engines import torch_runtime


class TorchRuntimeGuardTests(unittest.TestCase):
    def setUp(self) -> None:
        torch_runtime._reset_state_for_tests()

    def tearDown(self) -> None:
        torch_runtime._reset_state_for_tests()

    def test_failed_torch_import_is_not_retried_and_preserves_original_error(self) -> None:
        attempts = 0
        real_import = builtins.__import__

        def failing_import(name: str, *args: object, **kwargs: object) -> object:
            nonlocal attempts
            if name == "torch":
                attempts += 1
                if attempts == 1:
                    raise OSError("libtorch_cpu.so: cannot open shared object file")
                raise ImportError("`torch` can only be initialized once per process")
            return real_import(name, *args, **kwargs)

        with mock.patch.dict(sys.modules, {}, clear=False):
            sys.modules.pop("torch", None)
            with mock.patch.object(builtins, "__import__", side_effect=failing_import):
                with self.assertRaises(RuntimeError) as first_ctx:
                    torch_runtime.load_torch()
                with self.assertRaises(RuntimeError) as second_ctx:
                    torch_runtime.load_torch()

        self.assertEqual(attempts, 1)
        self.assertIn("libtorch_cpu.so", str(first_ctx.exception))
        self.assertIn("libtorch_cpu.so", str(second_ctx.exception))
        self.assertNotIn("can only be initialized once", str(second_ctx.exception))

    def test_detect_accelerator_on_non_nvidia_linux_never_imports_torch_in_process(self) -> None:
        real_import = builtins.__import__

        def forbid_torch_import(name: str, *args: object, **kwargs: object) -> object:
            if name == "torch":
                raise AssertionError("detect_accelerator_label must not import torch in-process")
            return real_import(name, *args, **kwargs)

        with mock.patch.dict(sys.modules, {}, clear=False):
            sys.modules.pop("torch", None)
            with (
                mock.patch.object(torch_runtime.platform, "system", return_value="Linux"),
                mock.patch.object(torch_runtime.platform, "machine", return_value="x86_64"),
                mock.patch.object(torch_runtime.os.path, "exists", return_value=False),
                mock.patch.object(builtins, "__import__", side_effect=forbid_torch_import),
            ):
                label = torch_runtime.detect_accelerator_label()
                self.assertIsNone(torch_runtime.get_loaded_torch())

        self.assertEqual(label, "CPU")

    def test_get_loaded_torch_returns_existing_initialized_module_without_reimporting(self) -> None:
        fake_torch = types.ModuleType("torch")
        fake_torch.Tensor = object  # type: ignore[attr-defined]

        with mock.patch.dict(sys.modules, {"torch": fake_torch}, clear=False):
            self.assertIs(torch_runtime.get_loaded_torch(), fake_torch)
            self.assertIs(torch_runtime.load_torch(), fake_torch)


if __name__ == "__main__":
    unittest.main()
