"""The machine agent (src/agent.py) and its helper library (src/cg.py), as far as they need no machine:
what a plugin's scripts say and how the agent reads it, what a deployment's settings may be, which
files a synced folder sends and takes, what a new agent does with the services it finds, and that a
plugin package cannot write outside its folder.

Run: python -m unittest discover -s tests/python -v   (standard library only)
"""
import contextlib
import io
import os
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path, PurePosixPath
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))
import agent  # noqa: E402
import cg  # noqa: E402


def said(fn, *args):
    """The lines a cg helper prints."""
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        fn(*args)
    return out.getvalue().splitlines()


class Markers(unittest.TestCase):
    def test_a_line_is_a_marker_or_a_line(self):
        self.assertEqual(agent.parse_marker("::step:: 下载模型"), ("step", "下载模型"))
        self.assertEqual(agent.parse_marker("  ::warn::磁盘快满了 \n"), ("warn", "磁盘快满了"))
        self.assertEqual(agent.parse_marker("::error:: 失败"), ("error", "失败"))
        self.assertEqual(agent.parse_marker("hello"), ("line", "hello"))
        self.assertEqual(agent.parse_marker("::other:: x"), ("line", "::other:: x"))

    def test_progress_is_a_number_from_0_to_100(self):
        self.assertEqual(agent.parse_marker("::progress:: 45.5%"), ("progress", 45.5))
        self.assertEqual(agent.parse_marker("::progress::150"), ("progress", 100.0))
        self.assertEqual(agent.parse_marker("::progress::-5"), ("progress", 0.0))
        # not a number: an ordinary line, as it was written
        self.assertEqual(agent.parse_marker("::progress::abc"), ("line", "::progress::abc"))
        self.assertEqual(agent.parse_marker("::progress::nan"), ("line", "::progress::nan"))

    def test_the_agent_reads_what_the_library_writes(self):
        self.assertEqual([agent.parse_marker(x) for x in said(cg.step, "安装\n依赖")], [("step", "安装 依赖")])
        self.assertEqual([agent.parse_marker(x) for x in said(cg.progress, 33.333)], [("progress", 33.3)])
        self.assertEqual([agent.parse_marker(x) for x in said(cg.progress, 250)], [("progress", 100.0)])
        self.assertEqual(said(cg.progress, "soon"), [])
        self.assertEqual([agent.parse_marker(x) for x in said(cg.warn, "慢")], [("warn", "慢")])
        self.assertEqual([agent.parse_marker(x) for x in said(cg.error, "第一行\n\n第二行")],
                         [("error", "第一行"), ("error", "第二行")])
        self.assertEqual([agent.parse_marker(x) for x in said(cg.log, "a\nb")], [("line", "a"), ("line", "b")])


class Lines(unittest.TestCase):
    def test_lines_as_a_terminal_shows_them(self):
        sp = agent.LineSplitter()
        self.assertEqual(sp.feed(b"a\nb\n"), ["a", "b"])
        self.assertEqual(sp.feed(b"par"), [])
        self.assertEqual(sp.feed(b"tial\r\n"), ["partial"])
        # a progress bar redraws its line: the last drawing counts
        self.assertEqual(sp.feed(b"10%\r20%\r30%\n"), ["30%"])
        self.assertEqual(sp.feed(b"\x1b[31mred\x1b[0m\n"), ["red"])
        self.assertEqual(sp.feed(b"\n   \nx\n"), ["x"])
        self.assertEqual(sp.feed(b"\xff\xfeok\n"), ["��ok"])
        self.assertEqual(sp.flush(), [])

    def test_an_endless_line_is_cut(self):
        sp = agent.LineSplitter()
        self.assertEqual(sp.feed(b"x" * 9000), ["x" * 9000])
        self.assertEqual(sp.flush(), [])
        # of an endless progress bar only the last drawing is kept
        self.assertEqual(sp.feed(b"a" * 9000 + b"\r50%"), [])
        self.assertEqual(sp.flush(), ["50%"])

    def test_texts(self):
        self.assertEqual(agent.clip("abcdef", 4), "abc…")
        self.assertEqual(agent.clip("abc", 4), "abc")
        self.assertEqual(agent.clip_tail("abcdef", 3), "def")
        self.assertEqual(agent.gb(5 * 2**30), "5.0 GB")
        self.assertEqual(agent.gb(1536 * 2**20), "1.5 GB")
        self.assertEqual(agent.gb(300 * 2**20), "300 MB")
        self.assertEqual(agent.gb(10), "1 MB")
        self.assertEqual(agent.error_text(agent.Failed("下载失败")), "下载失败")
        self.assertEqual(agent.error_text(KeyError("k")), "KeyError: 'k'")


