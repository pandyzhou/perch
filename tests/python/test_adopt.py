"""src/adopt.py against the Colab CLI itself.

The script gives the CLI's session store a record, with the CLI's own classes. Those are no public
interface: a CLI that renames one of them has to fail here, not on a machine that costs compute
units. So most of these checks need the package google-colab-cli, in the version the image has (the
Dockerfile's COLAB_CLI_VERSION). CI installs it for the image's Python and sets NEED_COLAB_CLI, which
turns a missing package from skipped checks into failed ones. Nothing here talks to Colab.

Run: python -m unittest discover -s tests/python -v
"""
import contextlib
import io
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))
import adopt  # noqa: E402

try:
    import colab_cli
except ImportError:
    colab_cli = None

NEEDED = bool(os.environ.get("NEED_COLAB_CLI"))
L4 = "gpu-l4-s-xyz1a0-1a2b3c4d5e6f7"
T4 = "gpu-t4-s-xyz1b1-7f6e5d4c3b2a1"


class FakeClient:
    """What Colab lists, without Colab."""

    def __init__(self, assignments):
        self.assignments = assignments

    def list_assignments(self):
        return list(self.assignments)


class FakeState:
    """The CLI's `state`: its real session store and history, in a folder of the test."""

    def __init__(self, folder, assignments):
        from colab_cli.history import HistoryLogger
        from colab_cli.state import StateStore

        self.client = FakeClient(assignments)
        self.store = StateStore(os.path.join(folder, "sessions.json"))
        self.history = HistoryLogger(os.path.join(folder, "history"))


def listed(endpoint, accelerator="L4", variant=1, shape=0):
    """An assignment as Colab's list has it (the CLI's own reading of the answer)."""
    from colab_cli.client import ListedAssignment

    return ListedAssignment.model_validate(
        {
            "accelerator": accelerator,
            "endpoint": endpoint,
            "variant": variant,
            "machineShape": shape,
            "runtimeProxyInfo": {"token": "proxy-token", "tokenExpiresInSeconds": 3600, "url": f"https://8080-{endpoint}.example.dev"},
        }
    )


class Arguments(unittest.TestCase):
    def test_wrong_arguments_are_refused_before_the_cli_is_touched(self):
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            self.assertEqual(adopt.main(["l4-1214-1925"]), 2)
            self.assertEqual(adopt.main([]), 2)
        self.assertIn("usage", err.getvalue())


@unittest.skipUnless(colab_cli or NEEDED, "google-colab-cli is not installed")
class Adopt(unittest.TestCase):
    def setUp(self):
        self.assertIsNotNone(colab_cli, "NEED_COLAB_CLI is set, and google-colab-cli cannot be imported")
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = folder.name

    def test_a_listed_machine_gets_its_record_back(self):
        state = FakeState(self.folder, [listed(T4, "T4"), listed(L4)])
        self.assertTrue(adopt.adopt(state, "l4-1214-1925", L4))
        got = state.store.get("l4-1214-1925")
        self.assertEqual((got.name, got.endpoint), ("l4-1214-1925", L4))
        # the proxy address and token of the assignment, and when that token ends
        self.assertEqual((got.token, got.url), ("proxy-token", f"https://8080-{L4}.example.dev"))
        self.assertIsNotNone(got.token_expires_at)
        self.assertEqual((got.variant, got.accelerator, got.machine_shape), ("GPU", "L4", "STANDARD"))
        # no kernel yet: the next command starts one
        self.assertIsNone(got.kernel_id)
        self.assertIsNone(got.session_id)
        # the other machine got no record, and the session's history tells what happened
        self.assertEqual(list(state.store.list()), ["l4-1214-1925"])
        events = state.history.get_history("l4-1214-1925")
        self.assertEqual([(e["event_type"], e["endpoint"]) for e in events], [("session_adopted", L4)])

    def test_the_record_is_what_colab_new_writes(self):
        # the words `colab new` stores for the same machine, next to the adopted record
        from colab_cli.client import Accelerator, Shape, Variant
        from colab_cli.state import SessionState

        state = FakeState(self.folder, [listed(L4)])
        self.assertTrue(adopt.adopt(state, "adopted", L4))
        state.store.add(
            SessionState(
                name="new",
                token="t",
                url="u",
                endpoint=L4,
                variant=Variant.GPU.value,
                accelerator=Accelerator.L4.value,
                machine_shape=Shape.STANDARD.name,
            )
        )
        a, n = state.store.get("adopted"), state.store.get("new")
        self.assertEqual((a.variant, a.accelerator, a.machine_shape), (n.variant, n.accelerator, n.machine_shape))
        self.assertEqual(set(a.model_dump()), set(n.model_dump()))

    def test_a_cpu_machine_with_much_memory(self):
        state = FakeState(self.folder, [listed("m-s-xyz1b1-1abc2def3ghi4", "NONE", 0, 1)])
        self.assertTrue(adopt.adopt(state, "cpu-1214-1925", "m-s-xyz1b1-1abc2def3ghi4"))
        got = state.store.get("cpu-1214-1925")
        self.assertEqual((got.variant, got.accelerator, got.machine_shape), ("DEFAULT", "NONE", "HIGH_RAM"))

    def test_a_machine_colab_does_not_list_is_not_adopted(self):
        state = FakeState(self.folder, [listed(T4, "T4")])
        self.assertFalse(adopt.adopt(state, "l4-1214-1925", L4))
        self.assertEqual(state.store.list(), {})
        self.assertFalse(os.path.exists(os.path.join(self.folder, "history", "l4-1214-1925.jsonl")))


