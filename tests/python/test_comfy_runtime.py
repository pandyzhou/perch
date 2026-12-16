"""Shared ComfyUI: real agent workers, fake process/network, temporary workspace only."""
import json
import os
import sys
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import chdir
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))
import agent  # noqa: E402


def config(plugin, **extra):
    comfy = agent.comfy_setup.COMFY_DIR
    return agent.norm_config({
        "plugin": plugin, "nonce": plugin + "-1", "runtime": "comfyui", "workflow": f"{plugin}.json",
        "setup": "python3 setup.py",
        "env": {"COMFY_DIR": comfy.as_posix().removeprefix(comfy.drive), "HF_TOKEN": "plugin-credential", **extra.pop("env", {})},
        "syncs": [
            {"name": "user", "mode": "shared", "path": "${COMFY_DIR}/user/default"},
            {"name": "input", "mode": "uploads", "path": "${COMFY_DIR}/input"},
            {"name": "output", "mode": "outputs", "path": "${COMFY_DIR}/output"},
        ], **extra,
    })


class SharedRuntime(unittest.TestCase):
    def replace(self, obj, key, **kwargs):
        p = patch.object(obj, key, **kwargs)
        self.addCleanup(p.stop)
        return p.start()

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        if root.drive:
            # Machine paths use /, even when the host's temporary directory is on a different drive.
            self.enterContext(chdir(root))
        self.comfy = root / "ComfyUI"
        self.replace(agent.comfy_setup, "COMFY_DIR", new=self.comfy)
        self.replace(agent.comfy_setup, "PYTHON", new=root / "venv/bin/python")
        for key, path in (("ROOT", root), ("STATE_FILE", root / "state.json"), ("PLUGINS_DIR", root / "plugins")):
            self.replace(agent, key, new=path)
        self.replace(agent, "log")
        self.replace(agent, "free_port", return_value=45678)
        self.replace(agent, "port_free", return_value=True)
        self.replace(agent, "port_open", return_value=True)
        self.replace(agent, "proc_stat", return_value=("S", 3456, 900))
        self.health = self.replace(agent, "health_ok", return_value=True)
        self.idle = self.replace(agent, "comfy_idle", return_value=True)
        self.kill = self.replace(agent, "kill_group")
        self.spawn = self.replace(agent.subprocess, "Popen")
        self.spawn.return_value.pid = 3456
        self.spawn.return_value.poll.return_value = None
        self.a = agent.Agent({"url": "http://localhost", "token": "fixture"})
        self.a.panel.call = Mock(return_value={"files": []})
        self.runtime = self.a.comfy
        self.setup = self.replace(agent.Worker, "run_setup")
        self.replace(agent.Worker, "fetch_package")
        self.replace(agent.Worker, "start_loops")

    def worker(self, name, **extra):
        w = self.a.workers[name] = agent.Worker(self.a, name)
        w.want(config(name, **extra))
        return w

    def test_two_deployments_have_one_owner_and_only_stop_after_drain(self):
        a, b = self.worker("image-a"), self.worker("video-b")
        barrier = threading.Barrier(2)

        def deploy(w):
            barrier.wait(timeout=5)
            w.step()

        with ThreadPoolExecutor(max_workers=2) as pool:
            list(pool.map(deploy, (a, b)))
        self.assertEqual((a.svc.phase, b.svc.phase), ("ready", "ready"))
        self.assertEqual(self.spawn.call_count, 1)
        self.assertEqual(sum(bool(c.kwargs.get("base")) for c in self.setup.call_args_list), 1)
        self.assertEqual(self.a.panel.call.call_count, 2)  # one restore each for user and input
        self.assertTrue(self.a.hello()["comfy_runtime"])
        self.assertEqual(self.a.service_port("image-a"), 45678)
        self.assertEqual(self.a.service_port("video-b"), 45678)
        self.assertIsNone(self.a.service_port("missing"))
        self.assertIsNone(a.svc.pgid)
        self.assertIsNone(b.svc.pgid)
        self.assertEqual(a.svc.env["CG_COMFY_RUNNING"], "1")
        self.assertIn("HF_TOKEN", a.svc.env)
        self.assertNotIn("HF_TOKEN", self.spawn.call_args.kwargs["env"])
        self.assertEqual(self.spawn.call_args.args[0][:6], [str(agent.comfy_setup.PYTHON), str(self.comfy / "main.py"),
                                                             "--listen", "127.0.0.1", "--port", "45678"])
        a.want(None)
        a.step()
        self.runtime.supervise()
        self.assertIsNone(self.a.service_port("image-a"))
        self.assertEqual(self.a.service_port("video-b"), 45678)
        self.idle.assert_not_called()
        b.want(None)
        b.step()
        self.idle.return_value = False
        self.runtime.supervise()
        self.kill.assert_not_called()
        self.idle.return_value = True
        self.runtime.supervise()
        self.kill.assert_called_once()
        self.assertIsNone(self.runtime.snapshot)
        self.assertIsNone(self.runtime.port)

    def test_cold_setup_excludes_startup_but_queued_deployments_can_cancel(self):
        installing, queued = self.worker("video-b"), self.worker("image-c")
        started, reserved, release = threading.Event(), threading.Event(), threading.Event()

        def setup(svc, check, base=False):
            if base:
                started.set()
                if not release.wait(20):
                    raise TimeoutError()

        self.setup.side_effect = setup
        self.replace(queued, "fetch_package", side_effect=lambda *_: reserved.set())
        with ThreadPoolExecutor(max_workers=2) as pool:
            deployment = pool.submit(installing.step)
            try:
                self.assertTrue(started.wait(5))
                waiting = pool.submit(queued.step)
                self.assertTrue(reserved.wait(5))
                queued.want(None)
                waiting.result(timeout=5)
                self.assertIsNone(queued.svc)
                self.spawn.assert_not_called()
                self.setup.assert_called_once()
                self.assertEqual(list(self.runtime.leases), ["video-b"])
            finally:
                release.set()
            deployment.result(timeout=5)
        self.assertEqual(installing.svc.phase, "ready")
        self.spawn.assert_called_once()

    def test_watchdog_restarts_during_live_setup_and_other_plugins_can_stop(self):
        first, other, installing = self.worker("image-a"), self.worker("image-b"), self.worker("video-c")
        first.step()
        other.step()
        started, release = threading.Event(), threading.Event()

        def setup(svc, check):
            started.set()
            if not release.wait(20):
                raise TimeoutError()

        self.setup.side_effect = setup
        with ThreadPoolExecutor(max_workers=2) as pool:
            deployment = pool.submit(installing.step)
            try:
                self.assertTrue(started.wait(5))
                self.assertEqual(installing.svc.env["CG_COMFY_RUNNING"], "1")
                pool.submit(other.stop_service).result(timeout=5)
                self.assertNotIn("image-b", self.runtime.leases)
                old = self.spawn.return_value
                old.poll.return_value = 1
                new = Mock(pid=4567)
                new.poll.return_value = None
                self.replace(agent, "proc_stat", side_effect=lambda pid: None if pid == old.pid else ("S", new.pid, 901))
                self.spawn.return_value = new
                pool.submit(self.runtime.supervise).result(timeout=5)
                self.assertFalse(deployment.done())
                self.assertEqual(self.runtime.snapshot["pid"], new.pid)
                self.assertEqual(self.a.service_port("image-a"), 45678)
                self.assertEqual(len(self.runtime.restarts), 1)
            finally:
                release.set()
            deployment.result(timeout=5)
        self.assertEqual(installing.svc.phase, "ready")
        self.assertEqual(self.spawn.call_count, 2)  # only the initial process and its replacement

    def test_busy_workspace_and_slow_health_check_do_not_block_other_workers(self):
        first, second = self.worker("image-a"), self.worker("video-b")
        first.step()
        checking, release = threading.Event(), threading.Event()

        def health(*args, **kwargs):
            checking.set()
            return release.wait(15)

        self.health.side_effect = health
        with ThreadPoolExecutor(max_workers=2) as pool:
            with self.runtime.sync_lock:  # simulate a background upload after the initial restore
                deploying = pool.submit(second.step)
                try:
                    self.assertTrue(checking.wait(5))
                    pool.submit(first.stop_service).result(timeout=5)
                    self.assertNotIn("image-a", self.runtime.leases)
                finally:
                    release.set()
            deploying.result(timeout=5)
        self.assertEqual(second.svc.phase, "ready")
        self.spawn.assert_called_once()

    def test_adopt_one_process_only_and_check_birth_time(self):
        a, b = self.worker("image-a"), self.worker("video-b")
        a.step()
        b.step()
        rec = json.loads(agent.STATE_FILE.read_text())
        self.assertEqual(rec["comfy"]["ticks"], 900)
        self.assertEqual([s["service"] for s in rec["services"]], [None, None])
        newer = agent.Agent({"url": "http://localhost", "token": "fixture"})
        newer.adopt()
        self.assertEqual(newer.service_port("image-a"), 45678)
        self.assertEqual(newer.service_port("video-b"), 45678)
        newer.comfy.supervise()
        self.spawn.assert_called_once()
        self.kill.assert_not_called()
        self.replace(agent, "proc_stat", return_value=("S", 3456, 901))
        recycled = agent.Agent({"url": "http://localhost", "token": "fixture"})
        recycled.adopt()
        self.assertFalse(recycled.workers)
        self.assertIsNone(recycled.comfy.snapshot)
        self.kill.assert_not_called()

    def test_watchdog_restarts_once_for_all_leases(self):
        a, b = self.worker("image-a"), self.worker("video-b")
        a.step()
        b.step()
        old = self.spawn.return_value
        old.poll.return_value = 1
        new = Mock(pid=4567)
        new.poll.return_value = None
        self.replace(agent, "proc_stat", side_effect=lambda pid: None if pid == old.pid else ("S", new.pid, 901))

        def start_again(*args, **kwargs):
            self.kill.assert_called_once_with(old.pid, 15, old)
            return new

        self.spawn.side_effect = start_again
        self.runtime.supervise()
        self.runtime.supervise()
        self.assertEqual(self.runtime.snapshot["pid"], new.pid)
        self.assertEqual(self.spawn.call_count, 2)
        self.assertEqual(len(self.runtime.restarts), 1)
        self.assertEqual(self.a.service_port("video-b"), 45678)
        self.assertEqual(self.a.service_port("image-a"), 45678)

    def test_restore_missing_workspace_even_when_the_old_ledger_matches(self):
        w = self.worker("image-a")
        user = self.comfy / "user/default"
        (user / "workflows").mkdir(parents=True)
        rel = "workflows/from-panel.json"
        edited = "workflows/changed-here.json"
        (user / edited).write_bytes(b"my unsent edits")
        run = agent.plugin_dirs("moss-image")["run"]
        run.mkdir(parents=True)
        (run / "sync-user.json").write_text(json.dumps({"path": str(user), "known": {rel: [2, 10], edited: [2, 10]}}))
        fetched = []

        def panel(method, path, query, **kwargs):
            if method == "GET" and query["sync"] == "user":
                if path.endswith("/files"):
                    return {"files": [{"path": k, "size": 2, "mtime": 10} for k in (rel, edited)]}
                fetched.append(query["path"])
                kwargs["sink"].write(b"{}")
            return {"files": []}

        self.a.panel.call.side_effect = panel
        w.step()
        self.assertEqual(w.svc.phase, "ready")
        self.assertEqual(fetched, [rel])
        self.assertEqual((user / rel).read_bytes(), b"{}")
        self.assertEqual((user / edited).read_bytes(), b"my unsent edits")
        self.runtime.sync_once()
        self.assertNotIn("DELETE", [c.args[0] for c in self.a.panel.call.call_args_list])

    def test_failed_restore_cannot_seed_templates_over_user_files(self):
        w = self.worker("image-a")
        self.a.panel.call.side_effect = [{"files": [{"path": "existing.json", "size": 2, "mtime": 10}]},
                                         agent.ApiError(500, "offline")]
        w.step()
        self.assertEqual(w.svc.phase, "failed")
        self.assertIn("existing.json", w.svc.error)
        self.assertEqual(self.setup.call_count, 1)  # base installer only
        self.assertTrue(self.setup.call_args.kwargs["base"])
        self.spawn.assert_not_called()
        w.svc.rep = Mock()
        reporter = w.svc.rep
        w.want(None)
        w.step()
        reporter.phase.assert_not_called()  # don't overwrite the original error with 'stopped'

    def test_incompatible_flags_legacy_and_failed_setups_leave_the_owner_alone(self):
        first = self.worker("image-a")
        first.step()
        bad = self.worker("video-b", env={"COMFY_ARGS": "--fast-disk"})
        bad.step()
        self.assertEqual(bad.svc.phase, "failed")
        self.assertIn("启动参数", bad.svc.error)
        old = self.worker("old-ui", runtime=None, workflow=None, start="bash run.sh",
                          syncs=[{"name": "user", "path": "${COMFY_DIR}/user/default",
                                  "mode": "shared", "restore": "setup"}],
                          env={"COMFY_DIR": str(self.comfy) + "/"})
        with patch.object(old, "restore") as restore:
            old.step()
            restore.assert_not_called()
        self.assertEqual(old.svc.phase, "failed")
        self.assertIn("独占", old.svc.error)
        self.setup.side_effect = agent.Failed("节点冲突")
        other = self.worker("other-ui")
        other.step()
        self.assertEqual(other.svc.phase, "failed")
        self.assertEqual(self.a.service_port("image-a"), 45678)
        self.assertEqual(list(self.runtime.leases), ["image-a"])
        self.spawn.assert_called_once()
        self.kill.assert_not_called()

    def test_cancelled_launch_has_no_orphan_and_next_deploy_can_retry(self):
        w = self.worker("image-a")
        self.health.side_effect = agent.Cancelled()
        w.step()
        self.assertIsNone(w.svc)
        self.assertIsNone(self.runtime.entry)
        self.kill.assert_called_once()
        self.health.side_effect = None
        w.step()
        self.assertEqual(w.svc.phase, "ready")
        self.assertEqual(self.spawn.call_count, 2)

    def test_failing_user_sync_does_not_block_inputs_or_outputs(self):
        self.worker("moss-image").step()
        self.check_sync_during_user_outage(self.a)

    def test_failing_user_restore_after_adoption_does_not_block_inputs_or_outputs(self):
        self.worker("moss-image").step()
        newer = agent.Agent({"url": "http://localhost", "token": "fixture"})
        newer.adopt()
        self.check_sync_during_user_outage(newer)

    def check_sync_during_user_outage(self, machine):
        output = self.comfy / "output"
        output.mkdir()
        (output / "generated.png").write_bytes(b"image")

        def panel(method, path, query, **kwargs):
            if query["sync"] == "user":
                raise agent.ApiError(500, "cannot list workflows")
            if path.endswith("/files"):
                return {"files": [{"path": "ref.png", "size": 3, "mtime": 10}]}
            if method == "GET":
                kwargs["sink"].write(b"ref")

        machine.panel.call = Mock(side_effect=panel)
        machine.comfy.sync_once()
        machine.comfy.sync_once()  # outputs must be stable across two scans
        calls = machine.panel.call.call_args_list
        self.assertEqual(sum(c.args[2]["sync"] == "user" for c in calls), 2)
        self.assertEqual((self.comfy / "input/ref.png").read_bytes(), b"ref")
        self.assertEqual([(c.args[2]["path"], c.kwargs["body"]) for c in calls if c.args[0] == "PUT"],
                         [("generated.png", b"image")])

    def test_sync_propagates_cancellation_and_revocation(self):
        self.worker("moss-image").step()
        for error in (agent.Cancelled, agent.Revoked):
            with self.subTest(error=error), patch.object(self.runtime.syncs["user"], "pass_once", side_effect=error):
                with self.assertRaises(error):
                    self.runtime.sync_once()

    def test_distinct_output_owners_and_one_ledger_across_handoff(self):
        a, b = self.worker("moss-image"), self.worker("video-b")
        a.step()
        b.step()
        folder = self.comfy / "output"
        (folder / "gen/new").mkdir(parents=True)
        paths = ["gen/new/cg_moss-image_t2i_1.png", "gen/cg_video-b_clip_1.mp4", "manual.png",
                 "gen/new/cg_stopped_photo_1.png", "already.png"]
        for path in paths:
            (folder / path).write_bytes(b"file")
        ledger = a.svc.dirs["run"] / "sync-output.json"
        ledger.write_text(json.dumps({"path": str(folder), "known": {"already.png": [4, int((folder / "already.png").stat().st_mtime)]}}))
        self.runtime.sync_once()
        self.runtime.sync_once()
        a.stop_service()
        self.runtime.sync_once()
        self.runtime.sync_once()
        puts = [(c.args[2]["plugin"], c.args[2]["path"]) for c in self.a.panel.call.call_args_list if c.args[0] == "PUT"]
        self.assertCountEqual(puts, [("moss-image", paths[0]), ("video-b", paths[1]), ("moss-image", paths[2])])
        self.assertEqual(self.runtime.syncs["user"].plugin, "video-b")
        self.assertEqual(self.runtime.syncs["output"].mem_path, ledger)

    def test_shared_sync_follows_only_roots_inside_comfyui(self):
        self.comfy.mkdir()
        cfg = config("image-a")
        try:
            (self.comfy / "input").symlink_to(self.comfy.parent, target_is_directory=True)
        except OSError as e:
            if getattr(e, "winerror", None) != 1314:  # no symlink privilege on this Windows host
                raise
            cfg["syncs"][1]["path"] = "${COMFY_DIR}-outside/input"
        w = self.worker("image-a", syncs=cfg["syncs"])
        w.step()
        self.assertEqual(w.svc.phase, "failed")
        self.assertIn("input 必须位于 ComfyUI 目录内", w.svc.error)
        self.spawn.assert_not_called()

    def test_shared_launch_flags_and_environment(self):
        for flags in ("--listen 0.0.0.0", "--port=8188", "--output-directory /tmp", "--lis=0.0.0.0"):
            with self.assertRaises(agent.Failed):
                agent.comfy_args(config("image-a", env={"COMFY_ARGS": flags}))
        with patch.dict(os.environ, {"CG_AGENT": "private", "HF_TOKEN": "private", "CIVITAI_TOKEN": "private"}):
            self.assertNotIn("private", agent.comfy_environment().values())

    def test_old_service_and_text_deployments_do_not_implicitly_opt_in(self):
        w = self.worker("chat", runtime=None, workflow=None, setup=None, syncs=[])
        w.step()
        self.assertFalse(w.svc.shared)
        self.setup.assert_not_called()
        legacy = agent.Service(agent.norm_config({"plugin": "moss-image", "nonce": "old", "start": "bash start.sh"}), {})
        self.runtime.reserve_legacy(legacy)
        other = self.worker("image-a")
        other.step()
        self.assertEqual(other.svc.phase, "failed")
        self.assertIn("独占", other.svc.error)
        self.spawn.assert_not_called()
        self.kill.assert_not_called()