class Deployments(unittest.TestCase):
    def test_what_a_worker_does_next(self):
        want = {"nonce": "n1", "live": {"sig": "s1"}}
        self.assertEqual(agent.decide(None, agent.UNSET), "idle")
        self.assertEqual(agent.decide(("n1", "s1"), agent.UNSET), "idle")
        self.assertEqual(agent.decide(("n1", "s1"), None), "stop")
        self.assertEqual(agent.decide(None, None), "idle")
        self.assertEqual(agent.decide(None, want), "deploy")
        self.assertEqual(agent.decide(("n0", "s1"), want), "redeploy")
        self.assertEqual(agent.decide(("n1", "s0"), want), "live")
        self.assertEqual(agent.decide(("n1", "s1"), want), "keep")

    def test_repeated_want_after_reconnect_keeps_the_same_service(self):
        # Drive the real control and worker paths synchronously, without a kernel or subprocess.
        a = agent.Agent({"url": "http://localhost", "token": "fixture"})
        w = a.workers["chat"] = agent.Worker(a, "chat")
        w.svc = SimpleNamespace(nonce="n1", live_sig="s1")
        w.deploy, w.stop_service, w.apply_live = Mock(), Mock(), Mock()

        def want(nonce, sig):
            cfg = {"plugin": "chat", "nonce": nonce, "live": {"sig": sig}}
            with patch.object(agent, "log"):
                a.control({"op": "want", "instances": [cfg]})
            w.step()

        want("n1", "s1")
        want("n1", "s1")
        w.apply_live.assert_not_called()
        want("n1", "s2")
        w.apply_live.assert_called_once()
        w.stop_service.assert_not_called()
        w.deploy.assert_not_called()
        want("n2", "s2")
        w.stop_service.assert_called_once_with(report=True)
        w.deploy.assert_called_once()
        self.assertEqual(w.deploy.call_args.args[0]["nonce"], "n2")

    def test_a_config_gets_its_defaults(self):
        c = agent.norm_config({"plugin": "moss-image", "nonce": "abc_1-2"})
        self.assertEqual((c["name"], c["version"], c["package"], c["variant"]), ("moss-image", "", "", ""))
        self.assertEqual((c["env"], c["settings"], c["downloads"], c["syncs"]), ({}, {}, [], []))
        self.assertEqual([c[k] for k in ("setup", "start", "health", "background")], [None] * 4)
        self.assertEqual((c["ready_timeout"], c["restart"], c["stop_timeout"], c["mirror"]), (600, True, 15, False))
        self.assertEqual(c["live"], {"sig": "", "models": []})

    def test_a_config_is_tidied(self):
        c = agent.norm_config({
            "plugin": "p1", "nonce": "n", "name": "名字",
            "env": {"A": 1, "B": None, "1bad": "x", "C-D": "y"},
            "setup": "  python setup.py  ", "start": "   ", "health": "healthz",
            "ready_timeout": 5, "stop_timeout": "x", "restart": False, "mirror": 1,
            "downloads": [{"url": "https://x"}, "junk"], "syncs": [{"name": "a"}, 7],
            "live": {"sig": 5, "models": [{"id": 1}, "x"]},
        })
        self.assertEqual(c["name"], "名字")
        self.assertEqual(c["env"], {"A": "1", "B": ""})
        self.assertEqual((c["setup"], c["start"], c["health"]), ("python setup.py", None, "/healthz"))
        self.assertEqual((c["ready_timeout"], c["stop_timeout"], c["restart"], c["mirror"]), (10, 15, False, True))
        self.assertEqual((c["downloads"], c["syncs"]), ([{"url": "https://x"}], [{"name": "a"}]))
        self.assertEqual(c["live"], {"sig": "5", "models": [{"id": 1}]})
        self.assertEqual(agent.norm_config({"plugin": "p1", "nonce": "n", "ready_timeout": 10**9})["ready_timeout"], 86400)

    def test_a_config_without_a_plugin_or_a_nonce_is_refused(self):
        for bad in ("x", None, {"plugin": "Bad Id", "nonce": "n"}, {"plugin": "a", "nonce": "n"},
                    {"plugin": "ok-id", "nonce": "bad nonce!"}, {"plugin": "ok-id"}):
            with self.assertRaises(ValueError, msg=repr(bad)):
                agent.norm_config(bad)

    def test_what_the_panel_wants(self):
        out, problems = agent.wanted_configs([
            {"plugin": "aa", "nonce": "1"}, {"plugin": "aa", "nonce": "2"}, {"plugin": "Bad", "nonce": "1"}, "junk"])
        self.assertEqual(list(out), ["aa"])
        self.assertEqual(out["aa"]["nonce"], "1")
        self.assertEqual(len(problems), 3)
        self.assertIn("出现了两次", problems[0])
        self.assertEqual(agent.wanted_configs(None), ({}, []))

    def test_what_a_deployment_may_not_say(self):
        xenv = {"COMFY_DIR": "/content/ComfyUI"}
        work = PurePosixPath("/content/cg/plugins/pp/work")

        def cfg(**kw):
            return agent.norm_config({"plugin": "pp", "nonce": "n", **kw})

        agent.check_config(cfg(
            downloads=[{"url": "https://h/f", "path": "${COMFY_DIR}/models/x"},
                       {"url": "https://h/g", "path": "files/g", "when": "background"}],
            syncs=[{"name": "output", "mode": "outputs", "path": "${COMFY_DIR}/output"},
                   {"name": "state", "mode": "shared", "path": "state", "restore": "setup"}]), xenv, work)
        sync = {"name": "a", "mode": "shared", "path": "a"}
        bad = [
            ({"downloads": [{"url": "http://h/f", "path": "x"}]}, "downloads[0].url"),
            ({"downloads": [{"url": "https://h/f", "path": "x", "when": "later"}]}, "downloads[0].when"),
            ({"downloads": [{"url": "https://h/f", "path": "${NOPE}/x"}]}, "downloads[0].path"),
            ({"downloads": [{"url": "https://h/f"}]}, "downloads[0].path"),
            ({"syncs": [sync, dict(sync)]}, "syncs[1].name"),
            ({"syncs": [dict(sync, name="Bad Name")]}, "syncs[0].name"),
            ({"syncs": [dict(sync, mode="both")]}, "syncs[0].mode"),
            ({"syncs": [dict(sync, restore="never")]}, "syncs[0].restore"),
            ({"syncs": [dict(sync, path="/a/../b")]}, "syncs[0].path"),
        ]
        for kw, where in bad:
            with self.assertRaises(agent.Failed, msg=where) as raised:
                agent.check_config(cfg(**kw), xenv, work)
            self.assertIn(where, str(raised.exception))

    def test_what_a_script_gets(self):
        cfg = agent.norm_config({"plugin": "pp", "nonce": "n1", "version": "1.0", "variant": "std",
                                 "env": {"COMFY_DIR": "/content/ComfyUI", "CG_GPU": "GPU L4"}})
        dirs = agent.plugin_dirs("pp", root=PurePosixPath("/content/cg/plugins"))
        base = {"PATH": "/bin", "CG_AGENT": "the token", "CG_OTHER": "x", "PYTHONPATH": "/x"}
        env, xenv = agent.script_env(cfg, 8188, dirs, "GPU T4", "15.0", "sess", base=base)
        # the agent's own variables, the token among them, never reach a plugin's scripts
        self.assertNotIn("CG_AGENT", env)
        self.assertNotIn("CG_OTHER", env)
        self.assertNotIn("the token", "\n".join(env.values()))
        self.assertEqual((env["PATH"], env["PYTHONUNBUFFERED"], env["COMFY_DIR"]), ("/bin", "1", "/content/ComfyUI"))
        self.assertEqual((env["CG_PLUGIN"], env["CG_VERSION"], env["CG_VARIANT"], env["CG_NONCE"], env["CG_PORT"], env["CG_SESSION"]),
                         ("pp", "1.0", "std", "n1", "8188", "sess"))
        # what the panel chose the variant by comes first; without it, what the machine has
        self.assertEqual((env["CG_GPU"], env["CG_VRAM_GB"]), ("GPU L4", "15.0"))
        self.assertEqual((env["CG_PKG"], env["CG_WORK"], env["CG_RUN"], env["CG_SETTINGS"]),
                         ("/content/cg/plugins/pp/pkg", "/content/cg/plugins/pp/work", "/content/cg/plugins/pp/run",
                          "/content/cg/plugins/pp/run/settings.json"))
        self.assertEqual(env["PYTHONPATH"], agent.LIB_DIR.as_posix() + os.pathsep + "/x")
        self.assertEqual((xenv["COMFY_DIR"], xenv["CG_PORT"]), ("/content/ComfyUI", "8188"))
        self.assertNotIn("PATH", xenv)


