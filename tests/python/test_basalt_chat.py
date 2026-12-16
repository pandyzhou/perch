"""Exercise the bundled Basalt launcher without a GPU, network or external packages."""
import hashlib
import io
import json
import os
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "src"))
sys.path.insert(0, str(REPO / "plugins/basalt-chat"))
import basalt_chat as basalt  # noqa: E402


class BasaltChat(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.work = Path(tmp.name)
        self.root = self.work / basalt.RELEASE
        self.settings = dict(context=1048576, parallel=4, cache_gib=64, cache_slots=64,
                             kv="int8", ple_io="ram", drafter="dflash2", vision=True, model_name="Qwen4-35B-A3B")
        self.enterContext(patch.dict(os.environ, CG_WORK=str(self.work), CG_PORT="46543",
                                     CG_SETTINGS=str(self.work / "settings.json"), MODEL_FILE="Qwen4-35B-A3B-MXFP8.basalt"))
        self.enterContext(patch.object(basalt.cg, "step"))
        self.enterContext(patch.object(basalt.cg, "log"))
        self.run = self.enterContext(patch.object(basalt.cg, "run", return_value="12.0\n"))
        self.download = self.enterContext(patch.object(basalt.cg, "download"))
        self.execute = self.enterContext(patch.object(basalt.os, "execve"))

    def launch(self, action, **settings):
        Path(os.environ["CG_SETTINGS"]).write_text(json.dumps({**self.settings, **settings}), encoding="utf-8")
        basalt.main(action)

    def test_other_gpu_fails_before_any_download(self):
        with patch.object(sys, "platform", "linux"), patch.object(basalt.platform, "machine", return_value="x86_64"):
            self.run.return_value = "9.0\n"
            with self.assertRaisesRegex(RuntimeError, "G4"):
                self.launch("setup")
            self.download.assert_not_called()
            self.execute.assert_not_called()

    def test_verified_archive_and_interrupted_install_are_reused(self):
        archive = self.work / (basalt.RELEASE + ".tar.gz")
        with tarfile.open(archive, "w:gz") as tar:
            for name in ("bin/basalt", "requirements.txt"):
                info = tarfile.TarInfo(f"{basalt.RELEASE}/{name}")
                info.size = 4
                tar.addfile(info, io.BytesIO(b"stub"))
        self.download.return_value = False
        digest = hashlib.sha256(archive.read_bytes()).hexdigest()
        with patch.object(basalt, "SHA256", digest), patch.object(basalt, "check_machine"):
            self.run.side_effect = ["v0.7.2", "", RuntimeError("安装失败")]
            with self.assertRaisesRegex(RuntimeError, "安装失败"):
                self.launch("setup")
            self.assertFalse((self.root / ".cg-ready").exists())
            self.assertFalse(archive.exists())
            self.run.side_effect = None
            python = self.root / ".venv/bin/python"
            python.parent.mkdir(parents=True)
            python.touch()
            self.launch("setup")
            self.assertIn(python, self.run.call_args.args[0])
            self.assertIn(self.root / "requirements.txt", self.run.call_args.args[0])
            self.run.reset_mock()
            self.launch("setup")
            self.run.assert_called_once()  # version check only
            self.download.assert_called_once()
            self.assertEqual(self.download.call_args.kwargs["sha256"], digest)

    def test_bad_cached_archive_is_never_extracted(self):
        archive = self.work / (basalt.RELEASE + ".tar.gz")
        archive.write_bytes(b"broken")
        self.download.return_value = False
        with self.assertRaisesRegex(RuntimeError, "校验失败"):
            basalt.unpack(self.work)
        self.assertFalse(archive.exists())
        self.assertFalse(self.root.exists())

    def test_default_service_uses_only_the_local_agent_port(self):
        self.launch("serve")
        exe, cmd, env = self.execute.call_args.args
        self.assertEqual(exe, str(self.root / "bin/basalt"))
        self.assertEqual(cmd[:2], [exe, "serve"])
        values = dict(zip(cmd[2::2], cmd[3::2], strict=True))
        self.assertEqual(values, {
            "--host": "127.0.0.1", "--port": "46543", "--python": str(self.root / ".venv/bin/python"),
            "--model": str(self.work / "models/Qwen4-35B-A3B-MXFP8.basalt"), "--alias": "Qwen4-35B-A3B",
            "--max-context": "1048576", "--max-running": "4", "--kv": "int8", "--ple-io": "ram",
            "--conversation-cache-mib": "65536", "--conversation-cache-slots": "64",
            "--drafter": "dflash2", "--vision": "dynamic",
        })
        self.assertNotIn("PYTHONPATH", env)
        self.assertTrue(env["LD_LIBRARY_PATH"].startswith("/usr/local/cuda/lib64"))

    def test_custom_settings_and_cache_off_survive_restart(self):
        os.environ["MODEL_FILE"] = "Qwen4-35B-A3B-NVFP4.basalt"
        self.launch("serve", context=131072.0, parallel=2, cache_gib=0, vision=False, drafter="off",
                    kv="fp16", ple_io="direct", model_name="qwen-fast")
        cmd = self.execute.call_args.args[1]
        values = dict(zip(cmd[2::2], cmd[3::2], strict=True))
        self.assertEqual(values["--model"], str(self.work / "models/Qwen4-35B-A3B-NVFP4.basalt"))
        self.assertEqual(values["--alias"], "qwen-fast")
        self.assertEqual(values["--max-context"], "131072")
        self.assertEqual(values["--max-running"], "2")
        self.assertEqual(values["--conversation-cache-mib"], "0")
        self.assertEqual(values["--spec"], "0")
        self.assertEqual(values["--kv"], "fp16")
        self.assertEqual(values["--ple-io"], "direct")
        for flag in ("--conversation-cache-slots", "--drafter", "--vision"):
            self.assertNotIn(flag, cmd)
        basalt.main("serve")
        self.assertEqual(self.execute.call_args.args[1], cmd)

    def test_fractional_concurrency_is_refused_before_setup(self):
        with self.assertRaisesRegex(ValueError, "并发请求数"):
            self.launch("setup", parallel=1.25)
        self.run.assert_not_called()
        self.download.assert_not_called()
