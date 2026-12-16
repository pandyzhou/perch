"""Keeps a freshly grabbed Colab GPU at work while nobody else uses it.

Right after a grab nothing uses the GPU for a while. While the GPU is free, this program runs a small
model (Qwen3-0.6B) on it for about 15 seconds every 2-4 minutes. As soon as another program uses the
GPU it stops within seconds and pauses; after the GPU has been idle for a minute it goes on.

How the panel runs it: it writes this file to /content/cg/lib/gpu_warm.py and starts it detached as
`<python> -I -u /content/cg/lib/gpu_warm.py` (cwd /content/cg, stdout and stderr appended to
/content/cg/gpu-warm.log). `<python>` is Colab's own Python, which already has torch and transformers;
nothing is installed. Without arguments this is the supervisor (standard library only: torch and
transformers are imported only by the worker). `--work SECONDS` is the worker, started by the
supervisor. SIGTERM stops the supervisor and its worker (exit 0). A second supervisor exits at once.

Files in the root folder (/content/cg):
  gpu-warm.off      the panel creates it to switch the feature off: the supervisor stops its worker, exits 0
  gpu-warm.events   one line per event, appended: `ready` (first successful run), `paused` (another
                    program uses the GPU), `resumed` (idle again), `failed <reason>`; the panel reads and
                    deletes it
  gpu-warm.reason   written by a failing worker (`ExceptionType: message`) just before exit code 1
"""
import os
import random
import re
import signal
import subprocess
import sys
import time
import traceback

ROOT = '/content/cg'
MODEL = 'Qwen/Qwen3-0.6B'
REVISION = 'c1899de289a04d12100db370d81485cdf75e47ca'  # pinned (Apache-2.0)
WORK_SECONDS = 15           # how long one run generates, after the model is loaded
POLL = 2                    # seconds between polls of nvidia-smi
FIRST_RUN = (15, 45)        # the first run starts this many seconds after start
NEXT_RUN = (120, 240)       # seconds between a successful run and the next
RESUME_JITTER = (0, 10)     # the first run after a pause comes this many seconds after `resumed`
IDLE_FOR_RESUME = 60        # seconds the GPU must stay idle before a pause ends
BUSY_MEMORY_MIB = 1024      # memory.used at or above this means somebody uses the GPU
BUSY_UTIL = 20              # utilization.gpu (%) at or above this, in two polls in a row
FAIL_RETRY = 600            # seconds before a retry after a failure
FAIL_RETRY_LONG = 3600      # ... from the third failure in a row on
FAIL_LONG_AFTER = 3
RUN_TIMEOUT = 900           # a worker running this long (a stuck download) is stopped
KILL_AFTER = 3              # seconds between SIGTERM and SIGKILL
REASON_MAX = 150

APPS_CMD = ['nvidia-smi', '--query-compute-apps=pid,used_memory', '--format=csv,noheader,nounits']
GPU_CMD = ['nvidia-smi', '--query-gpu=utilization.gpu,memory.used', '--format=csv,noheader,nounits']

PROMPTS = [
    'Explain how a transformer language model predicts the next word.',
    'Write a short story about a lighthouse keeper who finds a message in a bottle.',
    'The three main differences between TCP and UDP are',
    'List some tips for keeping a sourdough starter healthy.',
    '请用通俗的话解释一下什么是梯度下降。',
    '写一首关于秋天的短诗。',
    '从前有一座山，山里有一座庙，庙里有',
    '介绍一下北京的几个著名景点和最佳游览时间。',
]


def one_line(text, limit=REASON_MAX):
    """One line, no control characters, at most `limit` characters."""
    text = re.sub(r'[\x00-\x1f\x7f]+', ' ', str(text)).strip()
    return text[:limit]


def parse_apps(text):
    """[(pid, used_memory_mib)] of nvidia-smi's compute apps; `[N/A]` memory is 0, bad lines are skipped."""
    out = []
    for line in (text or '').splitlines():
        parts = [p.strip() for p in line.split(',')]
        if len(parts) != 2:
            continue
        try:
            pid = int(parts[0])
        except ValueError:
            continue
        try:
            mem = int(float(parts[1]))
        except ValueError:
            mem = 0 if parts[1] == '[N/A]' else None
        if mem is None:
            continue
        out.append((pid, mem))
    return out


