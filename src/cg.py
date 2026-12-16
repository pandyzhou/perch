"""Helpers for the scripts of Colab Grabber plugins (setup, start, background).

The machine agent puts this module on PYTHONPATH, so a plugin script can `import cg`. The markers
printed here are read by the agent from the script's output (docs/architecture.md). The
agent downloads the files a plugin declares with the same code.
"""
import hashlib
import json
import os
import posixpath
import re
import shutil
import signal
import stat
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path, PurePath

try:
    import fcntl
except ImportError:  # not Linux (tests): no locks between processes
    fcntl = None

UA = {"User-Agent": "colab-grabber-agent"}
LOCK_DIR = "/tmp/cg-locks"
COMFY_MODELS = Path("/content/ComfyUI/models")
CHUNK = 4 << 20


class Cancelled(Exception):
    """The download was called off (its deployment was stopped or replaced)."""


class Busy(Exception):
    """Another process is downloading the same file right now."""


# ---------------------------------------------------------------- markers

def _say(text):
    try:
        sys.stdout.write(text + "\n")
        sys.stdout.flush()
    except (OSError, ValueError):
        pass


def _one_line(text):
    # a marker is one line: the agent reads the output line by line
    return " ".join(part.strip() for part in str(text).splitlines() if part.strip())


def step(text):
    """Start a new step of the deployment; the panel shows it."""
    _say("::step::" + _one_line(text))


def progress(pct):
    """Progress of the current step, 0-100."""
    try:
        value = max(0.0, min(100.0, float(pct)))
    except (TypeError, ValueError):
        return
    _say("::progress::%g" % round(value, 1))


def warn(text):
    """A log line shown with ⚠️."""
    _say("::warn::" + _one_line(text))


def error(text):
    """The error shown when the script then fails; several lines may be given."""
    lines = [line.rstrip() for line in str(text).splitlines() if line.strip()] or ["出错了"]
    for line in lines:
        _say("::error::" + line)


def log(text):
    """Plain log lines."""
    for line in str(text).splitlines():
        _say(line)


# ---------------------------------------------------------------- commands, settings, paths

def run(cmd, what, timeout=1800, **kwargs):
    """Run a command (a list, or a string for the shell) and return its output. Raises
    RuntimeError("<what>失败：<tail of the output>") when it fails."""
    try:
        p = subprocess.run(cmd, shell=isinstance(cmd, str), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                           text=True, errors="replace", timeout=timeout, **kwargs)
    except subprocess.TimeoutExpired:
        raise RuntimeError(f"{what}超时（超过 {timeout} 秒）") from None
    if p.returncode != 0:
        raise RuntimeError(f"{what}失败：\n{(p.stdout or '')[-1500:]}")
    return p.stdout


def settings():
    """The plugin's settings.json: the values set on the 插件 page and, under "_models", the
    extra models with the paths they are downloaded to."""
    path = os.environ.get("CG_SETTINGS")
    if not path:
        return {}
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


_VAR = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}")


def expand_with(path, env, work=None):
    """`${NAME}` replaced from `env`; a relative result is taken from `work`. Refuses unknown
    names, `..` and NUL (ValueError with the reason in Chinese)."""
    if not isinstance(path, str) or not path.strip():
        raise ValueError("路径是空的")
    original = path.strip()

    def var(m):
        name = m.group(1)
        value = env.get(name)
        if value is None:
            raise ValueError(f"路径「{original}」里的变量 {name} 没有定义")
        return str(value)

    out = _VAR.sub(var, original)
    if "\0" in out:
        raise ValueError(f"路径「{original}」里有不允许的字符")
    if not out.startswith("/"):
        if not work:
            raise ValueError(f"相对路径「{original}」需要 CG_WORK")
        base = work.as_posix() if isinstance(work, PurePath) else str(work)
        out = base.rstrip("/") + "/" + out
    if ".." in out.split("/"):
        raise ValueError(f"路径「{original}」不能包含 ..")
    out = posixpath.normpath(out)
    if out.startswith("//"):
        out = "/" + out.lstrip("/")
    return out


def expand(path):
    """`${…}` from the environment; a relative path is relative to $CG_WORK."""
    return expand_with(path, os.environ, os.environ.get("CG_WORK"))


# ---------------------------------------------------------------- downloads

_children = set()
_children_lock = threading.Lock()
_aria_failed = [False]


def kill_children():
    """Stop the downloads this process runs (aria2c); the agent calls it when it is replaced."""
    with _children_lock:
        procs = list(_children)
    for p in procs:
        try:
            p.kill()
        except OSError:
            pass


