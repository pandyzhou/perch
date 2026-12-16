"""src/gpu_warm.py: the supervisor with a fake nvidia-smi, clock and worker (no torch, no GPU).

Run: python -m unittest discover -s tests/python -v
"""
import os
import random
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))
import gpu_warm as gw  # noqa: E402


class FakeWorker:
    def __init__(self, pid):
        self.pid = pid
        self.code = None
        self.terminated = False
        self.killed = False

    def poll(self):
        return self.code

    def terminate(self):
        self.terminated = True
        self.code = -15

    def kill(self):
        self.killed = True
        self.code = -9

    def wait(self, timeout=None):
        return self.code


class Env:
    """A fake machine: nvidia-smi answers, a clock and a spawner."""

    def __init__(self, root, scan=None):
        self.root = root
        self.t = 1000.0
        self.apps = []          # [(pid, mem)] as nvidia-smi reports them
        self.util = 0
        self.mem = 0
        self.smi_fails = False
        self.spawned = []
        self.next_pid = 5000
        self.sup = gw.Supervisor(root, self.run, lambda: self.t, self.spawn, random.Random(7),
                                 scan or (lambda: []), pid=1)

    def run(self, argv):
        if self.smi_fails:
            return 9, ''
        if argv == gw.APPS_CMD:
            return 0, ''.join('%d, %d\n' % a for a in self.apps)
        return 0, '%d, %d\n' % (self.util, self.mem)

    def spawn(self, argv):
        self.next_pid += 1
        w = FakeWorker(self.next_pid)
        w.argv = argv
        self.spawned.append(w)
        return w

    def tick(self, seconds=2):
        self.t += seconds
        return self.sup.tick()

    def run_for(self, seconds):
        for _ in range(int(seconds // 2)):
            self.tick()

    def events(self):
        p = os.path.join(self.root, 'gpu-warm.events')
        if not os.path.exists(p):
            return []
        with open(p, encoding='utf-8') as f:
            lines = f.read().splitlines()
        os.remove(p)
        return lines

    def until_spawn(self, limit=400):
        n = len(self.spawned)
        for _ in range(limit // 2):
            self.tick()
            if len(self.spawned) > n:
                return self.spawned[-1]
        raise AssertionError('no worker started')


class Base(unittest.TestCase):
    def setUp(self):
        self._dir = tempfile.TemporaryDirectory()
        self.addCleanup(self._dir.cleanup)
        self.root = self._dir.name
        self.env = Env(self.root)


class ParseTest(unittest.TestCase):
    def test_apps(self):
        self.assertEqual(gw.parse_apps('123, 456\n789, 10\n'), [(123, 456), (789, 10)])
        self.assertEqual(gw.parse_apps('123, [N/A]\n'), [(123, 0)])
        self.assertEqual(gw.parse_apps('garbage\nx, 5\n7, y\n8, 9\n'), [(8, 9)])
        self.assertEqual(gw.parse_apps(''), [])

    def test_gpu(self):
        self.assertEqual(gw.parse_gpu('37, 2048\n'), (37, 2048))
        self.assertEqual(gw.parse_gpu('0, 3\n55, 99\n'), (0, 3))
        self.assertIsNone(gw.parse_gpu('garbage'))
        self.assertIsNone(gw.parse_gpu('[N/A], 3'))
        self.assertIsNone(gw.parse_gpu(''))


class IdleTest(Base):
    def test_first_run_window_and_ready_once(self):
        e = self.env
        start = e.t
        w = e.until_spawn()
        self.assertTrue(15 <= e.t - start <= 47)
        self.assertEqual(w.argv[1:3], ['-I', '-u'])
        self.assertEqual(w.argv[-2:], ['--work', '15'])
        w.code = 0
        done = e.t + 2
        w2 = e.until_spawn()
        self.assertTrue(120 <= e.t - done + 2 <= 244, e.t - done)
        self.assertEqual(e.events(), ['ready'])
        w2.code = 0
        e.until_spawn()
        self.assertEqual(e.events(), [])

    def test_own_pid_is_not_busy(self):
        e = self.env
        w = e.until_spawn()
        e.apps = [(w.pid, 800)]
        e.mem = 800
        e.run_for(10)
        self.assertFalse(w.terminated)
        self.assertEqual(e.events(), [])


class BusyTest(Base):
    def test_other_process_stops_worker(self):
        e = self.env
        w = e.until_spawn()
        e.apps = [(w.pid, 800), (42, 300)]
        e.tick()
        self.assertTrue(w.terminated)
        self.assertEqual(e.events(), ['paused'])
        e.tick()
        self.assertEqual(e.events(), [])
        self.assertEqual(len(e.spawned), 1)

    def test_memory_without_worker_pauses(self):
        e = self.env
        e.mem = 1024
        e.tick()
        self.assertEqual(e.events(), ['paused'])

    def test_util_needs_two_polls(self):
        e = self.env
        e.util = 50
        e.tick()
        self.assertEqual(e.events(), [])
        e.util = 0
        e.tick()
        e.util = 50
        e.tick()
        self.assertEqual(e.events(), [])
        e.tick()
        self.assertEqual(e.events(), ['paused'])

    def test_resume_after_60s_idle_and_reset(self):
        e = self.env
        e.mem = 2000
        e.tick()
        self.assertEqual(e.events(), ['paused'])
        e.mem = 0
        e.run_for(40)
        e.mem = 2000
        e.tick()
        e.mem = 0
        e.run_for(56)
        self.assertEqual(e.events(), [])
        e.run_for(10)
        self.assertEqual(e.events(), ['resumed'])
        e.run_for(12)
        self.assertEqual(len(e.spawned), 1)


class ExitRaceTest(Base):
    def exit_with(self, code):
        e = self.env
        w = e.until_spawn()
        # the readings still show the worker that exits in this very tick
        e.apps = [(w.pid, 1500)]
        e.mem = 1500
        w.code = code
        t = e.t + 2
        e.tick()
        return e, t

    def test_exit_0_is_no_pause(self):
        e, t = self.exit_with(0)
        self.assertEqual(e.events(), ['ready'])
        e.apps, e.mem = [], 0
        n = len(e.spawned)
        while len(e.spawned) == n:
            e.tick()
        self.assertTrue(120 <= e.t - t <= 244, e.t - t)
        self.assertEqual(e.events(), [])

    def test_exit_1_is_no_pause(self):
        e, t = self.exit_with(1)
        self.assertEqual(e.events(), ['failed exit code 1'])
        e.apps, e.mem = [], 0
        e.run_for(100)
        self.assertEqual(e.events(), [])


class FailureTest(Base):
    def fail_once(self, code=1, reason=None):
        e = self.env
        w = e.until_spawn(4000)
        if reason:
            with open(os.path.join(self.root, 'gpu-warm.reason'), 'w') as f:
                f.write(reason + '\n')
        w.code = code
        e.tick()
        return e.t

    def test_reason_file_and_exit_code(self):
        e = self.env
        self.fail_once(1, 'RuntimeError: boom')
        self.assertEqual(e.events(), ['failed RuntimeError: boom'])
        self.assertFalse(os.path.exists(os.path.join(self.root, 'gpu-warm.reason')))
        t = self.fail_once(3)
        self.assertEqual(e.events(), ['failed exit code 3'])
        self.assertIsNotNone(t)

    def test_retry_delays_and_reset(self):
        e = self.env
        times = []
        for _ in range(3):
            w = e.until_spawn(4000)
            times.append(e.t)
            w.code = 1
            e.tick()
            failed_at = e.t
        e.events()
        # the third failure in a row waits an hour
        e.run_for(3500)
        self.assertEqual(len(e.spawned), 3)
        w = e.until_spawn(200)
        self.assertGreaterEqual(e.t - failed_at, 3600)
        w.code = 0
        e.tick()
        w = e.until_spawn(400)
        w.code = 1
        e.tick()
        t = e.t
        e.until_spawn(700)
        self.assertTrue(600 <= e.t - t <= 604)
        self.assertGreater(times[1] - times[0], 599)

    def test_timeout(self):
        e = self.env
        w = e.until_spawn()
        e.run_for(gw.RUN_TIMEOUT - 10)
        self.assertFalse(w.terminated)
        e.run_for(20)
        self.assertTrue(w.terminated)
        self.assertEqual(e.events(), ['failed timeout'])


class MiscTest(Base):
    def test_smi_failure_changes_nothing(self):
        e = self.env
        e.smi_fails = True
        e.run_for(200)
        self.assertEqual(e.spawned, [])
        self.assertEqual(e.events(), [])
        e.smi_fails = False
        w = e.until_spawn()
        e.smi_fails = True
        e.apps = [(99, 1)]
        e.run_for(10)
        self.assertFalse(w.terminated)
        self.assertEqual(e.events(), [])

    def test_off_file(self):
        e = self.env
        w = e.until_spawn()
        open(os.path.join(self.root, 'gpu-warm.off'), 'w').close()
        self.assertFalse(e.tick())
        self.assertTrue(w.terminated)
        self.assertEqual(e.events(), [])

    def test_second_supervisor_exits(self):
        other = [(77, ['python', '-I', '-u', '/content/cg/lib/gpu_warm.py'])]
        e = Env(self.root, scan=lambda: other)
        self.assertFalse(e.tick())
        worker = [(77, ['python', '-I', '-u', '/content/cg/lib/gpu_warm.py', '--work', '15'])]
        e = Env(self.root, scan=lambda: worker + [(1, ['python', 'gpu_warm.py'])])
        self.assertTrue(e.tick())


if __name__ == '__main__':
    unittest.main()