def parse_gpu(text):
    """(utilization %, memory used MiB) of the first GPU line, or None when it does not parse."""
    for line in (text or '').splitlines():
        if not line.strip():
            continue
        parts = [p.strip() for p in line.split(',')]
        if len(parts) != 2:
            return None
        try:
            return int(float(parts[0])), int(float(parts[1]))
        except ValueError:
            return None
    return None


def run_command(argv):
    """(returncode, stdout); (-1, '') when the command cannot run or hangs."""
    try:
        p = subprocess.run(argv, capture_output=True, text=True, timeout=10)
        return p.returncode, p.stdout
    except (OSError, subprocess.SubprocessError):
        return -1, ''


def scan_proc():
    """[(pid, argv)] of every process, read from /proc."""
    out = []
    try:
        names = os.listdir('/proc')
    except OSError:
        return out
    for name in names:
        if not name.isdigit():
            continue
        try:
            with open('/proc/%s/cmdline' % name, 'rb') as f:
                raw = f.read()
        except OSError:
            continue
        argv = [a.decode('utf-8', 'replace') for a in raw.split(b'\0') if a]
        out.append((int(name), argv))
    return out


def is_supervisor(argv):
    return '--work' not in argv and any(a.endswith('gpu_warm.py') for a in argv)


class Supervisor:
    def __init__(self, root, run, now, spawn, rng, scan, pid=None):
        self.root = root
        self.run = run
        self.now = now
        self.spawn = spawn
        self.rng = rng
        self.scan = scan
        self.pid = os.getpid() if pid is None else pid
        self.checked_others = False
        self.state = 'active'
        self.worker = None
        self.worker_started = 0.0
        self.next_run = now() + rng.uniform(*FIRST_RUN)
        self.idle_since = None
        self.util_streak = 0
        self.failures = 0
        self.ready_sent = False

    def path(self, name):
        return os.path.join(self.root, name)

    def emit(self, text):
        try:
            with open(self.path('gpu-warm.events'), 'a', encoding='utf-8') as f:
                f.write(one_line(text, REASON_MAX + 10) + '\n')
        except OSError as e:
            print('gpu-warm: cannot write an event: %s' % e, file=sys.stderr)

    def read_reason(self):
        p = self.path('gpu-warm.reason')
        try:
            with open(p, encoding='utf-8', errors='replace') as f:
                text = one_line(f.read())
        except OSError:
            text = ''
        try:
            os.remove(p)
        except OSError:
            pass
        return text

    def stop_worker(self):
        w = self.worker
        if w is None:
            return
        self.worker = None
        if w.poll() is not None:
            return
        try:
            w.terminate()
            try:
                w.wait(KILL_AFTER)
            except subprocess.TimeoutExpired:
                w.kill()
                w.wait(KILL_AFTER)
        except OSError:
            pass

    def start_worker(self):
        self.read_reason()  # a stale file of an earlier run
        argv = [sys.executable, '-I', '-u', os.path.abspath(__file__), '--work', str(WORK_SECONDS)]
        self.worker = self.spawn(argv)
        self.worker_started = self.now()

    def fail(self, reason):
        self.failures += 1
        self.emit('failed ' + one_line(reason))
        delay = FAIL_RETRY_LONG if self.failures >= FAIL_LONG_AFTER else FAIL_RETRY
        self.next_run = self.now() + delay

    def tick(self):
        """One poll. False means: exit."""
        if not self.checked_others:
            self.checked_others = True
            for pid, argv in self.scan():
                if pid != self.pid and is_supervisor(argv):
                    return False
        if os.path.exists(self.path('gpu-warm.off')):
            self.stop_worker()
            return False
        rc1, out1 = self.run(APPS_CMD)
        rc2, out2 = self.run(GPU_CMD)
        if rc1 != 0 or rc2 != 0:
            return True
        gpu = parse_gpu(out2)
        if gpu is None:
            return True
        apps = parse_apps(out1)
        util, mem = gpu
        now = self.now()

        w = self.worker
        if w is not None:
            # the readings above may still count a worker that has just exited: after handling
            # an exit or a timeout, leave the busy check to the next tick, which reads afresh
            code = w.poll()
            if code is not None:
                self.worker = None
                if code == 0:
                    self.failures = 0
                    if not self.ready_sent:
                        self.ready_sent = True
                        self.emit('ready')
                    self.next_run = now + self.rng.uniform(*NEXT_RUN)
                else:
                    self.fail(self.read_reason() or 'exit code %d' % code)
                return True
            elif now - self.worker_started >= RUN_TIMEOUT:
                self.stop_worker()
                self.read_reason()
                self.fail('timeout')
                return True

        self.util_streak = self.util_streak + 1 if util >= BUSY_UTIL and w is None else 0
        own = w.pid if w is not None else None
        busy = any(pid != own for pid, _ in apps)
        if w is None and (mem >= BUSY_MEMORY_MIB or self.util_streak >= 2):
            busy = True

        if busy:
            self.idle_since = None
            if w is not None:
                self.stop_worker()
                self.read_reason()
            if self.state == 'active':
                self.state = 'paused'
                self.emit('paused')
            return True
        if self.state == 'paused':
            if self.idle_since is None:
                self.idle_since = now
            if now - self.idle_since >= IDLE_FOR_RESUME:
                self.state = 'active'
                self.idle_since = None
                self.emit('resumed')
                self.next_run = now + self.rng.uniform(*RESUME_JITTER)
            return True
        if w is None and now >= self.next_run:
            self.start_worker()
        return True


