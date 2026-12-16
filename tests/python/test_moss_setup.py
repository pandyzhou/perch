"""MOSS setup under the machine's ComfyUI environment, without pip, git, GPU or network."""
import importlib.util
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

REPO = Path(__file__).resolve().parents[2]
MOSS = REPO / "plugins" / "moss-image"
sys.path.insert(0, str(REPO / "src"))
import cg  # noqa: E402


class MossSetup(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.comfy = root / "ComfyUI"
        self.comfy.mkdir()
        self.run_dir = root / "run"
        self.run_dir.mkdir()
        self.nodes = root / "state" / "custom_nodes.json"
        self.nodes.parent.mkdir()
        self.node = {"name": "node", "url": "https://example.org/node.git", "commit": "a" * 40}
        self.nodes.write_text(json.dumps([self.node]), encoding="utf-8")
        self.enterContext(patch.dict(os.environ, COMFY_DIR=str(self.comfy), CG_WORK=root.as_posix(),
                                     CG_RUN=str(self.run_dir), CG_COMFY_RUNNING="0"))
        # setup.py imports its siblings by name just like the agent's `python3 setup.py`.
        with patch.object(sys, "path", [str(MOSS), *sys.path]), patch.dict(sys.modules):
            for name in ("prepare", "background", "moss_data"):
                sys.modules.pop(name, None)
            spec = importlib.util.spec_from_file_location("moss_setup", MOSS / "setup.py")
            self.setup = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(self.setup)
            self.background = sys.modules["background"]
        self.setup.OLD_SENT = root / "old.json"
        self.runner = self.enterContext(patch.object(cg, "run"))
        self.enterContext(patch.object(cg, "step"))
        self.enterContext(patch.object(cg, "log"))
        self.warn = self.enterContext(patch.object(cg, "warn"))

    def test_running_service_defers_missing_nodes_and_keeps_deploying(self):
        os.environ["CG_COMFY_RUNNING"] = "1"
        missing = dict(self.node, name="missing")
        self.nodes.write_text(json.dumps([missing, self.node]), encoding="utf-8")
        with patch.object(self.setup.prepare, "main") as prepare:
            self.setup.main()
            prepare.assert_called_once()
        nodes = self.comfy / "custom_nodes"
        self.assertFalse(nodes.exists())
        self.assertIn("missing", self.warn.call_args.args[0])
        self.assertIn("队列空闲", self.warn.call_args.args[0])
        d = nodes / "node"
        d.mkdir(parents=True)
        (d / "requirements.txt").touch()
        self.setup.install_nodes()
        self.runner.assert_not_called()
        self.assertEqual(list(nodes.iterdir()), [d])
        self.assertEqual(json.loads(self.nodes.read_text()), [missing, self.node])

    def test_installs_nodes_only_before_starting_then_runs_prepare(self):
        def install(cmd, what, **kwargs):
            if cmd[:2] == ["git", "clone"]:
                d = Path(cmd[-1])
                d.mkdir()
                (d / "requirements.txt").touch()

        self.runner.side_effect = install
        with patch.object(self.setup.prepare, "main") as prepare:
            self.setup.main()
            prepare.assert_called_once()
        calls = [c.args[0] for c in self.runner.call_args_list]
        self.assertEqual(len(calls), 3)
        self.assertIn(self.node["url"], calls[0])
        self.assertIn(self.node["commit"], calls[1])
        self.assertEqual(calls[2][:4], [sys.executable, "-m", "pip", "install"])
        self.assertTrue((self.comfy / "custom_nodes" / "node" / "requirements.txt").is_file())
        for call in self.runner.call_args_list:
            self.assertLessEqual(call.kwargs["timeout"], 180)

    def test_failed_restores_leave_no_partial_nodes_and_keep_the_retry_list(self):
        failed = [dict(self.node, name=name) for name in ("clone", "checkout", "deps", "existing")]
        history = [None, {"name": [], "url": self.node["url"]}, *failed, self.node]
        self.nodes.write_text(json.dumps(history), encoding="utf-8")
        root = self.comfy / "custom_nodes"
        existing = root / "existing"
        existing.mkdir(parents=True)
        (existing / "requirements.txt").touch()

        def install(cmd, what, **kwargs):
            if cmd[:2] == ["git", "clone"]:
                d = Path(cmd[-1])
                d.mkdir()
                if d.name == "clone":
                    raise RuntimeError("超时")
                (d / "requirements.txt").touch()
            elif cmd[0] == "git" and Path(cmd[2]).name == "checkout":
                raise RuntimeError("版本不存在")
            elif cmd[0] == sys.executable and Path(cmd[-1]).parent.name in ("deps", "existing"):
                raise RuntimeError("依赖不可用")

        self.runner.side_effect = install
        with patch.object(self.setup.prepare, "main") as prepare:
            self.setup.main()
            prepare.assert_called_once()
        self.assertEqual({d.name for d in root.iterdir()}, {"existing", "node"})
        self.assertTrue((existing / "requirements.txt").is_file())
        self.assertEqual(self.warn.call_count, len(failed))
        self.assertEqual(json.loads(self.nodes.read_text()), history)
        # Recording an unrelated local change must not forget nodes that never installed.
        added = dict(self.node, name="added")
        with patch.object(self.background, "installed_nodes", return_value=[self.node, added]):
            self.background.record_nodes([self.node])
        self.assertEqual(json.loads(self.nodes.read_text()), [*history, added])

    def test_local_removal_does_not_truncate_pending_restores(self):
        pending = [dict(self.node, name=f"pending-{i}") for i in range(301)]
        self.assertEqual(self.background.merge([self.node, *pending], [self.node], []), pending)

    def test_unreadable_history_neither_blocks_setup_nor_gets_overwritten(self):
        for text in ("[", "{}"):
            with self.subTest(text=text):
                self.nodes.write_text(text, encoding="utf-8")
                with patch.object(self.setup.prepare, "main") as prepare:
                    self.setup.main()
                    prepare.assert_called_once()
                self.runner.assert_not_called()
                with patch.object(self.background, "installed_nodes", return_value=[self.node]), \
                        self.assertRaises(ValueError):
                    self.background.record_nodes([])
                self.assertEqual(self.nodes.read_text(), text)

    def test_template_download_does_not_overwrite_concurrent_save(self):
        prepare = self.setup.prepare
        prepare.WORKFLOWS.mkdir(parents=True)
        target = prepare.WORKFLOWS / "MOSS-Image_T2I.json"

        def save_first(*args, **kwargs):
            target.write_text('{"saved":true}', encoding="utf-8")
            return io.BytesIO(b'{"template":true}')

        with patch.object(prepare.data, "TEMPLATES", [("t2i", target.name)]), \
                patch("urllib.request.urlopen", side_effect=save_first):
            prepare.seed_templates()
        self.assertEqual(json.loads(target.read_text()), {"saved": True})
        self.assertEqual(json.loads((prepare.USER / prepare.data.TEMPLATE_MARK).read_text()), [target.name])

    def test_shared_user_and_other_plugin_graphs_keep_their_encoder(self):
        prepare = self.setup.prepare
        prepare.WORKFLOWS.mkdir(parents=True)
        text = '{"widgets_values":["qwen3.5_9b_w4a8_gptq.safetensors"]}'
        paths = [prepare.WORKFLOWS / name for name in ("other.json", "MOSS-Image_T2I.json")]
        for p in paths:
            p.write_text(text, encoding="utf-8")
        with patch.dict(os.environ, MOSS_TE="new.safetensors"), patch.object(prepare.data, "TEMPLATES", []):
            prepare.main()
        for p in paths:
            self.assertEqual(p.read_text(encoding="utf-8"), text)

    def test_preserves_workflows_deletion_marker_old_outputs_and_frontend_mirror(self):
        self.nodes.write_text("[]", encoding="utf-8")
        prepare = self.setup.prepare
        prepare.WORKFLOWS.mkdir(parents=True)
        saved = prepare.WORKFLOWS / "MOSS-Image_Edit.json"
        saved.write_text('{"my":"workflow"}', encoding="utf-8")
        mark = prepare.USER / prepare.data.TEMPLATE_MARK
        mark.write_text(json.dumps(["MOSS-Image_T2I.json", "MOSS-Image_Control.json"]), encoding="utf-8")
        sent = {"old.png": [10, 20]}
        self.setup.OLD_SENT.write_text(json.dumps({"output": sent}), encoding="utf-8")
        static = self.run_dir / "static"
        static.mkdir()
        (static / "index.html").touch()
        package = SimpleNamespace(__file__=str(static.parent / "__init__.py"))
        with patch.dict(sys.modules, comfyui_frontend_package=package), \
                patch("importlib.metadata.version", return_value="1.2.3"), patch("urllib.request.urlopen") as request:
            self.setup.main()
            request.assert_not_called()
        self.runner.assert_not_called()
        self.assertEqual(list(prepare.WORKFLOWS.iterdir()), [saved])
        self.assertEqual(saved.read_text(encoding="utf-8"), '{"my":"workflow"}')
        self.assertEqual(len(json.loads(mark.read_text(encoding="utf-8"))), 3)
        self.assertEqual(json.loads((self.run_dir / "sync-output.json").read_text())["known"], sent)
        self.assertEqual(json.loads((self.run_dir / "mirror.json").read_text()),
                         {"dir": str(static), "version": "1.2.3"})