def complete(dst, size=None):
    """The file is there: with exactly `size` bytes or, without a size, not empty."""
    try:
        st = os.stat(dst)
    except OSError:
        return False
    if not stat.S_ISREG(st.st_mode):
        return False
    return st.st_size == size if size else st.st_size > 0


class _Lock:
    """One download per destination at a time, across processes (flock)."""

    def __init__(self, key):
        self.path = os.path.join(LOCK_DIR, hashlib.sha1(key.encode()).hexdigest()[:24] + ".lock")
        self.f = None

    def acquire(self, wait=True, cancel=None):
        if fcntl is None:
            return
        os.makedirs(LOCK_DIR, exist_ok=True)
        self.f = open(self.path, "a")
        while True:
            try:
                fcntl.flock(self.f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                return
            except OSError:
                if not wait:
                    self.release()
                    raise Busy() from None
                if cancel is not None and cancel():
                    self.release()
                    raise Cancelled() from None
                time.sleep(1)

    def release(self):
        if self.f is not None:
            try:
                self.f.close()  # closing the file drops the lock
            except OSError:
                pass
            self.f = None


def ensure_aria2():
    """aria2c is there, or installed now with apt; False when it cannot be had."""
    if shutil.which("aria2c"):
        return True
    if _aria_failed[0] or not shutil.which("apt-get"):
        return False
    lock = _Lock("apt-get install aria2")  # two apt-get at once fail on dpkg's lock
    env = dict(os.environ, DEBIAN_FRONTEND="noninteractive")
    try:
        lock.acquire()
        for cmd in (["apt-get", "install", "-y", "-qq", "aria2"], ["apt-get", "update", "-qq"],
                    ["apt-get", "install", "-y", "-qq", "aria2"]):
            if shutil.which("aria2c"):
                return True
            try:
                subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env, timeout=600)
            except (OSError, subprocess.SubprocessError):
                pass
        if shutil.which("aria2c"):
            return True
    finally:
        lock.release()
    _aria_failed[0] = True
    return False


def _size(path):
    try:
        return os.stat(path).st_size
    except OSError:
        return 0


def _remove(*paths):
    for p in paths:
        try:
            os.unlink(p)
        except OSError:
            pass


def _origin(url):
    u = urllib.parse.urlsplit(url)
    return u.scheme.lower(), (u.hostname or "").lower(), u.port or (443 if u.scheme.lower() == "https" else 80)


def _printer(total):
    last = [0.0]

    def show(done, size=None):
        t = size or total
        if not t:
            return
        now = time.monotonic()
        if now - last[0] >= 2 or done >= t:
            last[0] = now
            progress(done * 100.0 / t)

    return show


def _kill_stale_aria2(part):
    """An aria2c whose owner died may still write to this file (we hold its lock): stop it."""
    if not os.path.isdir("/proc"):
        return
    name, folder = os.fsencode(os.path.basename(part)), os.fsencode(os.path.dirname(part))
    killed = False
    for d in os.listdir("/proc"):
        if not d.isdigit() or int(d) == os.getpid():
            continue
        try:
            with open(f"/proc/{d}/cmdline", "rb") as f:
                argv = f.read().split(b"\0")
        except OSError:
            continue
        if argv and os.path.basename(argv[0]) == b"aria2c" and name in argv and folder in argv:
            try:
                os.kill(int(d), signal.SIGKILL)
                killed = True
            except OSError:
                pass
    if killed:
        time.sleep(1)


def _aria2(url, part, total, report, cancel):
    _kill_stale_aria2(str(part))
    cmd = ["aria2c", "-q", "--allow-overwrite=true", "--auto-file-renaming=false", "--continue=true",
           "-x", "16", "-s", "16", "-k", "8M", "--file-allocation=none", "--max-tries=5", "--retry-wait=3",
           "-d", str(part.parent), "-o", part.name, url]
    try:
        p = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except OSError:
        return False
    with _children_lock:
        _children.add(p)
    try:
        while True:
            try:
                p.wait(timeout=1)
                break
            except subprocess.TimeoutExpired:
                pass
            if cancel is not None and cancel():
                p.kill()
                p.wait()
                raise Cancelled()
            try:
                got = os.stat(part).st_blocks * 512  # sparse file: the blocks written so far
            except (OSError, AttributeError):
                continue
            report(min(total, got) if total else got, total)
    finally:
        with _children_lock:
            _children.discard(p)
    return p.returncode == 0 and part.is_file()