def work(seconds):
    """The worker: load the model, generate for `seconds`, discard the output."""
    os.environ.setdefault('HF_HUB_DISABLE_PROGRESS_BARS', '1')
    os.environ.setdefault('HF_HUB_DISABLE_TELEMETRY', '1')
    try:
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer
        if not torch.cuda.is_available():
            raise RuntimeError('no CUDA')
        cache = os.path.join(ROOT, 'gpu-warm-model')
        tok = AutoTokenizer.from_pretrained(MODEL, revision=REVISION, cache_dir=cache, padding_side='left')
        model = AutoModelForCausalLM.from_pretrained(
            MODEL, revision=REVISION, cache_dir=cache, dtype=torch.float16)
        model = model.to('cuda').eval()
        pad = tok.pad_token_id if tok.pad_token_id is not None else tok.eos_token_id
        batch = tok(PROMPTS, return_tensors='pt', padding=True).to('cuda')
        end = time.monotonic() + seconds
        with torch.inference_mode():
            while time.monotonic() < end:
                model.generate(**batch, max_new_tokens=64, do_sample=True, temperature=0.9,
                               top_p=0.95, pad_token_id=pad)
                torch.cuda.synchronize()
        return 0
    except BaseException as e:
        traceback.print_exc()
        reason = 'no CUDA' if str(e) == 'no CUDA' else '%s: %s' % (type(e).__name__, e)
        try:
            with open(os.path.join(ROOT, 'gpu-warm.reason'), 'w', encoding='utf-8') as f:
                f.write(one_line(reason) + '\n')
        except OSError:
            pass
        return 1


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if '--work' in argv:
        i = argv.index('--work')
        try:
            seconds = float(argv[i + 1])
        except (IndexError, ValueError):
            seconds = WORK_SECONDS
        return work(seconds)
    sup = Supervisor(ROOT, run_command, time.time,
                     lambda a: subprocess.Popen(a), random.Random(), scan_proc)

    def on_term(signum, frame):
        sup.stop_worker()
        sys.exit(0)

    signal.signal(signal.SIGTERM, on_term)
    while sup.tick():
        time.sleep(POLL)
    sup.stop_worker()
    return 0


if __name__ == '__main__':
    sys.exit(main())
