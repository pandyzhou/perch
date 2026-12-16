"""The GPU warm-up and a deployment use one installer. No Colab or network."""
import os
import sys
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))
import comfy_setup as setup  # noqa: E402


@unittest.skipUnless(sys.platform.startswith("linux"), "the installer targets Linux")
class ComfySetup(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.comfy = self.root / "ComfyUI"
        self.venv = self.root / "cg" / "comfy-venv"
        self.python = self.venv / "bin" / "python"
        self.marker = self.venv / ".cg-ready"
        paths = patch.multiple(setup, COMFY_DIR=self.comfy, PYTHON=self.python)
        paths.start()
        self.addCleanup(paths.stop)
        self.comfy.mkdir()
        for name in ("main.py", "requirements.txt", "manager_requirements.txt"):
            (self.comfy / name).write_text("# original\n")

    def test_only_one_install_even_when_another_process_is_preparing_it(self):
        # flock is per open file description on Linux. Hold the first writer
        # until the second caller has observed contention on another open().
        installing, waiting = threading.Event(), threading.Event()
        real_run = setup.run
        installs = []

        def command(args, what, timeout=300):
            if "pip" not in args:
                return real_run(args, what, timeout)
            installs.append(args)
            installing.set()
            self.assertTrue(waiting.wait(10))

        def step(text):
            if text.startswith("等待"):
                waiting.set()

        with patch.object(setup, "run", command), patch.object(setup, "step", step), ThreadPoolExecutor(2) as pool:
            first = pool.submit(setup.ensure)
            self.assertTrue(installing.wait(10))
            second = pool.submit(setup.ensure)
            first.result(timeout=15)
            second.result(timeout=15)
        self.assertEqual(len(installs), 1)
        self.assertEqual(installs[0][installs[0].index("--python") + 1], self.python)
        self.assertIn(self.comfy / "manager_requirements.txt", installs[0])
        self.assertIn("include-system-site-packages = true", (self.venv / "pyvenv.cfg").read_text())
        self.assertTrue(self.marker.is_file())
        for name in ("pip", "pip3"):
            launcher = self.python.with_name(name)
            self.assertTrue(os.access(launcher, os.X_OK))
            self.assertIn(str(self.python), launcher.read_text())

    def test_failure_then_retry_and_changed_dependencies(self):
        actual = setup.run
        pip = Mock(side_effect=[RuntimeError("安装 ComfyUI 依赖失败"), None, None, None])

        def command(args, what, timeout=300):
            return pip() if "pip" in args else actual(args, what, timeout)

        with patch.object(setup, "run", command):
            with self.assertRaisesRegex(RuntimeError, "依赖失败"):
                setup.ensure()
            self.assertFalse(self.marker.exists())
            setup.ensure()
            setup.ensure()
            self.assertEqual(pip.call_count, 2)
            (self.comfy / "manager_requirements.txt").write_text("changed")
            setup.ensure()
            self.assertEqual(pip.call_count, 3)
            with patch.object(setup.importlib.metadata, "version", return_value="new GPU stack"):
                setup.ensure()
            self.assertEqual(pip.call_count, 4)

    def test_old_shallow_checkout_gets_tags_without_switching_or_resetting(self):
        (self.comfy / ".git").mkdir()
        (self.comfy / "main.py").write_text("local changes")
        with patch.object(setup, "run", side_effect=["true", "", ""]) as run:
            setup.ensure_source()
        commands = [c.args[0] for c in run.call_args_list]
        self.assertEqual([c[3] for c in commands], ["rev-parse", "tag", "fetch"])
        self.assertIn("--tags", commands[-1])
        self.assertIn("--unshallow", commands[-1])
        self.assertNotIn("--force", commands[-1])
        self.assertEqual((self.comfy / "main.py").read_text(), "local changes")
        with patch.object(setup, "run", side_effect=["false", "v1.2.3"]) as run:
            setup.ensure_source()
        self.assertEqual(run.call_count, 2)

    def test_a_partial_download_is_not_published_and_a_partial_workspace_is_preserved(self):
        (self.comfy / "main.py").unlink()
        with self.assertRaisesRegex(RuntimeError, "未覆盖"):
            setup.ensure_source()
        for file in self.comfy.iterdir():
            file.unlink()
        self.comfy.rmdir()

        def interrupted(args, what):
            self.assertNotIn("--depth", args)
            self.assertNotIn("--no-tags", args)
            args[-1].mkdir()
            (args[-1] / "main.py").touch()
            raise RuntimeError("下载失败")

        with patch.object(setup, "run", interrupted), self.assertRaisesRegex(RuntimeError, "下载失败"):
            setup.ensure_source()
        self.assertFalse(self.comfy.exists())
        self.assertEqual(list(self.root.iterdir()), [])

    def test_no_colab_package_overrides_reach_pip(self):
        overrides = {k: "outside" for k in ("PYTHONPATH", "PYTHONHOME", "PIP_USER", "PIP_PREFIX", "PIP_TARGET", "PIP_ROOT")}
        with patch.dict(os.environ, overrides), patch.object(setup.subprocess, "run", return_value=Mock(returncode=0, stdout="")) as run:
            setup.run(["pip"], "安装")
        env = run.call_args.kwargs["env"]
        self.assertFalse(overrides.keys() & env.keys())
        self.assertEqual(env["PYTHONNOUSERSITE"], "1")

    def test_preinstall_reports_only_an_outcome_and_has_a_deadline(self):
        root = self.venv.parent
        root.mkdir()
        for code, result in ((0, "ok"), (1, "failed"), (124, "timeout")):
            with patch.object(setup.subprocess, "call", return_value=code) as run:
                self.assertEqual(setup.preinstall("123"), code)
            cmd = run.call_args.args[0]
            self.assertEqual(cmd[0], "timeout")
            self.assertIn("--kill-after=15s", cmd)
            self.assertNotIn("--preinstall", cmd)
            self.assertEqual((root / "comfy-setup-123.result").read_text(), result)