class _Redirect(Exception):
    def __init__(self, location):
        super().__init__(location)
        self.location = location


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _http(url, headers, part, ctl, total, report, cancel, follow):
    """GET into `part`, continuing what it already holds. With follow=False a redirect raises
    _Redirect: the caller decides whether the credentials may go along."""
    if os.path.exists(ctl):  # aria2's partial file has holes: start over
        _remove(part, ctl)
    have = _size(part)
    h = dict(UA)
    h.update(headers)
    if have:
        h["Range"] = f"bytes={have}-"
    opener = urllib.request.build_opener() if follow else urllib.request.build_opener(_NoRedirect)
    try:
        r = opener.open(urllib.request.Request(url, headers=h), timeout=120)
    except urllib.error.HTTPError as e:
        location = e.headers.get("Location") if e.headers else None
        e.close()
        if e.code in (301, 302, 303, 307, 308) and location and not follow:
            raise _Redirect(location) from None
        if e.code == 416 and have:  # the partial file is complete already
            return
        if e.code in (401, 403) and headers:
            raise RuntimeError(f"没有下载权限（HTTP {e.code}），检查令牌是否正确") from None
        raise RuntimeError(f"下载失败：HTTP {e.code} {e.reason}") from None
    with r:
        resume = bool(have) and r.status == 206
        done = have if resume else 0
        with open(part, "ab" if resume else "wb") as f:
            while True:
                if cancel is not None and cancel():
                    raise Cancelled()
                chunk = r.read(CHUNK)
                if not chunk:
                    break
                f.write(chunk)
                done += len(chunk)
                report(done, total)


def _fetch(url, headers, part, ctl, total, report, note, cancel, label):
    if headers:
        # credentials go to the original site only: follow its redirects ourselves while they
        # stay there; a signed storage link elsewhere gets none
        origin, cur = _origin(url), url
        for _ in range(10):
            if _origin(cur) != origin:
                break
            try:
                _http(cur, headers, part, ctl, total, report, cancel, follow=False)
                return
            except _Redirect as r:
                cur = urllib.parse.urljoin(cur, r.location)
        else:
            raise RuntimeError(f"{label}：重定向次数太多")
        url = cur
    if ensure_aria2():
        if _aria2(url, part, total, report, cancel):
            return
        note(f"aria2c 下载 {label} 失败，改用普通下载")
        _remove(part, ctl)
    _http(url, {}, part, ctl, total, report, cancel, follow=True)


def _sha256(path, cancel=None):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            if cancel is not None and cancel():
                raise Cancelled()
            chunk = f.read(8 << 20)
            if not chunk:
                return h.hexdigest()
            h.update(chunk)


def _save_model(lock, model):
    # Keep provenance next to the stable flock inode (never replace that inode), outside the
    # model browser and all syncs. No URLs, headers or signed redirect targets go to disk here.
    record = Path(lock.path).with_suffix(".model")
    record.parent.mkdir(parents=True, exist_ok=True)
    tmp = record.with_suffix(".tmp")
    tmp.write_text(json.dumps(model), encoding="utf-8")
    os.replace(tmp, record)


def _verified_stamp(st):
    return [st.st_dev, st.st_ino, st.st_mtime_ns, st.st_ctime_ns]


def _claim_model(lock, url, dst, size, sha256, cancel):
    """Under the destination lock: return None for a reusable model, or the constraints for
    a new/resumed download. A weaker declaration must not erase constraints already checked."""
    source = hashlib.sha256(url.encode()).hexdigest()
    digest = sha256.strip().lower() if sha256 else None
    if digest and not re.fullmatch("[0-9a-f]{64}", digest):
        raise RuntimeError(f"共享模型 {dst.name} 的 sha256 格式不对")
    part = dst.with_name(dst.name + ".part")
    existing = dst.exists()
    old = {}
    if existing or part.exists():
        try:
            old = json.loads(Path(lock.path).with_suffix(".model").read_text(encoding="utf-8"))
            if not isinstance(old, dict) or not old.get("source"):
                raise ValueError()
        except FileNotFoundError:
            pass  # adopt complete files from older agents, not unmarked partials
        except ValueError:
            raise RuntimeError(f"共享模型 {dst.name} 的下载记录损坏，无法核实来源") from None
        if not existing and old.get("source") != source:
            # The destination lock excludes a live writer. Start a new transfer rather
            # than appending another source's bytes or carrying over its constraints.
            part.unlink(missing_ok=True)
            part.with_name(part.name + ".aria2").unlink(missing_ok=True)
            old = {}
    conflict = f"共享模型 {dst.name} 与已有文件冲突，请检查下载地址、大小和 sha256，或改用其他文件名"
    if old:
        # Preserve the original source for callers without a digest.
        if source != old["source"] and not digest:
            raise RuntimeError(conflict)
        if ((size and old.get("size") and size != old["size"])
                or (digest and old.get("sha256") and digest != old["sha256"])):
            raise RuntimeError(conflict)
        size = size or old.get("size")
        digest = digest or old.get("sha256")
    model = {"source": old.get("source", source), "size": size, "sha256": digest}
    if existing:
        st = dst.stat()
        if not stat.S_ISREG(st.st_mode) or not st.st_size or (size and size != st.st_size):
            raise RuntimeError(conflict)
        model["size"] = st.st_size
        if digest:
            # The background loop checks every 30 s. Re-hash GiB only on adoption, a newly
            # supplied digest, or a changed file, not every time it walks the catalog.
            model["verified"] = _verified_stamp(st)
            if model != old and _sha256(dst, cancel) != digest:
                raise RuntimeError(conflict)
    if model != old:
        _save_model(lock, model)  # also bind .part before writing its first byte
    return None if existing else model