class Paths(unittest.TestCase):
    def test_a_relative_path_stays_inside(self):
        self.assertEqual(agent.safe_rel("a/b.txt"), "a/b.txt")
        self.assertEqual(agent.safe_rel("a\\b.txt"), "a/b.txt")
        for bad in ("../x", "a/../b", "/abs", "a//b", "./a", "a/.", "", "a\0b", 5, None):
            self.assertIsNone(agent.safe_rel(bad), repr(bad))

    def test_kinds_of_files(self):
        self.assertEqual(agent.kind_of("x.PNG"), "image")
        self.assertEqual(agent.kind_of("dir/voice.Wav"), "audio")
        self.assertEqual(agent.kind_of("clip.webm"), "video")
        self.assertEqual(agent.kind_of("notes.md"), "text")
        self.assertEqual(agent.kind_of("model.safetensors"), "other")
        self.assertEqual(agent.kind_of("noext"), "other")
        self.assertEqual(agent.kind_of("v1.2/readme"), "other")

    def test_what_a_sync_leaves_out(self):
        self.assertFalse(agent.excluded("a/b.txt", []))
        self.assertFalse(agent.excluded("a/b.txt", None))
        self.assertFalse(agent.excluded("a", ["", "  "]))
        # a pattern without "/": any folder or file of that name
        self.assertTrue(agent.excluded("ComfyUI-Manager/cache/x.json", ["cache"]))
        self.assertTrue(agent.excluded("cache", ["cache"]))
        self.assertFalse(agent.excluded("mycache/x", ["cache"]))
        self.assertFalse(agent.excluded("Cache/x", ["cache"]))
        self.assertTrue(agent.excluded("a/b.tmp", ["*.tmp"]))
        self.assertFalse(agent.excluded("a/b.tmp.keep", ["*.tmp"]))
        # a pattern with "/": that path and what is under it
        self.assertTrue(agent.excluded("ComfyUI-Manager/cache/x.json", ["ComfyUI-Manager/cache"]))
        self.assertTrue(agent.excluded("ComfyUI-Manager/cache", ["/ComfyUI-Manager/cache/"]))
        self.assertFalse(agent.excluded("other/cache/x", ["ComfyUI-Manager/cache"]))
        self.assertFalse(agent.excluded("ComfyUI-Manager/config.ini", ["ComfyUI-Manager/cache"]))

    def test_paths_with_variables(self):
        env = {"COMFY_DIR": "/content/ComfyUI", "UP": ".."}
        work = PurePosixPath("/content/cg/plugins/p/work")
        self.assertEqual(cg.expand_with("${COMFY_DIR}/models/loras", env), "/content/ComfyUI/models/loras")
        self.assertEqual(cg.expand_with(" state/x.json ", env, work), "/content/cg/plugins/p/work/state/x.json")
        self.assertEqual(cg.expand_with("state", env, "/w/"), "/w/state")
        self.assertEqual(cg.expand_with("/a//b/./c/", env), "/a/b/c")
        self.assertEqual(cg.expand_with("//a/b", env), "/a/b")
        # $HOME is not a variable of ours: it stays as written
        self.assertEqual(cg.expand_with("/a/$HOME", env), "/a/$HOME")
        for bad in ("", "   ", None, "state", "${NOPE}/x", "/a/../b", "/a/${UP}/b", "/a\0b"):
            with self.assertRaises(ValueError, msg=repr(bad)):
                cg.expand_with(bad, env)
        with self.assertRaises(ValueError) as raised:
            cg.expand_with("${NOPE}/x", env)
        self.assertIn("NOPE", str(raised.exception))

    def test_a_file_that_is_there(self):
        with tempfile.TemporaryDirectory() as tmp:
            f = Path(tmp) / "model.bin"
            self.assertFalse(cg.complete(f))
            f.write_bytes(b"")
            self.assertFalse(cg.complete(f))
            f.write_bytes(b"12345")
            self.assertTrue(cg.complete(f))
            self.assertTrue(cg.complete(f, 5))
            self.assertFalse(cg.complete(f, 6))
            self.assertFalse(cg.complete(tmp))


