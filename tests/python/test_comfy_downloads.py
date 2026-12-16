"""The agent and plugin subprocesses share model files, not other plugins' downloads."""
import hashlib
import multiprocessing
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))
import cg  # noqa: E402

URL = "https://example.org/model?signature=private-query"
DATA = b"shared model"
SHA = hashlib.sha256(DATA).hexdigest()


def _first_download(models, locks, dst, started, finish):
    # Separate interpreter, like a plugin background script. Signal only after acquiring flock.
    def fetch(url, headers, part, *args):
        part.write_bytes(DATA)
        started.set()
        if not finish.wait(15):
            raise TimeoutError()

    with patch.multiple(cg, COMFY_MODELS=models, LOCK_DIR=locks, _fetch=fetch):
        cg.fetch_file(URL, dst, size=len(DATA), sha256=SHA, on_progress=lambda *_: None)


class SharedDownloads(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.models = self.root / "ComfyUI" / "models"
        self.dst = self.models / "vae" / "test.safetensors"
        self.dst.parent.mkdir(parents=True)
        self.locks = self.root / "locks"
        self.enterContext(patch.multiple(cg, COMFY_MODELS=self.models, LOCK_DIR=str(self.locks)))
        self.fetch = self.enterContext(patch.object(cg, "_fetch", side_effect=self.transfer))

    @staticmethod
    def transfer(url, headers, part, *args):
        part.write_bytes(DATA)

    def download(self, url=URL, **kwargs):
        return cg.fetch_file(url, self.dst, on_progress=lambda *_: None, **kwargs)

    @unittest.skipIf(cg.fcntl is None, "the machine locks use flock")
    def test_script_and_agent_download_once_across_processes(self):
        context = multiprocessing.get_context("spawn")
        started, finish = context.Event(), context.Event()
        child = context.Process(target=_first_download,
                                args=(self.models, str(self.locks), self.dst, started, finish))
        child.start()
        try:
            self.assertTrue(started.wait(15))
            with self.assertRaises(cg.Busy):
                self.download(wait=False)
            with self.assertRaises(cg.Cancelled):
                self.download(cancel=lambda: True)
            finish.set()
            self.assertFalse(self.download(size=len(DATA)))
        finally:
            finish.set()
            child.join(15)
            if child.is_alive():
                child.terminate()
                child.join()
        self.assertEqual(child.exitcode, 0)
        self.assertEqual(self.dst.read_bytes(), DATA)
        self.fetch.assert_not_called()

    def test_no_shortcut_on_conflicts_even_if_size_matches(self):
        self.assertTrue(self.download(size=len(DATA), sha256=SHA.upper(),
                                      headers={"Authorization": "Bearer private-header"}))
        with patch.object(cg, "_sha256", side_effect=AssertionError("rehashed unchanged model")):
            self.assertTrue(cg.download_complete(URL, self.dst, sha256=SHA))
            self.assertFalse(self.download(size_hint=123))  # approximate, not a constraint
            self.assertTrue(cg.download_complete(URL + "2", self.dst, sha256=SHA))
            self.assertFalse(self.download(URL + "2", sha256=SHA))
            self.assertFalse(self.download())  # the mirror did not replace the original source
        for url, options in [(URL + "2", {}), (URL, {"sha256": "0" * 64}),
                             (URL + "2", {"sha256": "0" * 64}), (URL, {"size": len(DATA) + 1})]:
            with self.subTest(options=options):
                self.assertFalse(cg.download_complete(url, self.dst, **options))
                with self.assertRaisesRegex(RuntimeError, "冲突") as error:
                    self.download(url, **options)
                self.assertNotIn("private-query", str(error.exception))
        self.fetch.assert_called_once()
        self.assertEqual(self.dst.read_bytes(), DATA)
        for p in self.locks.iterdir():
            self.assertNotIn(b"private-query", p.read_bytes())
            self.assertNotIn(b"private-header", p.read_bytes())
            self.assertNotIn(b"example.org", p.read_bytes())

    def test_adoption_checks_digest_and_never_weakens_it(self):
        self.dst.write_bytes(DATA)
        self.assertTrue(cg.download_complete(URL, self.dst, size=len(DATA)))
        self.assertFalse(cg.download_complete(URL + "2", self.dst))
        mirror = URL + "2"
        self.assertFalse(cg.download_complete(mirror, self.dst, sha256="1" * 64))
        with self.assertRaises(cg.Cancelled):
            cg.download_complete(mirror, self.dst, sha256=SHA, cancel=lambda: True)
        self.assertTrue(cg.download_complete(mirror, self.dst, sha256=SHA))
        self.assertFalse(self.download())
        other = self.dst.with_suffix(".new")
        other.write_bytes(b"x" * len(DATA))
        other.replace(self.dst)
        self.assertFalse(cg.download_complete(URL, self.dst))
        with self.assertRaisesRegex(RuntimeError, "冲突"):
            self.download()
        self.fetch.assert_not_called()

    def interrupt_download(self):
        def interrupted(url, headers, part, ctl, *args):
            part.write_bytes(DATA[:3])
            ctl.write_bytes(b"partial map")
            raise cg.Cancelled()

        self.fetch.side_effect = interrupted
        with self.assertRaises(cg.Cancelled):
            self.download(size=len(DATA), sha256=SHA)

    def test_same_source_resumes_interrupted_download(self):
        self.interrupt_download()

        def resume(url, headers, part, ctl, *args):
            self.assertEqual(part.read_bytes(), DATA[:3])
            self.assertEqual(ctl.read_bytes(), b"partial map")
            part.write_bytes(DATA)

        self.fetch.side_effect = resume
        self.assertTrue(self.download())
        self.assertTrue(cg.download_complete(URL, self.dst, sha256=SHA))

    def test_changed_source_discards_partial_and_stale_constraints(self):
        self.interrupt_download()
        replacement = b"a different model"

        def fresh(url, headers, part, ctl, *args):
            self.assertFalse(part.exists())
            self.assertFalse(ctl.exists())
            part.write_bytes(replacement)

        self.fetch.side_effect = fresh
        self.assertTrue(self.download(URL + "2"))
        self.assertEqual(self.dst.read_bytes(), replacement)
        self.assertEqual(self.fetch.call_count, 2)
        self.assertTrue(cg.download_complete(URL + "2", self.dst))
        self.assertFalse(cg.download_complete(URL, self.dst))

    def test_unknown_partial_file_is_not_promoted(self):
        self.dst.with_name(self.dst.name + ".part").write_bytes(b"x" * len(DATA))
        self.assertTrue(self.download(size=len(DATA)))
        self.assertEqual(self.dst.read_bytes(), DATA)
        self.fetch.assert_called_once()

    def test_failed_verification_can_retry_and_unrelated_paths_keep_old_behavior(self):
        with self.assertRaisesRegex(RuntimeError, "校验失败"):
            self.download(sha256="1" * 64)
        self.assertFalse(self.dst.exists())
        self.assertTrue(self.download(sha256=SHA))
        outside = self.root / "ComfyUI" / "models-other" / self.dst.name
        outside.parent.mkdir()
        outside.write_bytes(DATA)
        self.assertTrue(cg.download_complete(URL, outside, sha256="1" * 64))
        self.assertFalse(cg.fetch_file(URL + "2", outside, sha256="1" * 64))
        self.assertEqual(self.fetch.call_count, 2)