def download_complete(url, dst, size=None, sha256=None, cancel=None):
    """Preflight for the agent's download lists. Defer a conflict or busy lock to fetch_file,
    so startup errors and retryable background failures take their normal reporting paths."""
    dst = Path(dst)
    if COMFY_MODELS not in dst.parents:
        return complete(dst, size)
    size = int(size) if size else None
    if not complete(dst, size):
        return False
    lock = _Lock(os.path.realpath(dst))
    try:
        lock.acquire(wait=False)
        return complete(dst, size) and _claim_model(lock, url, dst, size, sha256, cancel) is None
    except (Busy, OSError, RuntimeError):
        return False
    finally:
        lock.release()


def fetch_file(url, dst, size=None, sha256=None, headers=None, name=None, on_progress=None, note=None,
               cancel=None, wait=True, size_hint=None):
    """download() for an expanded absolute path. `note(text)` gets side remarks, `cancel()`
    returning True stops it (Cancelled), wait=False raises Busy while another process downloads
    the same file, `size_hint` is a size for the progress only."""
    dst = Path(dst)
    label = name or dst.name
    size = int(size) if size else None
    shared = COMFY_MODELS in dst.parents
    if not shared and complete(dst, size):
        return False
    lock = _Lock(os.path.realpath(dst) if shared else str(dst))
    lock.acquire(wait=wait, cancel=cancel)
    try:
        if shared:
            model = _claim_model(lock, url, dst, size, sha256, cancel)
            if model is None:
                return False
            size, sha256 = model["size"], model["sha256"]
        elif complete(dst, size):  # another process got it meanwhile
            return False
        total = size or (int(size_hint) if size_hint else 0)
        report = on_progress or _printer(total)
        note = note or log
        dst.parent.mkdir(parents=True, exist_ok=True)
        part = dst.with_name(dst.name + ".part")
        ctl = dst.with_name(part.name + ".aria2")
        if not (size and _size(part) == size and not ctl.exists()):  # else: done by a run that was cut short
            _fetch(url, dict(headers or {}), part, ctl, total, report, note, cancel, label)
        got = _size(part)
        if size and got != size:
            _remove(part, ctl)
            raise RuntimeError(f"{label} 下载不完整（{got} / {size} 字节）")
        if not got:
            _remove(part, ctl)
            raise RuntimeError(f"{label} 下载到的是空文件")
        if sha256 and _sha256(part, cancel) != sha256.strip().lower():
            _remove(part, ctl)
            raise RuntimeError(f"{label} 校验失败：sha256 不对")
        os.replace(part, dst)
        _remove(ctl)
        if shared:
            model["size"] = got
            if sha256:
                model["verified"] = _verified_stamp(dst.stat())
            _save_model(lock, model)
        report(got, total or got)
        return True
    finally:
        lock.release()


def download(url, dst, size=None, sha256=None, headers=None, name=None, **kwargs):
    """Download `url` to `dst` (`${…}` and relative paths are expanded), resuming a partial
    download; aria2c is installed and used when possible. Credentials in `headers` never go to
    another host when a redirect is followed. With `size`, a file of that size counts as complete;
    without it, any non-empty file does. In ComfyUI's shared models directory, the source URL,
    size and optional sha256 must also agree. Progress is printed as ::progress:: lines. Returns
    True when something was downloaded; raises RuntimeError."""
    return fetch_file(url, expand(str(dst)), size=size, sha256=sha256, headers=headers, name=name, **kwargs)