class Syncs(unittest.TestCase):
    """A file's signature is [size, mtime]; `known` is what was last in step with the panel."""

    def test_a_changed_file_is_sent_once_it_rests(self):
        current = {"same": [1, 10], "rested": [2, 20], "fresh": [3, 30]}
        known = {"same": [1, 10], "gone": [9, 90]}
        pending = {"rested": [2, 20], "fresh": [3, 29]}
        self.assertEqual(agent.plan_push(current, known, pending, "shared"), (["rested"], {"fresh": [3, 30]}, ["gone"]))
        # outputs stay on the panel when they go on the machine
        self.assertEqual(agent.plan_push(current, known, pending, "outputs"), (["rested"], {"fresh": [3, 30]}, []))

    def test_what_is_taken_from_the_panel_while_running(self):
        new, old, mine = [5, 50], [4, 40], [6, 60]
        local = {"agree": new, "mine": mine, "theirs": old, "removed": old, "kept": mine}
        remote = {"new": new, "same": new, "agree": new, "mine": new, "theirs": new, "lost": new}
        known = {"same": new, "mine": old, "theirs": old, "lost": old, "removed": old, "kept": old}
        fetch, agree, remove, forget = agent.plan_pull(remote, known, local.get)
        # not here yet, changed on the panel only, or gone here: taken. Changed here and not sent yet: left alone
        self.assertEqual(sorted(fetch), ["lost", "new", "theirs"])
        self.assertEqual(agree, {"agree": new})
        # deleted on the panel: removed here unless it changed here; forgotten either way
        self.assertEqual(remove, ["removed"])
        self.assertEqual(sorted(forget), ["kept", "removed"])

    def test_at_a_restore_the_panels_copy_wins(self):
        new, old, mine = [5, 50], [4, 40], [6, 60]
        local = {"mine": mine, "same": new}
        remote = {"mine": new, "same": new, "missing": new}
        known = {"mine": old, "same": new, "missing": new}
        fetch, agree, remove, forget = agent.plan_pull(remote, known, local.get, restore=True)
        self.assertEqual(sorted(fetch), ["mine", "missing"])
        self.assertEqual((agree, remove, forget), ({}, [], []))