@unittest.skipUnless(colab_cli or NEEDED, "google-colab-cli is not installed")
class Main(unittest.TestCase):
    """main() with the CLI's own shared state, which is given a list and a folder instead of Colab."""

    def setUp(self):
        self.assertIsNotNone(colab_cli, "NEED_COLAB_CLI is set, and google-colab-cli cannot be imported")
        from colab_cli.common import state

        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        fake = FakeState(folder.name, [listed(L4)])
        # where the CLI keeps what it made once: its client, its session store, its history
        for name, value in (("_client", fake.client), ("_store", fake.store), ("_history", fake.history)):
            self.assertIn(name, vars(state), f"the CLI's state has no {name} any more")
            self.addCleanup(setattr, state, name, getattr(state, name))
            setattr(state, name, value)
        for name in ("auth_provider", "use_public_api"):
            self.assertIn(name, vars(state), f"the CLI's state has no {name} any more")
            self.addCleanup(setattr, state, name, getattr(state, name))
        self.state = state

    def run_main(self, *argv):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            status = adopt.main(list(argv))
        return status, out.getvalue().strip()

    def test_adopted(self):
        from colab_cli.auth import AuthProvider

        self.assertEqual(self.run_main("l4-1214-1925", L4, "adc"), (0, "adopted"))
        self.assertIs(self.state.auth_provider, AuthProvider.ADC)
        self.assertEqual(self.state.store.get("l4-1214-1925").endpoint, L4)
        self.assertEqual(self.run_main("l4-1214-1925", L4, "oauth2"), (0, "adopted"))
        self.assertIs(self.state.auth_provider, AuthProvider.OAUTH2)

    def test_not_assigned_any_more(self):
        self.assertEqual(self.run_main("t4-1213-0802", T4, "oauth2"), (3, "the machine is not assigned any more"))
        self.assertIsNone(self.state.store.get("t4-1213-0802"))

    def test_the_public_api_is_chosen_as_the_cli_chooses_it(self):
        before = os.environ.get("COLAB_CLI_PUBLIC_API")
        self.addCleanup(lambda: os.environ.pop("COLAB_CLI_PUBLIC_API", None) if before is None else os.environ.__setitem__("COLAB_CLI_PUBLIC_API", before))
        os.environ["COLAB_CLI_PUBLIC_API"] = "true"
        self.assertEqual(self.run_main("l4-1214-1925", L4, "oauth2")[0], 0)
        self.assertIs(self.state.use_public_api, True)
        os.environ["COLAB_CLI_PUBLIC_API"] = "0"
        self.assertEqual(self.run_main("l4-1214-1925", L4, "oauth2")[0], 0)
        self.assertIs(self.state.use_public_api, False)


if __name__ == "__main__":
    unittest.main()