class Adoption(unittest.TestCase):
    def test_what_a_new_agent_does_with_the_services_it_finds(self):
        runs = {"plugin": "aa", "nonce": "n1", "phase": "ready", "config": {}, "service": {"pgid": 11}, "background": {"pgid": 12}}
        in_setup = {"plugin": "bb", "nonce": "n2", "phase": "deploying", "config": {}, "setup": {"pgid": 21}, "service": {"pgid": 22}}
        failed = {"plugin": "cc", "nonce": "n3", "phase": "failed", "service": {"pgid": 31}}
        twice = {"plugin": "aa", "nonce": "n4", "phase": "ready", "config": {}, "service": {"pgid": 41}}
        odd = {"plugin": "Bad!", "nonce": "n5", "phase": "ready", "config": {}, "service": {"pgid": 51}}
        no_config = {"plugin": "dd", "nonce": "n6", "phase": "ready", "service": {"pgid": 61}}
        silent = {"plugin": "ee", "nonce": "n7", "phase": "ready", "config": {}, "service": {"pgid": 71}}
        alive = {
            "n1": {"service": True, "background": True, "port": True},
            "n2": {"setup": True, "service": True, "port": False},
            "n3": {"service": True},
            "n4": {"service": True, "port": True},
            "n5": {"service": True, "port": True},
            "n6": {"service": True, "port": True},
            "n7": {"service": True, "port": False},
        }
        plan = agent.plan_adoption([runs, in_setup, failed, twice, odd, no_config, silent], lambda rec: alive[rec["nonce"]])
        self.assertEqual([(p["action"], p["kill"]) for p in plan], [
            ("adopt", []),          # it runs and answers: kept as it is
            ("drop", [21, 22]),     # a setup was running: the panel deploys it again
            ("failed", [31]),       # remembered, so that the same deployment is not retried
            ("drop", [41]),         # a plugin runs once
            ("drop", [51]),
            ("drop", [61]),
            ("drop", [71]),         # its port does not answer
        ])
        self.assertIs(plan[0]["rec"], runs)


def tgz(path, members):
    """A .tgz of (name, bytes | None for a symlink to /etc/passwd)."""
    with tarfile.open(path, "w:gz") as tf:
        for name, data in members:
            info = tarfile.TarInfo(name)
            if data is None:
                info.type = tarfile.SYMTYPE
                info.linkname = "/etc/passwd"
                tf.addfile(info)
            else:
                info.size = len(data)
                tf.addfile(info, io.BytesIO(data))
    return path


class Packages(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)

    def test_a_package_is_unpacked(self):
        pkg = tgz(self.dir / "p.tgz", [
            ("./plugin.yaml", b"id: pp\n"), ("setup.py", b"#!/usr/bin/env python3\nprint(1)\n"),
            ("run.sh", b"echo hi\n"), ("sub/data.txt", b"data"), ("link", None)])
        dst = self.dir / "pkg"
        agent.extract_package(pkg, dst)
        self.assertEqual(sorted(p.relative_to(dst).as_posix() for p in dst.rglob("*") if p.is_file()),
                         ["plugin.yaml", "run.sh", "setup.py", "sub/data.txt"])
        self.assertEqual((dst / "sub" / "data.txt").read_bytes(), b"data")
        # no links: a package is plain files and folders
        self.assertFalse((dst / "link").exists() or (dst / "link").is_symlink())
        if os.name == "posix":
            runnable = {p.name: bool(p.stat().st_mode & 0o111) for p in dst.rglob("*") if p.is_file()}
            self.assertEqual(runnable, {"plugin.yaml": False, "run.sh": True, "setup.py": True, "data.txt": False})

    def test_one_top_folder_is_its_content(self):
        pkg = tgz(self.dir / "p.tgz", [("my-plugin/plugin.yaml", b"id: pp\n"), ("my-plugin/sub/x", b"x")])
        dst = self.dir / "pkg"
        agent.extract_package(pkg, dst)
        self.assertTrue((dst / "plugin.yaml").is_file())
        self.assertTrue((dst / "sub" / "x").is_file())
        self.assertFalse((dst / "my-plugin").exists())

    def test_a_package_cannot_write_outside(self):
        for n, name in enumerate(("../evil.txt", "a/../../evil.txt", "/evil.txt")):
            pkg = tgz(self.dir / f"bad{n}.tgz", [("plugin.yaml", b"id: pp\n"), (name, b"evil")])
            with self.assertRaises(agent.Failed, msg=name):
                agent.extract_package(pkg, self.dir / f"pkg{n}")
            self.assertFalse((self.dir / "evil.txt").exists(), name)
            self.assertFalse((self.dir / f"pkg{n}" / "plugin.yaml").exists(), "nothing of a refused package is unpacked")


if __name__ == "__main__":
    unittest.main()
