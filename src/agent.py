#!/usr/bin/env python3
"""Colab Grabber machine agent (docs/architecture.md).

Started detached on a held machine by the panel, with {url, token, session, version} as JSON in
the CG_AGENT environment variable. Each plugin keeps its own deployment, scripts, downloads and
syncs. A service may be private to a plugin or shared (one ComfyUI process per machine). The
panel routes HTTP and WebSocket requests by plugin, never by a port the browser supplies.

Services run in their own sessions and outlive the agent: a newer agent adopts them through
state.json. Only the panel (T_STOP, or a revoked token) makes the agent stop them all.
"""
import asyncio
import collections
import fnmatch
import http.client
import json
import os
import re
import shutil
import shlex
import signal
import socket
import stat
import subprocess
import sys
import tarfile
import threading
import time
import urllib.parse
from contextlib import contextmanager
from pathlib import Path

_HERE = os.path.dirname(os.path.abspath(__file__))
for _d in (_HERE, os.path.join(_HERE, "lib")):
    if os.path.isdir(_d) and _d not in sys.path:
        sys.path.insert(0, _d)
import cg  # noqa: E402  (/content/cg/lib/cg.py on the machine, next to this file in the repository)
import comfy_setup  # noqa: E402

ROOT = Path("/content/cg")
LIB_DIR = ROOT / "lib"
PLUGINS_DIR = ROOT / "plugins"
STATE_FILE = ROOT / "state.json"
AGENT_LOG = ROOT / "agent.log"
UA = "colab-grabber-agent"
# agents of this layout and of the old one: only one agent may run
AGENT_NEEDLES = (b"colab_grabber_agent.py", b"colab_grabber_comfy_agent.py")

PLUGIN_ID = re.compile(r"^[a-z0-9][a-z0-9-]{1,39}$")
SYNC_NAME = re.compile(r"^[a-z0-9][a-z0-9_-]{0,31}$")
NONCE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
ENV_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")

SYNC_EVERY = 5
KEEPER_EVERY = 30
MIRROR_WAIT = 600
RESTART_LIMIT, RESTART_WINDOW = 5, 600
LINE_MAX, LINE_RATE, LINE_BURST = 500, 20.0, 40.0
UPLOAD_CHUNK = 8 << 20
BODY_CHUNK = 256 << 10
STATIC_MAX = 512 << 20
DEFAULT_MAX_FILE = 200 << 20
TEMP_SUFFIXES = (".cgtmp", ".part", ".aria2", ".tmp")
SKIP_DIRS = {"__pycache__", ".ipynb_checkpoints"}
KIND_EXT = {
    "image": {"png", "jpg", "jpeg", "webp", "gif"},
    "audio": {"wav", "mp3", "flac", "ogg", "m4a", "opus"},
    "video": {"mp4", "webm", "mov"},
    "text": {"txt", "md", "json"},
}
LOG_FILES = ("setup", "service", "background")
COMFY_SYNCS = {"user", "input", "output"}
COMFY_OUTPUT = re.compile(r"^cg_([a-z0-9][a-z0-9-]{1,39})_")

# tunnel frames: 1 byte type + 4 byte stream id (big endian) + payload
T_HTTP_REQ, T_HTTP_BODY, T_HTTP_END = 0x01, 0x02, 0x03
T_WS_OPEN, T_WS_TEXT, T_WS_BIN, T_WS_CLOSE = 0x10, 0x11, 0x12, 0x13
T_CANCEL, T_STOP, T_CTRL = 0x20, 0x21, 0x30
R_HEAD, R_BODY, R_END, R_ERR = 0x81, 0x82, 0x83, 0x84
R_WS_OPENED, R_WS_TEXT, R_WS_BIN, R_WS_CLOSE = 0x90, 0x91, 0x92, 0x93
R_CTRL = 0xB0
NOT_RUNNING = "插件没有运行"

UNSET = object()  # a worker that has not been told yet what to run (adopted services keep running)
Cancelled = cg.Cancelled


class Revoked(Exception):
    """The panel no longer accepts this machine's token."""


class ApiError(Exception):
    def __init__(self, status, text):
        super().__init__(f"HTTP {status}：{text[:300]}")
        self.status = status


class Failed(Exception):
    """A deployment step failed; the message (Chinese) is shown on the panel."""


# ---------------------------------------------------------------- log

_log_lock = threading.RLock()  # re-entrant: the SIGTERM handler logs, maybe while the main thread does
_log_file = [None]  # agent.log, when stdout is not already that file


def log(msg):
    line = time.strftime("%H:%M:%S ") + str(msg)
    with _log_lock:
        try:
            print(line, flush=True)
        except (OSError, ValueError):
            pass
        f = _log_file[0]
        if f is not None:
            try:
                f.write(line + "\n")
                f.flush()
            except (OSError, ValueError):
                pass


def setup_log():
    try:
        ROOT.mkdir(parents=True, exist_ok=True)
        try:
            a, b = os.fstat(sys.stdout.fileno()), os.stat(AGENT_LOG)
            same = (a.st_dev, a.st_ino) == (b.st_dev, b.st_ino)
        except (OSError, ValueError, AttributeError):
            same = False
        if not same:
            _log_file[0] = open(AGENT_LOG, "a", encoding="utf-8")
    except OSError:
        pass


# ---------------------------------------------------------------- pure helpers

def clip(text, n):
    text = str(text)
    return text if len(text) <= n else text[:n - 1] + "…"


def clip_tail(text, n):
    text = str(text)
    return text if len(text) <= n else text[-n:]


def gb(n):
    return f"{n / 2**30:.1f} GB" if n >= 2**30 else f"{max(1, round(n / 2**20))} MB"


def parse_marker(line):
    """("step" | "progress" | "warn" | "error" | "line", value) for one output line of a script."""
    s = line.strip()
    if s.startswith("::"):
        for kind in ("step", "progress", "warn", "error"):
            tag = "::" + kind + "::"
            if s.startswith(tag):
                text = s[len(tag):].strip()
                if kind != "progress":
                    return kind, text
                try:
                    value = float(text.rstrip("%").strip())
                except ValueError:
                    return "line", line
                if value != value:  # NaN
                    return "line", line
                return "progress", max(0.0, min(100.0, value))
    return "line", line


_ANSI = re.compile(rb"\x1b\[[0-9;?]*[A-Za-z]")


class LineSplitter:
    """Bytes of a log -> its lines as a terminal shows them: a carriage return starts the line
    over (progress bars), colour codes go, and an endless line is cut."""

    MAX = 8192

    def __init__(self):
        self.buf = b""

    @staticmethod
    def _text(b):
        b = b.rstrip(b"\r")
        cr = b.rfind(b"\r")
        if cr >= 0:
            b = b[cr + 1:]
        return _ANSI.sub(b"", b).decode("utf-8", "replace")

    def feed(self, data):
        self.buf += data
        out = []
        while True:
            i = self.buf.find(b"\n")
            if i < 0:
                break
            out.append(self._text(self.buf[:i]))
            self.buf = self.buf[i + 1:]
        if len(self.buf) > self.MAX:
            cr = self.buf.rfind(b"\r")
            if cr >= 0:
                self.buf = self.buf[cr + 1:]  # only the last redraw is still on the screen
            if len(self.buf) > self.MAX:
                out.append(self._text(self.buf))
                self.buf = b""
        return [line for line in out if line.strip()]

    def flush(self):
        rest, self.buf = self._text(self.buf), b""
        return [rest] if rest.strip() else []


def decide(have, desired):
    """What a plugin's worker does next.
    have: (nonce, applied live sig) of the service it has, or None.
    desired: UNSET (no word from the panel yet), None (not wanted) or a DeployConfig."""
    if desired is UNSET:
        return "idle"
    if desired is None:
        return "stop" if have else "idle"
    if have is None:
        return "deploy"
    if have[0] != desired["nonce"]:
        return "redeploy"
    if desired["live"]["sig"] != have[1]:
        return "live"
    return "keep"


def _num(v, default, lo, hi):
    try:
        n = int(v)
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, n))


def norm_config(d):
    """A DeployConfig with defaults filled in. Only what routing needs is refused here (plugin id,
    nonce); other problems fail the deployment where the user sees them (check_config)."""
    if not isinstance(d, dict):
        raise ValueError("部署配置不是对象")
    plugin, nonce = d.get("plugin"), d.get("nonce")
    if not isinstance(plugin, str) or not PLUGIN_ID.match(plugin):
        raise ValueError(f"插件 id 无效：{plugin!r}")
    if not isinstance(nonce, str) or not NONCE.match(nonce):
        raise ValueError(f"{plugin} 的 nonce 无效：{nonce!r}")
    c = dict(d)
    c["name"] = str(d.get("name") or plugin)
    c["version"] = str(d.get("version") or "")
    c["package"] = str(d.get("package") or "")
    c["variant"] = str(d.get("variant") or "")
    env = d.get("env") if isinstance(d.get("env"), dict) else {}
    c["env"] = {str(k): "" if v is None else str(v) for k, v in env.items() if ENV_NAME.match(str(k))}
    c["settings"] = d.get("settings") if isinstance(d.get("settings"), dict) else {}
    for k in ("setup", "start", "health", "background"):
        v = d.get(k)
        c[k] = v.strip() if isinstance(v, str) and v.strip() else None
    if c["health"] and not c["health"].startswith("/"):
        c["health"] = "/" + c["health"]
    c["ready_timeout"] = _num(d.get("ready_timeout"), 600, 10, 86400)
    c["restart"] = d.get("restart") is not False
    c["stop_timeout"] = _num(d.get("stop_timeout"), 15, 1, 600)
    c["downloads"] = [x for x in d.get("downloads") or [] if isinstance(x, dict)]
    c["syncs"] = [x for x in d.get("syncs") or [] if isinstance(x, dict)]
    c["mirror"] = bool(d.get("mirror"))
    live = d.get("live") if isinstance(d.get("live"), dict) else {}
    c["live"] = {"sig": str(live.get("sig") or ""),
                 "models": [m for m in live.get("models") or [] if isinstance(m, dict)]}
    return c


def wanted_configs(instances):
    """The instances of a `want` -> ({plugin: DeployConfig}, [problems])."""
    out, problems = {}, []
    for raw in instances if isinstance(instances, list) else []:
        try:
            c = norm_config(raw)
        except ValueError as e:
            problems.append(str(e))
            continue
        if c["plugin"] in out:
            problems.append(f"插件 {c['plugin']} 出现了两次")
            continue
        out[c["plugin"]] = c
    return out, problems


def check_config(cfg, xenv, work):
    """Check plugin downloads and syncs with the machine's expansion variables."""
    for i, d in enumerate(cfg["downloads"]):
        where = f"downloads[{i}]"
        if not str(d.get("url") or "").startswith("https://"):
            raise Failed(f"部署配置 {where}.url 不是 https 链接")
        if (d.get("when") or "start") not in ("start", "background"):
            raise Failed(f"部署配置 {where}.when 只能是 start 或 background")
        try:
            cg.expand_with(str(d.get("path") or ""), xenv, work)
        except ValueError as e:
            raise Failed(f"部署配置 {where}.path：{e}") from None
    names = set()
    for i, s in enumerate(cfg["syncs"]):
        where = f"syncs[{i}]"
        name = str(s.get("name") or "")
        if not SYNC_NAME.match(name) or name in names:
            raise Failed(f"部署配置 {where}.name 无效或重复：{name}")
        names.add(name)
        if s.get("mode") not in ("shared", "uploads", "outputs"):
            raise Failed(f"部署配置 {where}.mode 只能是 shared、uploads 或 outputs")
        if (s.get("restore") or "start") not in ("setup", "start"):
            raise Failed(f"部署配置 {where}.restore 只能是 setup 或 start")
        try:
            cg.expand_with(str(s.get("path") or ""), xenv, work)
        except ValueError as e:
            raise Failed(f"部署配置 {where}.path：{e}") from None


def use_comfy_python(env):
    # No login shell or inherited package paths ahead of the machine's ComfyUI environment.
    env["VIRTUAL_ENV"] = str(comfy_setup.PYTHON.parent.parent)
    env["PATH"] = str(comfy_setup.PYTHON.parent) + os.pathsep + env.get("PATH", os.defpath)
    env["PYTHONPATH"] = str(LIB_DIR)
    env["PYTHONNOUSERSITE"] = "1"
    for key in ("PYTHONHOME", "PYTHONUSERBASE", "PIP_TARGET", "PIP_ROOT", "PIP_PREFIX", "PIP_USER", "PIP_PYTHON"):
        env.pop(key, None)
    env["PIP_CONFIG_FILE"] = os.devnull


def script_env(cfg, port, dirs, gpu, vram, session, base=None):
    """(environment of the plugin's scripts, variables for `${…}` in its paths)."""
    base = os.environ if base is None else base
    env = {k: v for k, v in base.items() if not k.startswith("CG_")}  # never CG_AGENT: it holds the token
    env["PYTHONUNBUFFERED"] = "1"  # markers must reach the log file while the script runs
    env["PYTHONIOENCODING"] = "utf-8"  # the log is read as UTF-8, whatever the locale
    env.update(cfg["env"])
    cgv = {
        "CG_PLUGIN": cfg["plugin"], "CG_VERSION": cfg["version"], "CG_VARIANT": cfg["variant"],
        "CG_NONCE": cfg["nonce"], "CG_PORT": str(port),
        "CG_PKG": dirs["pkg"].as_posix(), "CG_WORK": dirs["work"].as_posix(), "CG_RUN": dirs["run"].as_posix(),
        "CG_SETTINGS": (dirs["run"] / "settings.json").as_posix(),
        # the panel's label and memory when it sends them (it chose the variant by them)
        "CG_GPU": cfg["env"].get("CG_GPU") or gpu or "",
        "CG_VRAM_GB": cfg["env"].get("CG_VRAM_GB") or vram or "",
        "CG_SESSION": session or "",
    }
    env.update(cgv)
    pp = env.get("PYTHONPATH", "")
    env["PYTHONPATH"] = LIB_DIR.as_posix() + (os.pathsep + pp if pp else "")
    if cfg.get("runtime") == "comfyui":
        use_comfy_python(env)
    xenv = dict(cfg["env"])
    xenv.update(cgv)
    return env, xenv


def plugin_dirs(plugin, root=None):
    base = (root or PLUGINS_DIR) / plugin
    return {"base": base, "pkg": base / "pkg", "work": base / "work", "run": base / "run"}


def safe_rel(rel):
    if not isinstance(rel, str) or "\0" in rel:
        return None
    parts = rel.replace("\\", "/").split("/")
    if not parts or any(p in ("", ".", "..") for p in parts):
        return None
    return "/".join(parts)


def kind_of(rel):
    ext = rel.rsplit(".", 1)[-1].lower() if "." in rel.rsplit("/", 1)[-1] else ""
    for kind, exts in KIND_EXT.items():
        if ext in exts:
            return kind
    return "other"


def excluded(rel, patterns):
    """A pattern without "/" matches any part of the path (a file or folder name); one with "/"
    matches the relative path or one of its parent folders."""
    if not patterns:
        return False
    parts = rel.split("/")
    for pat in patterns:
        pat = str(pat).strip().strip("/")
        if not pat:
            continue
        if "/" not in pat:
            if any(fnmatch.fnmatchcase(p, pat) for p in parts):
                return True
        elif any(fnmatch.fnmatchcase("/".join(parts[:i]), pat) for i in range(1, len(parts) + 1)):
            return True
    return False


def plan_push(current, known, pending, mode):
    """Local changes to send. Returns (send: [rel], wait: {rel: sig}, delete: [rel]).
    A changed file is sent once a second scan sees it unchanged (it may still be written)."""
    send, wait = [], {}
    for rel, sig in current.items():
        if known.get(rel) == sig:
            continue
        if pending.get(rel) == sig:
            send.append(rel)
        else:
            wait[rel] = sig
    # outputs stay on the panel when they go here; a file deleted on the panel is not sent again
    delete = [] if mode == "outputs" else [rel for rel in known if rel not in current]
    return send, wait, delete


def plan_pull(remote, known, local_sig, restore=False, keep_edits=False):
    """Panel changes to take. Returns (fetch: [rel], agree: {rel: sig}, remove: [rel], forget: [rel]).
    Live: a file changed here and not sent yet is left alone (its upload goes first; the last one
    saved wins). Restore: recheck missing files even if the ledger matches; the panel's copy
    wins unless keep_edits protects unsent local changes in a shared workspace. Both: a file
    deleted on the panel is removed here if it is unchanged since it was last in step."""
    fetch, agree, remove, forget = [], {}, [], []
    for rel, sig in remote.items():
        if not restore and known.get(rel) == sig:
            continue
        local = local_sig(rel)
        if local == sig:
            if known.get(rel) != sig:
                agree[rel] = sig
            continue
        if (not restore or keep_edits) and local is not None and local != known.get(rel):
            continue
        fetch.append(rel)
    for rel, sig in known.items():
        if rel not in remote:
            if local_sig(rel) == sig:
                remove.append(rel)
            forget.append(rel)
    return fetch, agree, remove, forget


def plan_adoption(records, probe):
    """What a new agent does with each record of state.json. `probe(record)` says which of
    its processes are alive and whether its port answers: {setup, service, background, port}.
    Returns [{"action": "adopt" | "failed" | "drop", "rec": record, "kill": [pgid, ...]}]."""
    out, seen = [], set()
    for rec in records:
        plugin, nonce = rec.get("plugin"), rec.get("nonce")
        valid = (isinstance(plugin, str) and bool(PLUGIN_ID.match(plugin)) and isinstance(nonce, str)
                 and bool(NONCE.match(nonce)) and plugin not in seen)
        alive = probe(rec)
        groups = {k: (rec.get(k) or {}).get("pgid") if isinstance(rec.get(k), dict) else None
                  for k in ("setup", "service", "background")}
        if valid and rec.get("phase") == "failed":
            # kept so that the same nonce is not retried
            action, keep = "failed", ()
        elif (valid and alive.get("service") and alive.get("port") and not alive.get("setup")
              and isinstance(rec.get("config"), dict)):
            action, keep = "adopt", ("service", "background")
        else:
            # a setup that was running, or a service that is gone or does not answer: the panel's
            # `want` deploys it again, so nothing of it may stay behind
            action, keep = "drop", ()
        if action != "drop":
            seen.add(plugin)
        kill = [groups[k] for k in ("setup", "service", "background")
                if alive.get(k) and groups[k] and k not in keep]
        out.append({"action": action, "rec": rec, "kill": kill})
    return out


def tail_bytes(path, nbytes):
    try:
        with open(path, "rb") as f:
            f.seek(0, os.SEEK_END)
            size = f.tell()
            f.seek(max(0, size - nbytes))
            return f.read()
    except OSError:
        return b""


def tail_lines(path, n):
    sp = LineSplitter()
    lines = sp.feed(tail_bytes(path, max(4096, n * 400))) + sp.flush()
    return "\n".join(lines[-n:])


def tail_text(path, n=3000):
    return clip_tail(tail_lines(path, 400), n)


def code_text(code):
    return f"（退出码 {code}）" if code is not None else ""


def error_text(e):
    if isinstance(e, (Failed, RuntimeError, ValueError)) and str(e):
        return str(e)
    return f"{type(e).__name__}: {e}"


# ---------------------------------------------------------------- processes (Linux)

def proc_stat(pid):
    """(state, process group, start time in ticks) of a process, or None."""
    try:
        with open(f"/proc/{pid}/stat", "rb") as f:
            data = f.read()
    except OSError:
        return None
    rest = data[data.rfind(b")") + 2:].split()
    try:
        return rest[0].decode(), int(rest[2]), int(rest[19])
    except (IndexError, ValueError):
        return None


def proc_alive(pid, ticks=None):
    """The process runs; with `ticks`, it is still the same one (pids are reused)."""
    st = proc_stat(pid) if pid else None
    return bool(st) and st[0] != "Z" and (ticks is None or st[2] == ticks)


def start_ticks(pid):
    st = proc_stat(pid)
    return st[2] if st else None


def group_pids(pgid):
    out = []
    for d in os.listdir("/proc"):
        if d.isdigit():
            st = proc_stat(int(d))
            if st and st[1] == pgid and st[0] != "Z":
                out.append(int(d))
    return out


def wait_group(pgid, seconds, proc=None):
    end = time.monotonic() + seconds
    while True:
        if proc is not None:
            proc.poll()
        if not group_pids(pgid):
            return True
        if time.monotonic() >= end:
            return False
        time.sleep(0.2)


def kill_group(pgid, timeout=15, proc=None):
    """SIGTERM a process group, then SIGKILL what is left after `timeout` seconds."""
    if not pgid or pgid <= 1 or pgid == os.getpgrp():
        return
    for sig, wait in ((signal.SIGTERM, timeout), (signal.SIGKILL, 5)):
        try:
            os.killpg(pgid, sig)
        except OSError:  # gone already
            break
        if wait_group(pgid, wait, proc):
            break
    if proc is not None:
        try:
            proc.wait(timeout=1)
        except subprocess.TimeoutExpired:
            pass


def find_processes(needles):
    me, out = os.getpid(), []
    for d in os.listdir("/proc"):
        if not d.isdigit() or int(d) == me:
            continue
        try:
            with open(f"/proc/{d}/cmdline", "rb") as f:
                cmd = f.read().replace(b"\0", b" ")
        except OSError:
            continue
        if any(n in cmd for n in needles):
            out.append(int(d))
    return out


def popen_script(command, cwd, env, logf):
    # its own session: it outlives the agent and is stopped as a whole process group
    shell = "-c" if env.get("VIRTUAL_ENV") == str(comfy_setup.PYTHON.parent.parent) else "-lc"
    return subprocess.Popen(["bash", shell, command], cwd=str(cwd), env=env, stdin=subprocess.DEVNULL,
                            stdout=logf, stderr=subprocess.STDOUT, start_new_session=True)


def proc_entry(p):
    return {"proc": p, "pid": p.pid, "pgid": p.pid, "ticks": start_ticks(p.pid)}


def free_port(avoid=()):
    for _ in range(50):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        if port not in avoid:
            return port
    raise Failed("找不到空闲的端口")


def port_free(port):
    with socket.socket() as s:
        try:
            s.bind(("127.0.0.1", port))
            return True
        except OSError:
            return False


def port_open(port, timeout=2.0):
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=timeout):
            return True
    except OSError:
        return False


def health_ok(port, path, strict=False):
    """Ready: the health path answers with a status below 500, or (no path) the port accepts."""
    if not path:
        return port_open(port)
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        conn.request("GET", path, headers={"User-Agent": UA})
        status = conn.getresponse().status
        return status == 200 if strict else status < 500
    except (OSError, http.client.HTTPException):
        return False
    finally:
        conn.close()


def detect_gpu():
    """(label like "GPU L4", memory in GB as text) from nvidia-smi."""
    try:
        out = subprocess.run(["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
                             stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, timeout=20).stdout
    except (OSError, subprocess.SubprocessError):
        return "CPU", ""
    lines = [line for line in out.splitlines() if line.strip()]
    if not lines:
        return "CPU", ""
    fields = [x.strip() for x in lines[0].split(",")]
    name = re.sub(r"^(NVIDIA|Tesla)\s+", "", fields[0]).strip() or fields[0]
    try:
        vram = f"{float(fields[1]) / 1024:.1f}"
    except (IndexError, ValueError):
        vram = ""
    return "GPU " + name, vram


# ---------------------------------------------------------------- package

def extract_package(tgz, dst):
    """Unpack a plugin package (.tgz) into `dst`: plain files and folders only, nothing outside.
    A package with a single top-level folder is that folder's content."""
    dst = Path(dst)
    dst.mkdir(parents=True)
    with tarfile.open(tgz, "r:*") as tf:
        members = []
        for m in tf.getmembers():
            name = m.name
            while name.startswith("./"):
                name = name[2:]
            name = name.rstrip("/")
            if not name or name == ".":
                continue
            rel = safe_rel(name)
            if rel is None or m.name.startswith("/"):
                raise Failed(f"插件包里有不安全的路径：{m.name}")
            if not (m.isfile() or m.isdir()):
                continue  # no links or devices
            m.name = rel
            members.append(m)
        kwargs = {"filter": "data"} if hasattr(tarfile, "data_filter") else {}
        tf.extractall(dst, members=members, **kwargs)
    entries = list(dst.iterdir())
    if len(entries) == 1 and entries[0].is_dir():
        inner = dst.with_name(dst.name + ".inner")
        shutil.rmtree(inner, ignore_errors=True)
        entries[0].rename(inner)
        dst.rmdir()
        inner.rename(dst)
    for p in dst.rglob("*"):
        try:
            if p.is_file():
                with open(p, "rb") as f:
                    shebang = f.read(2) == b"#!"
                if shebang or p.suffix == ".sh":  # scripts may be run as commands
                    p.chmod(p.stat().st_mode | 0o111)
        except OSError:
            pass


# ---------------------------------------------------------------- panel API

class Panel:
    """The panel's agent endpoints. Each thread keeps its own connection open: status lines go
    out several per second and a new TLS connection each time would be slow."""

    def __init__(self, base, token):
        u = urllib.parse.urlsplit(str(base).strip().rstrip("/"))
        if u.scheme not in ("http", "https") or not u.hostname:
            raise ValueError("面板地址无效")
        self.base = f"{u.scheme}://{u.netloc}{u.path}"
        self.https = u.scheme == "https"
        self.host, self.port, self.prefix = u.hostname, u.port, u.path.rstrip("/")
        self.token = token
        self.tls = threading.local()

    def ws_url(self):
        return ("wss://" if self.https else "ws://") + self.base.split("://", 1)[1] + "/api/agent/ws"

    def _conn(self, timeout):
        c = getattr(self.tls, "conn", None)
        if c is None:
            cls = http.client.HTTPSConnection if self.https else http.client.HTTPConnection
            c = cls(self.host, self.port, timeout=timeout)
            self.tls.conn, self.tls.used = c, False
        c.timeout = timeout
        if c.sock is not None:
            try:
                c.sock.settimeout(timeout)
            except OSError:  # no longer usable: a new connection
                self._drop()
                return self._conn(timeout)
        return c

    def _drop(self):
        c = getattr(self.tls, "conn", None)
        self.tls.conn = None
        if c is not None:
            try:
                c.close()
            except OSError:
                pass

    def call(self, method, path, query=None, body=None, ctype=None, timeout=60, sink=None):
        """JSON (or None) of an agent endpoint; with `sink`, the body is written to that file and
        the response headers (lower-case names) are returned. Raises Revoked on 401/403/410."""
        url = self.prefix + path + ("?" + urllib.parse.urlencode(query) if query else "")
        headers = {"Authorization": "Bearer " + self.token, "User-Agent": UA}
        if body is not None:
            headers["Content-Type"] = ctype or "application/octet-stream"
        for attempt in (0, 1):
            c = self._conn(timeout)
            reused = self.tls.used
            try:
                c.request(method, url, body=body, headers=headers)
                r = c.getresponse()
            except (http.client.RemoteDisconnected, http.client.CannotSendRequest, http.client.BadStatusLine,
                    BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                self._drop()
                if reused and attempt == 0:  # the server closed the idle connection: once more
                    continue
                raise
            except Exception:
                self._drop()
                raise
            self.tls.used = True
            try:
                if r.status in (401, 403, 410):
                    r.read()
                    raise Revoked()
                if r.status >= 400:
                    raise ApiError(r.status, r.read().decode("utf-8", "replace"))
                if sink is not None:
                    while True:
                        chunk = r.read(1 << 20)
                        if not chunk:
                            break
                        sink.write(chunk)
                    return {k.lower(): v for k, v in r.getheaders()}
                data = r.read()
            except (Revoked, ApiError):
                raise
            except Exception:
                self._drop()
                raise
            return json.loads(data) if data.strip() else None
        return None


class StatusSender(threading.Thread):
    """Sends status messages to the panel in order, from one thread. Lines are dropped while the
    panel cannot be reached; phase changes are retried."""

    def __init__(self, agent):
        super().__init__(daemon=True, name="status")
        self.agent = agent
        self.cv = threading.Condition()
        self.q = collections.deque()
        self.busy = False
        self.failure_logged = 0.0

    def drain(self, seconds):
        """Wait a little for what is queued to go out (the agent is about to exit)."""
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            with self.cv:
                if not self.q and not self.busy:
                    return
            time.sleep(0.1)

    def put(self, msg, important=False):
        with self.cv:
            if not important and len(self.q) >= 2000:
                return
            only_progress = set(msg) <= {"plugin", "nonce", "progress"}
            if only_progress and self.q:
                last = self.q[-1][0]
                if set(last) <= {"plugin", "nonce", "progress"} and (last["plugin"], last["nonce"]) == (
                        msg["plugin"], msg["nonce"]):
                    self.q[-1] = (msg, important)  # only the latest progress matters
                    return
            self.q.append((msg, important))
            self.cv.notify()

    def run(self):
        while True:
            with self.cv:
                self.busy = False
                while not self.q:
                    self.cv.wait()
                msg, important = self.q.popleft()
                self.busy = True
            body = json.dumps(msg, ensure_ascii=False).encode()
            for attempt in range(6 if important else 1):
                if self.agent.revoked:
                    break
                try:
                    self.agent.panel.call("POST", "/api/agent/status", body=body, ctype="application/json", timeout=20)
                    break
                except Revoked:
                    self.agent.revoke("status")
                    break
                except Exception as e:
                    if important or time.monotonic() - self.failure_logged > 60:  # not once per line
                        self.failure_logged = time.monotonic()
                        log(f"status report failed: {e!r}")
                    if important:
                        time.sleep(min(30, 2 ** attempt))


class Reporter:
    """Status of one deployment (plugin + nonce) for the panel; lines are cut and rate-limited."""

    def __init__(self, sender, plugin, nonce):
        self.sender, self.plugin, self.nonce = sender, plugin, nonce
        self.lock = threading.Lock()
        self.tokens, self.t = LINE_BURST, time.monotonic()
        self.dropped = 0
        self.last_progress = 0.0
        self.last_step = ""

    def _send(self, important=False, **fields):
        msg = {"plugin": self.plugin, "nonce": self.nonce}
        msg.update({k: v for k, v in fields.items() if v is not None})
        self.sender.put(msg, important)

    def _flush_dropped(self):
        with self.lock:
            dropped, self.dropped = self.dropped, 0
        if dropped:
            self._send(line=f"（输出太多，省略了 {dropped} 行）")

    def step(self, text):
        text = clip(" ".join(str(text).split()), 200)
        self.last_step = text
        log(f"[{self.plugin}] == {text}")
        self._flush_dropped()
        self._send(step=text)

    def progress(self, pct, force=False):
        now = time.monotonic()
        if not force and now - self.last_progress < 2:
            return
        self.last_progress = now
        self._send(progress=round(max(0.0, min(100.0, float(pct))), 1))

    def line(self, text):
        text = clip(str(text).rstrip(), LINE_MAX)
        with self.lock:
            now = time.monotonic()
            self.tokens = min(LINE_BURST, self.tokens + (now - self.t) * LINE_RATE)
            self.t = now
            if self.tokens < 1:
                self.dropped += 1
                return
            self.tokens -= 1
            dropped, self.dropped = self.dropped, 0
        if dropped:
            self._send(line=f"（输出太多，省略了 {dropped} 行）")
        self._send(line=text)

    def warn(self, text):
        self.line("⚠️ " + str(text))

    def phase(self, phase, error=None, step=None, line=None):
        if step:
            self.last_step = step
        log(f"[{self.plugin}] phase {phase}" + (f": {clip(error, 300)}" if error else ""))
        self._flush_dropped()
        self._send(True, step=step, line=clip(line, LINE_MAX) if line else None, phase=phase,
                   error=clip_tail(error, 2000) if error else None)


class LogFollower(threading.Thread):
    """Follows a script's log file from an offset and hands every complete line to `on_line`."""

    def __init__(self, path, offset, on_line):
        super().__init__(daemon=True, name=f"follow-{Path(path).name}")
        self.path, self.offset, self.on_line = Path(path), offset, on_line
        self.split = LineSplitter()
        self.done = threading.Event()
        self.lock = threading.Lock()

    def read_now(self):
        """Hand over what the file holds now; False when there was nothing new. Two threads may
        call it (the follower, and one that needs the last lines now): the lock keeps the order."""
        with self.lock:
            try:
                with open(self.path, "rb") as f:
                    f.seek(0, os.SEEK_END)
                    if f.tell() < self.offset:  # truncated: a new run writes it
                        self.offset = 0
                    f.seek(self.offset)
                    data = f.read(1 << 20)
            except OSError:
                return False
            if not data:
                return False
            self.offset += len(data)
            for line in self.split.feed(data):
                self._emit(line)
        return True

    def _emit(self, line):
        try:
            self.on_line(line)
        except Exception as e:
            log(f"log line handler: {e!r}")

    def run(self):
        while not self.done.is_set():
            if not self.read_now():
                self.done.wait(0.3)
        while self.read_now():
            pass
        with self.lock:
            for line in self.split.flush():
                self._emit(line)

    def finish(self, timeout=5):
        self.done.set()
        if self.is_alive():
            self.join(timeout)


# ---------------------------------------------------------------- syncs

class SyncDir:
    """One synced folder of a plugin on this machine. Its memory of what is in step with
    the panel is kept in $CG_RUN/sync-<name>.json, so that an agent restart or a new deployment on
    the same machine sends nothing twice."""

    def __init__(self, panel, plugin, spec, root, run_dir, stop):
        self.panel, self.plugin = panel, plugin
        self.name = spec["name"]
        self.mode = spec["mode"]
        self.restore_when = spec.get("restore") or "start"
        self.max_file = _num(spec.get("max_file"), DEFAULT_MAX_FILE, 0, 1 << 40) or DEFAULT_MAX_FILE
        self.kinds = {str(k) for k in spec.get("kinds") or []} if self.mode == "uploads" else set()
        self.exclude = [str(x) for x in spec.get("exclude") or [] if str(x).strip()]
        self.root = Path(root)
        self.mem_path = Path(run_dir) / f"sync-{self.name}.json"
        self.stop = stop
        self.known = None
        self.pending = {}
        self.saved = None

    def query(self, rel=None, **extra):
        q = {"plugin": self.plugin, "sync": self.name}
        if rel is not None:
            q["path"] = rel
        q.update(extra)
        return q

    def included(self, rel, size):
        if size > self.max_file or rel.endswith(TEMP_SUFFIXES):
            return False
        if any(p in SKIP_DIRS for p in rel.split("/")[:-1]):
            return False
        if excluded(rel, self.exclude):
            return False
        return not self.kinds or kind_of(rel) in self.kinds

    def load(self):
        if self.known is not None:
            return
        known = {}
        try:
            mem = json.loads(self.mem_path.read_text(encoding="utf-8"))
            if mem.get("path") == str(self.root):  # memory of another folder is no use
                for rel, sig in (mem.get("known") or {}).items():
                    if safe_rel(rel) == rel and isinstance(sig, list) and len(sig) == 2:
                        known[rel] = [int(sig[0]), int(sig[1])]
        except (OSError, ValueError, TypeError, AttributeError):
            pass
        self.known = known
        self.saved = json.dumps(known, sort_keys=True)

    def save(self):
        text = json.dumps(self.known, sort_keys=True)
        if text == self.saved:
            return
        try:
            self.mem_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.mem_path.with_name(self.mem_path.name + ".tmp")
            tmp.write_text(json.dumps({"path": str(self.root), "known": self.known}), encoding="utf-8")
            os.replace(tmp, self.mem_path)
            self.saved = text
        except OSError as e:
            log(f"[{self.plugin}] sync {self.name}: memory not saved: {e}")

    def scan(self):
        """{rel: [size, mtime]} of the files kept in step; None when the folder is missing (that
        must not read as "everything was deleted")."""
        if not self.root.is_dir():
            return None
        out, seen = {}, set()
        for dirpath, dirnames, filenames in os.walk(self.root, followlinks=True):
            real = os.path.realpath(dirpath)
            if real in seen:  # a link loop
                dirnames[:] = []
                continue
            seen.add(real)
            reldir = os.path.relpath(dirpath, self.root).replace(os.sep, "/")
            prefix = "" if reldir == "." else reldir + "/"
            dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not excluded(prefix + d, self.exclude)]
            for fn in filenames:
                rel = prefix + fn
                try:
                    st = os.stat(os.path.join(dirpath, fn))
                except OSError:
                    continue
                if stat.S_ISREG(st.st_mode) and self.included(rel, st.st_size):
                    out[rel] = [st.st_size, int(st.st_mtime)]
        return out

    def local_sig(self, rel):
        try:
            st = os.stat(self.root / rel)
        except OSError:
            return None
        return [st.st_size, int(st.st_mtime)] if stat.S_ISREG(st.st_mode) else None

    def remote(self):
        data = self.panel.call("GET", "/api/agent/files", self.query(), timeout=60)
        files = data.get("files") if isinstance(data, dict) else data
        out = {}
        for f in files if isinstance(files, list) else []:
            if not isinstance(f, dict):
                continue
            rel = safe_rel(str(f.get("path") or ""))
            try:
                size, mtime = int(f.get("size") or 0), int(f.get("mtime") or 0)
            except (TypeError, ValueError):
                continue
            if rel and self.included(rel, size):
                out[rel] = [size, mtime]
        return out

    def fetch(self, rel, sig):
        target = self.root / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_name(target.name + ".cgtmp")
        try:
            with open(tmp, "wb") as f:
                self.panel.call("GET", "/api/agent/file", self.query(rel), timeout=600, sink=f)
            os.utime(tmp, (sig[1], sig[1]))  # same signature on both sides: no echo upload
            os.replace(tmp, target)
        except BaseException:
            try:
                tmp.unlink()
            except OSError:
                pass
            raise

    def upload(self, rel, sig, cancel):
        size, mtime = sig
        with open(self.root / rel, "rb") as f:
            offset = 0
            while True:
                if cancel():
                    raise Cancelled()
                chunk = f.read(UPLOAD_CHUNK)
                self.panel.call("PUT", "/api/agent/file", self.query(rel, offset=offset, total=size, mtime=mtime),
                                body=chunk, timeout=300)
                offset += len(chunk)
                if offset >= size or not chunk:
                    return

    def push(self, current, cancel):
        send, wait, delete = plan_push(current, self.known, self.pending, self.mode)
        self.pending = wait
        for rel in send:
            if cancel():
                return
            sig = current[rel]
            try:
                self.upload(rel, sig, cancel)
                self.known[rel] = sig
            except (Revoked, Cancelled):
                raise
            except Exception as e:
                self.pending[rel] = sig  # sent again at the next pass
                log(f"[{self.plugin}] upload {self.name}/{rel} failed: {e!r}")
        for rel in delete:
            if cancel():
                return
            try:
                self.panel.call("DELETE", "/api/agent/file", self.query(rel), timeout=60)
                self.known.pop(rel, None)
            except Revoked:
                raise
            except Exception as e:
                log(f"[{self.plugin}] delete {self.name}/{rel} failed: {e!r}")

    def pull(self, cancel, restore=False, keep_edits=False):
        remote = self.remote()
        fetch, agree, remove, forget = plan_pull(remote, self.known, self.local_sig, restore, keep_edits)
        self.known.update(agree)
        fetched = removed = 0
        for rel in fetch:
            if cancel():
                raise Cancelled()
            try:
                self.fetch(rel, remote[rel])
            except Revoked:
                raise
            except ApiError as e:
                if e.status == 404:  # deleted on the panel meanwhile
                    continue
                if restore:
                    raise Failed(f"从面板取回 {self.name}/{rel} 失败：{e}") from None
                log(f"[{self.plugin}] fetch {self.name}/{rel} failed: {e!r}")
                continue
            except Exception as e:
                if restore:
                    raise Failed(f"从面板取回 {self.name}/{rel} 失败：{error_text(e)}") from None
                log(f"[{self.plugin}] fetch {self.name}/{rel} failed: {e!r}")
                continue
            self.known[rel] = remote[rel]
            self.pending.pop(rel, None)
            fetched += 1
        for rel in remove:
            try:
                (self.root / rel).unlink()
                removed += 1
            except OSError:
                pass
        for rel in forget:
            self.known.pop(rel, None)
        if (fetched or removed) and not restore:
            log(f"[{self.plugin}] pulled {self.name}: {fetched} fetched, {removed} removed")
        return len(remote), fetched, removed

    def restore(self, cancel):
        """The folder gets every panel file it lacks or has in another version."""
        self.load()
        self.root.mkdir(parents=True, exist_ok=True)
        result = self.pull(cancel, restore=True)
        self.save()
        return result

    def pass_once(self, cancel):
        self.load()
        current = self.scan()
        if current is None:
            return
        try:
            self.push(current, cancel)
            if self.mode != "outputs" and not cancel():
                self.pull(cancel)
        finally:
            self.save()  # what was sent stays remembered, even when stopped halfway


# ---------------------------------------------------------------- services

class Service:
    """One deployment of a plugin on this machine (an instance)."""

    def __init__(self, cfg, dirs):
        self.cfg = cfg
        self.plugin, self.nonce = cfg["plugin"], cfg["nonce"]
        self.shared = cfg.get("runtime") == "comfyui"
        comfy_dir = cfg["env"].get("COMFY_DIR", "")
        self.legacy_comfy = not self.shared and bool(cfg.get("start")) and (
            self.plugin == "moss-image" or (bool(comfy_dir) and os.path.realpath(comfy_dir) == os.path.realpath(comfy_setup.COMFY_DIR)))
        self.dirs = dirs
        self.phase = "deploying"
        self.error = None
        self.port = None
        self.env, self.xenv = None, None
        self.proc = self.pid = self.pgid = self.ticks = None
        self.setup = None  # {"proc", "pid", "pgid", "ticks"} while setup runs
        self.bg = None  # the same for `background`
        self.live_sig = cfg["live"]["sig"]  # the live part applied
        self.started_at = time.time()
        self.ready_at = None
        self.ready_once = False
        self.restarts = []
        self.static_version = None
        self.stop_event = threading.Event()
        self.lock = threading.Lock()  # starting a process vs. stopping the service
        self.keeper_wake = threading.Event()
        self.threads = []
        self.followers = {}
        self.errors = collections.deque(maxlen=60)
        self.syncs = []
        self.retry = {}  # download path -> (failures, time of the next attempt)
        self.rep = None

    def configure_syncs(self, panel):
        self.syncs = [SyncDir(panel, self.plugin, spec, cg.expand_with(str(spec["path"]), self.xenv, self.dirs["work"]),
                              self.dirs["run"], self.stop_event) for spec in self.cfg["syncs"]
                      if not self.shared or spec["name"] not in COMFY_SYNCS]

    def record(self):
        def proc(x):
            return {"pid": x["pid"], "pgid": x["pgid"], "ticks": x["ticks"]} if x else None

        rec = {
            "plugin": self.plugin, "nonce": self.nonce, "phase": self.phase, "error": self.error,
            "port": self.port, "started_at": self.started_at, "ready_at": self.ready_at,
            "live_sig": self.live_sig, "restarts": self.restarts, "static_version": self.static_version,
            "service": {"pid": self.pid, "pgid": self.pgid, "ticks": self.ticks} if self.pid else None,
            "setup": proc(self.setup), "background": proc(self.bg),
        }
        if self.phase != "failed":
            rec["config"] = self.cfg  # what an adopting agent needs to run its loops
        return rec


class Worker(threading.Thread):
    """Deploys, keeps and stops one plugin on this machine (one worker per plugin)."""

    def __init__(self, agent, plugin):
        super().__init__(daemon=True, name=f"worker-{plugin}")
        self.agent, self.plugin = agent, plugin
        self.lock = threading.Lock()
        self.wake = threading.Event()
        self.desired = UNSET
        self.svc = None

    # ---- what the panel wants

    def want(self, cfg):
        with self.lock:
            self.desired = cfg
        self.wake.set()

    def cancelled(self, nonce):
        if self.agent.exiting:
            return True
        d = self.desired
        return d is None or (d is not UNSET and d["nonce"] != nonce)

    def check(self, nonce):
        if self.cancelled(nonce):
            raise Cancelled()

    def live(self, svc):
        """The live part to use now: a newer `want` for the same deployment may have brought one."""
        d = self.desired
        if d is not UNSET and d is not None and d["nonce"] == svc.nonce:
            return d["live"]
        return svc.cfg["live"]

    def run(self):
        try:
            if self.svc is not None and self.svc.phase != "failed":
                try:
                    self.resume(self.svc)
                except Revoked:
                    self.agent.revoke(f"worker {self.plugin}")
            while True:
                if self.agent.exiting:
                    self.stop_service(report=not self.agent.revoked)
                    return
                self.wake.wait(5)
                self.wake.clear()
                if self.agent.exiting:
                    continue
                try:
                    self.step()
                except Revoked:
                    self.agent.revoke(f"worker {self.plugin}")
                except Exception as e:
                    log(f"[{self.plugin}] worker error: {e!r}")
                    time.sleep(2)
        except Exception as e:
            log(f"[{self.plugin}] worker stopped: {e!r}")

    def step(self):
        with self.lock:
            d = self.desired
        svc = self.svc
        action = decide((svc.nonce, svc.live_sig) if svc else None, d)
        if action in ("idle", "keep"):
            return
        if action == "stop":
            self.stop_service(report=True)
        elif action == "live":
            self.apply_live(d)
        else:
            if action == "redeploy":
                self.stop_service(report=True)
            self.deploy(d)
            self.wake.set()  # the want may have changed while deploying

    # ---- deploy

    def deploy(self, cfg):
        dirs = plugin_dirs(self.plugin)
        svc = Service(cfg, dirs)
        svc.rep = Reporter(self.agent.sender, self.plugin, svc.nonce)
        self.svc = svc
        rep, nonce = svc.rep, svc.nonce
        check = lambda: self.check(nonce)  # noqa: E731
        cancel = lambda: self.cancelled(nonce)  # noqa: E731
        log(f"[{self.plugin}] deploy {nonce} (version {cfg['version'] or '?'}, variant {cfg['variant'] or '-'})")
        rep.phase("deploying", step="下载插件文件")
        try:
            for k in ("work", "run"):
                dirs[k].mkdir(parents=True, exist_ok=True)
            svc.port = self.agent.comfy.reserve(svc) if svc.shared else self.agent.alloc_port(self)
            svc.env, svc.xenv = script_env(cfg, svc.port, dirs, self.agent.gpu, self.agent.vram, self.agent.session)
            check_config(cfg, svc.xenv, dirs["work"])
            try:
                (dirs["run"] / "mirror.json").unlink()  # a new one comes from this deployment
            except OSError:
                pass
            self.write_settings(svc)
            self.agent.save_state()
            self.fetch_package(svc, check)
            check()
            if svc.legacy_comfy:
                self.agent.comfy.reserve_legacy(svc)
                if cfg["start"] == "bash start.sh" and not (dirs["pkg"] / "start.sh").is_file():
                    raise Failed("旧的 ComfyUI 启动脚本已更新，请重新部署插件以使用共享环境")
            svc.configure_syncs(self.agent.panel)
            self.restore(svc, "setup", cancel)
            if svc.shared:
                self.agent.comfy.prepare(self, svc, check, cancel)
            elif cfg["setup"]:
                self.run_setup(svc, check)
            self.restore(svc, "start", cancel)
            self.download_start(svc, check, cancel)
            self.download_models(svc, cancel, deploying=True)
            check()
            if svc.shared:
                self.agent.comfy.attach(svc, check)
                check()
            elif cfg["start"]:
                rep.step("启动服务")
                self.launch_service(svc)
                rep.line(f"服务已启动（端口 {svc.port}），等待它就绪")
                self.wait_ready(svc, check, cfg["ready_timeout"])
            self.became_ready(svc)
        except Cancelled:
            log(f"[{self.plugin}] deployment {nonce} called off")
            self.halt(svc)
            if self.svc is svc:
                self.svc = None
            self.agent.save_state()
        except Revoked:
            raise
        except Exception as e:
            self.fail(svc, error_text(e))

    def write_settings(self, svc):
        """settings.json: the settings values and, under "_models", the extra models resolved."""
        data = dict(svc.cfg["settings"])
        models = []
        for m in svc.cfg["live"]["models"]:
            try:
                path = cg.expand_with(str(m.get("path") or ""), svc.xenv, svc.dirs["work"])
            except ValueError:
                continue
            models.append({"id": str(m.get("id") or ""), "name": str(m.get("name") or ""),
                           "url": str(m.get("url") or ""), "path": path, "size": _num(m.get("size"), 0, 0, 1 << 50)})
        data["_models"] = models
        target = svc.dirs["run"] / "settings.json"
        tmp = target.with_name("settings.json.tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(tmp, target)

    def fetch_package(self, svc, check):
        cfg, dirs = svc.cfg, svc.dirs
        sig_file = dirs["base"] / "package.sig"
        try:
            have = sig_file.read_text(encoding="utf-8").strip()
        except OSError:
            have = ""
        if cfg["package"] and have == cfg["package"] and dirs["pkg"].is_dir():
            svc.rep.line("插件文件没有变，沿用机器上已有的")
            return
        tgz = dirs["base"] / "package.tgz"
        try:
            with open(tgz, "wb") as f:
                headers = self.agent.panel.call("GET", "/api/agent/package",
                                                {"plugin": cfg["plugin"], "sig": cfg["package"]}, timeout=300, sink=f)
        except (Revoked, Cancelled):
            raise
        except Exception as e:
            raise Failed(f"下载插件文件失败：{error_text(e)}") from None
        check()
        got = (headers or {}).get("x-package-sig") or cfg["package"]
        new, old = dirs["base"] / "pkg.new", dirs["base"] / "pkg.old"
        shutil.rmtree(new, ignore_errors=True)
        shutil.rmtree(old, ignore_errors=True)
        try:
            extract_package(tgz, new)
        except Failed:
            raise
        except Exception as e:
            raise Failed(f"解开插件文件失败：{error_text(e)}") from None
        finally:
            try:
                tgz.unlink()
            except OSError:
                pass
        if dirs["pkg"].exists():
            dirs["pkg"].rename(old)
        new.rename(dirs["pkg"])
        shutil.rmtree(old, ignore_errors=True)
        sig_file.write_text(got, encoding="utf-8")
        if cfg["package"] and got != cfg["package"]:
            svc.rep.line("插件文件在部署之后又改过，用的是面板上现在的文件")

    def restore(self, svc, when, cancel):
        todo = [s for s in svc.syncs if s.restore_when == when and s.mode != "outputs"]
        if not todo:
            return
        svc.rep.step("恢复面板上保存的文件")
        for s in todo:
            n, fetched, removed = s.restore(cancel)
            if n or removed:
                svc.rep.line(f"{s.name}：面板上有 {n} 个文件，新取回 {fetched} 个" + (f"，删掉 {removed} 个" if removed else ""))

    def on_output(self, svc, kind, line):
        what, value = parse_marker(line)
        if kind == "service" and svc.ready_once and what == "line":
            return  # a running service's own output stays in service.log
        if what == "step":
            svc.rep.step(value)
        elif what == "progress":
            svc.rep.progress(value)
        elif what == "warn":
            svc.rep.warn(value)
        elif what == "error":
            if kind == "setup" or (kind == "service" and not svc.ready_once):
                svc.errors.append(value)  # the failure's message, should the script fail
            else:
                svc.rep.line("❌ " + value)  # nothing fails here: the log is the only place for it
        else:
            svc.rep.line(value)

    def follow(self, svc, kind, path, offset):
        old = svc.followers.pop(kind, None)
        if old is not None:
            old.finish(2)
        f = LogFollower(path, offset, lambda line: self.on_output(svc, kind, line))
        svc.followers[kind] = f
        f.start()
        return f

    def run_setup(self, svc, check, base=False):
        svc.rep.step("准备共享 ComfyUI 环境" if base else "运行安装脚本")
        path = svc.dirs["run"] / "setup.log"
        svc.errors.clear()
        with svc.lock:
            check()
            with open(path, "wb") as logf:
                if base:
                    p = subprocess.Popen([sys.executable, "-I", "-u", str(comfy_setup.__file__)], cwd=str(ROOT),
                                         stdin=subprocess.DEVNULL, stdout=logf, stderr=subprocess.STDOUT,
                                         start_new_session=True, env=comfy_environment(venv=False))
                else:
                    p = popen_script(svc.cfg["setup"], svc.dirs["pkg"], svc.env, logf)
            svc.setup = proc_entry(p)
        self.agent.save_state()  # a new agent kills a setup it finds running
        follower = self.follow(svc, "setup", path, 0)
        try:
            while p.poll() is None:
                if self.cancelled(svc.nonce):
                    kill_group(svc.setup["pgid"], 5, p)
                    raise Cancelled()
                time.sleep(0.5)
            kill_group(svc.setup["pgid"], 5, p)  # what it left running in the background
        finally:
            follower.finish()
            svc.setup = None
            self.agent.save_state()
        if p.returncode != 0:
            raise Failed("\n".join(svc.errors) if svc.errors else
                         f"安装脚本出错{code_text(p.returncode)}：\n{tail_text(path, 1500)}")

    def dl_item(self, svc, d):
        path = Path(cg.expand_with(str(d.get("path") or ""), svc.xenv, svc.dirs["work"]))
        size = _num(d.get("size"), 0, 0, 1 << 50) or None
        headers = d.get("headers") if isinstance(d.get("headers"), dict) else {}
        return {"url": str(d["url"]), "path": path, "size": size,
                "sha256": str(d.get("sha256") or "").strip() or None,
                "headers": {str(k): str(v) for k, v in headers.items()},
                "label": str(d.get("name") or "").strip() or path.name}

    def download_start(self, svc, check, cancel):
        items = [self.dl_item(svc, d) for d in svc.cfg["downloads"] if (d.get("when") or "start") == "start"]
        if not items:
            return
        todo = [it for it in items if not cg.download_complete(it["url"], it["path"], size=it["size"],
                                                                sha256=it["sha256"], cancel=cancel)]
        if not todo:
            svc.rep.line("要下载的文件都已在机器上，跳过下载")
            return
        total = sum(it["size"] or 0 for it in todo)
        svc.rep.step(f"下载文件（共 {gb(total)}）" if total else "下载文件")
        done = 0
        for it in todo:
            check()

            def show(n, _total, base=done, size=it["size"]):
                if total and size:
                    svc.rep.progress((base + min(n, size)) * 100.0 / total)

            try:
                cg.fetch_file(it["url"], it["path"], size=it["size"], sha256=it["sha256"], headers=it["headers"],
                              name=it["label"], on_progress=show, note=svc.rep.line, cancel=cancel)
            except Cancelled:
                raise
            except Exception as e:
                raise Failed(f"下载 {it['label']} 失败：{error_text(e)}") from None
            done += it["size"] or 0
            svc.rep.line(f"已下载 {it['label']}")
        if total:
            svc.rep.progress(100, force=True)

    def download_models(self, svc, cancel, deploying=False):
        """Extra models of the plugin's `models` settings: never fatal, retried later."""
        todo = []
        for m in self.live(svc)["models"]:
            url = str(m.get("url") or "")
            try:
                path = Path(cg.expand_with(str(m.get("path") or ""), svc.xenv, svc.dirs["work"]))
            except ValueError as e:
                log(f"[{self.plugin}] extra model skipped: {e}")
                continue
            if not url.startswith("https://") or cg.download_complete(url, path, cancel=cancel):
                continue
            if svc.retry.get(str(path), (0, 0))[1] > time.time():
                continue
            todo.append((m, url, path))
        if todo and deploying:
            svc.rep.step("下载额外模型")
        for m, url, path in todo:
            if cancel():
                raise Cancelled()
            size = _num(m.get("size"), 0, 0, 1 << 50)
            label = str(m.get("name") or "").strip() or path.name
            svc.rep.line(f"下载额外模型 {label}" + (f"（约 {size / 2**20:.0f} MB）" if size else ""))
            headers = m.get("headers") if isinstance(m.get("headers"), dict) else {}
            try:
                # sizes of linked models are often approximate: any complete file will do
                cg.fetch_file(url, path, headers={str(k): str(v) for k, v in headers.items()}, name=path.name,
                              on_progress=lambda *a: None, note=svc.rep.line, cancel=cancel, size_hint=size or None)
                svc.retry.pop(str(path), None)
                svc.rep.line(f"已下载额外模型 {path.name}（放在 {path.parent.name}）")
            except Cancelled:
                raise
            except Exception as e:
                n = svc.retry.get(str(path), (0, 0))[0] + 1
                svc.retry[str(path)] = (n, time.time() + min(30 * 2 ** n, 3600))
                svc.rep.warn(f"额外模型 {path.name} 下载失败：{clip_tail(error_text(e), 300)}")

    def download_background(self, svc, cancel):
        items = [self.dl_item(svc, d) for d in svc.cfg["downloads"] if d.get("when") == "background"]
        todo = [it for it in items if svc.retry.get(str(it["path"]), (0, 0))[1] <= time.time()
                and not cg.download_complete(it["url"], it["path"], size=it["size"], sha256=it["sha256"], cancel=cancel)]
        if not todo:
            return
        total = sum(it["size"] or 0 for it in todo)
        svc.rep.line((f"后台下载（共 {gb(total)}）：" if total else "后台下载：") + "、".join(it["label"] for it in todo))
        for it in todo:
            if cancel():
                raise Cancelled()
            key = str(it["path"])
            try:
                cg.fetch_file(it["url"], it["path"], size=it["size"], sha256=it["sha256"], headers=it["headers"],
                              name=it["label"], on_progress=lambda *a: None, note=svc.rep.line, cancel=cancel)
                svc.retry.pop(key, None)
                svc.rep.line(f"已下载 {it['label']}")
            except Cancelled:
                raise
            except Exception as e:
                n = svc.retry.get(key, (0, 0))[0] + 1
                svc.retry[key] = (n, time.time() + min(30 * 2 ** n, 3600))
                svc.rep.warn(f"{it['label']} 下载失败，稍后重试：{clip_tail(error_text(e), 200)}")

    # ---- the service

    def launch_service(self, svc, restart=False):
        path = svc.dirs["run"] / "service.log"
        with svc.lock:
            if svc.stop_event.is_set():
                raise Cancelled()
            if not restart and not port_free(svc.port):
                old = svc.port
                svc.port = self.agent.alloc_port(self)
                svc.env["CG_PORT"] = svc.xenv["CG_PORT"] = str(svc.port)
                log(f"[{self.plugin}] port {old} was taken meanwhile, using {svc.port}")
            with open(path, "ab" if restart else "wb") as logf:
                if restart:
                    logf.write(f"\n==== {time.strftime('%Y-%m-%d %H:%M:%S')} 重新启动 ====\n".encode())
                    logf.flush()
                offset = logf.tell()
                p = popen_script(svc.cfg["start"], svc.dirs["pkg"], svc.env, logf)
            e = proc_entry(p)
            svc.proc, svc.pid, svc.pgid, svc.ticks = p, e["pid"], e["pgid"], e["ticks"]
        svc.errors.clear()
        self.follow(svc, "service", path, offset)
        self.agent.save_state()

    def service_alive(self, svc):
        if svc.proc is not None and svc.proc.poll() is not None:
            return False
        return proc_alive(svc.pid, svc.ticks)

    def forget_process(self, svc, timeout=5):
        """The service is over: stop what is left of its process group and forget it."""
        kill_group(svc.pgid, timeout, svc.proc)
        svc.pid = svc.pgid = svc.ticks = None

    def wait_ready(self, svc, check, timeout):
        log_path = svc.dirs["run"] / "service.log"
        deadline = time.time() + timeout
        while True:
            check()
            if not self.service_alive(svc):
                f = svc.followers.get("service")
                if f is not None:
                    f.read_now()
                code = svc.proc.returncode if svc.proc is not None else None
                self.forget_process(svc)
                raise Failed("\n".join(svc.errors) if svc.errors else
                             f"服务启动后退出了{code_text(code)}：\n{tail_text(log_path)}")
            if health_ok(svc.port, svc.cfg["health"]):
                return
            if time.time() > deadline:
                self.forget_process(svc, svc.cfg["stop_timeout"])
                raise Failed(f"服务在 {timeout} 秒内没有就绪：\n{tail_text(log_path)}")
            time.sleep(1)

    def became_ready(self, svc):
        svc.phase = "ready"
        svc.ready_at = time.time()
        svc.ready_once = True
        svc.rep.phase("ready", line=f"部署用了 {int(svc.ready_at - svc.started_at)} 秒")  # the panel says 「已就绪」
        self.agent.save_state()
        self.start_loops(svc)

    def start_loops(self, svc, adopted=False):
        """Syncs, mirror, background downloads, `background`, watchdog."""
        def spawn(name, fn):
            t = threading.Thread(target=fn, args=(svc,), daemon=True, name=f"{name}-{self.plugin}")
            svc.threads.append(t)
            t.start()

        if svc.syncs:
            spawn("sync", self.sync_loop)
        spawn("keeper", self.keeper)
        if svc.cfg["mirror"] and (svc.cfg["start"] or svc.shared):
            spawn("mirror", self.mirror)
        if adopted:
            if svc.bg is not None:
                self.follow(svc, "background", svc.dirs["run"] / "background.log",
                            _file_size(svc.dirs["run"] / "background.log"))
                spawn("background", self.watch_background)
        elif svc.cfg["background"]:
            self.start_background(svc)
        if svc.cfg["start"]:
            spawn("watchdog", self.watchdog)

    def sync_loop(self, svc):
        cancel = svc.stop_event.is_set
        while not cancel():
            for s in svc.syncs:
                if cancel():
                    return
                try:
                    s.pass_once(cancel)
                except Cancelled:
                    return
                except Revoked:
                    self.agent.revoke("sync")
                    return
                except Exception as e:
                    log(f"[{self.plugin}] sync {s.name}: {e!r}")
            svc.stop_event.wait(SYNC_EVERY)

    def keeper(self, svc):
        """Right away, then every half minute or when woken: `background` downloads still missing
        and extra models added while the plugin runs."""
        cancel = svc.stop_event.is_set
        while not cancel():
            try:
                self.download_background(svc, cancel)
                self.download_models(svc, cancel)
            except Cancelled:
                return
            except Revoked:
                self.agent.revoke("downloads")
                return
            except Exception as e:
                log(f"[{self.plugin}] downloads: {e!r}")
            svc.keeper_wake.wait(KEEPER_EVERY)
            svc.keeper_wake.clear()

    def mirror(self, svc):
        """Publish the folder named in $CG_RUN/mirror.json to the panel, once per version."""
        path = svc.dirs["run"] / "mirror.json"
        deadline = time.time() + MIRROR_WAIT
        while not path.is_file():
            if time.time() > deadline or svc.stop_event.wait(3):
                return
        try:
            m = json.loads(path.read_text(encoding="utf-8"))
            folder, version = Path(str(m["dir"])), str(m["version"]).strip()
        except (OSError, ValueError, KeyError, TypeError):
            svc.rep.warn("mirror.json 的格式不对，跳过静态文件镜像")
            return
        if not folder.is_absolute() or not folder.is_dir() or not version:
            svc.rep.warn(f"mirror.json 指的文件夹不存在或没有版本：{folder}")
            return
        q = {"plugin": self.plugin, "version": version}
        tgz = svc.dirs["run"] / "mirror.tgz"
        try:
            have = (self.agent.panel.call("GET", "/api/agent/static", q) or {}).get("have")
            if not have:
                svc.rep.line(f"正在把网页的静态文件（版本 {version}）复制到面板（之后打开页面会快很多）")
                with tarfile.open(tgz, "w:gz", compresslevel=6) as tf:
                    tf.add(str(folder), arcname=".")
                size = tgz.stat().st_size
                if size > STATIC_MAX:
                    svc.rep.warn(f"静态文件太大（{gb(size)}），不复制到面板")
                    return
                with open(tgz, "rb") as f:
                    offset = 0
                    while offset < size:
                        if svc.stop_event.is_set():
                            return
                        chunk = f.read(UPLOAD_CHUNK)
                        self.agent.panel.call("PUT", "/api/agent/static", dict(q, offset=offset, total=size),
                                              body=chunk, timeout=600)
                        offset += len(chunk)
            self.agent.panel.call("POST", "/api/agent/static", q, body=b"")
            svc.static_version = version
            svc.rep.line(f"网页的静态文件 {version} 已由面板直接提供")
        except Revoked:
            self.agent.revoke("mirror")
        except Exception as e:
            log(f"[{self.plugin}] mirror failed: {e!r}")
            svc.rep.warn(f"静态文件没能复制到面板（不影响使用）：{clip(error_text(e), 200)}")
        finally:
            try:
                tgz.unlink()
            except OSError:
                pass

    def start_background(self, svc):
        path = svc.dirs["run"] / "background.log"
        with svc.lock:
            if svc.stop_event.is_set():
                return
            with open(path, "wb") as logf:
                p = popen_script(svc.cfg["background"], svc.dirs["pkg"], svc.env, logf)
            svc.bg = proc_entry(p)
        self.agent.save_state()
        self.follow(svc, "background", path, 0)
        t = threading.Thread(target=self.watch_background, args=(svc,), daemon=True, name=f"background-{self.plugin}")
        svc.threads.append(t)
        t.start()

    def watch_background(self, svc):
        entry = svc.bg
        if entry is None:
            return
        p = entry.get("proc")
        while not svc.stop_event.wait(2):
            if p is not None:
                if p.poll() is None:
                    continue
            elif proc_alive(entry["pid"], entry["ticks"]):
                continue
            break
        else:
            return
        code = p.returncode if p is not None else None
        kill_group(entry["pgid"], 5, p)  # what it left behind
        f = svc.followers.get("background")
        if f is not None:
            f.finish(2)
        with svc.lock:
            if svc.bg is entry:
                svc.bg = None
        self.agent.save_state()
        if code:
            last = tail_lines(svc.dirs["run"] / "background.log", 1)
            svc.rep.warn(f"后台脚本退出了{code_text(code)}" + (f"：{clip(last, 300)}" if last else ""))
        else:
            svc.rep.line("后台脚本已结束")

    def watchdog(self, svc):
        """Restart the service when it exits: at most RESTART_LIMIT times in RESTART_WINDOW."""
        name = svc.cfg["name"]
        while not svc.stop_event.wait(5):
            if svc.phase == "failed" or self.service_alive(svc):
                continue
            if svc.stop_event.is_set():
                return
            code = svc.proc.returncode if svc.proc is not None else None
            self.forget_process(svc)
            tail = tail_text(svc.dirs["run"] / "service.log", 1500)
            now = time.time()
            svc.restarts = [t for t in svc.restarts if now - t < RESTART_WINDOW]
            if not svc.cfg["restart"]:
                self.fail_running(svc, f"「{name}」的服务退出了{code_text(code)}：\n{tail}")
                return
            if len(svc.restarts) >= RESTART_LIMIT:
                self.fail_running(svc, f"「{name}」的服务 {RESTART_WINDOW // 60} 分钟内退出了 {RESTART_LIMIT} 次，"
                                       f"不再自动重启。最后的输出：\n{tail}")
                return
            svc.restarts.append(now)
            svc.rep.warn(f"「{name}」的服务意外退出{code_text(code)}，正在重启（{RESTART_WINDOW // 60} 分钟内第 "
                         f"{len(svc.restarts)} 次）")
            try:
                self.launch_service(svc, restart=True)
                self.wait_ready(svc, lambda: self.stopping(svc), svc.cfg["ready_timeout"])
                svc.rep.line("服务已重新启动")
            except Cancelled:
                return
            except Exception as e:
                svc.rep.warn(f"重启失败：{clip(error_text(e), 300)}")

    def stopping(self, svc):
        if svc.stop_event.is_set():
            raise Cancelled()

    def fail_running(self, svc, text):
        svc.phase, svc.error = "failed", text
        svc.rep.phase("failed", error=text)
        self.agent.save_state()

    # ---- adoption, live changes, stopping

    def resume(self, svc):
        """An adopted service: confirm it is ready, then run its loops."""
        svc.rep.line("代理程序重新启动后，接管了正在运行的服务")
        svc.ready_once = svc.phase == "ready"
        if not svc.shared:
            self.follow(svc, "service", svc.dirs["run"] / "service.log", _file_size(svc.dirs["run"] / "service.log"))
        try:
            if svc.phase == "ready":
                self.start_loops(svc, adopted=True)
                return
            self.wait_ready(svc, lambda: self.check(svc.nonce), svc.cfg["ready_timeout"])
            if svc.bg is not None:  # cannot have one before ready; not ours to keep
                kill_group(svc.bg["pgid"], 5)
                svc.bg = None
            self.became_ready(svc)
        except Cancelled:
            self.stop_service(report=False)
        except Revoked:
            raise
        except Exception as e:
            self.fail(svc, error_text(e))

    def apply_live(self, d):
        """Same deployment, new live part: new settings.json, newly added models now."""
        svc = self.svc
        svc.cfg["live"], svc.cfg["settings"] = d["live"], d["settings"]
        svc.live_sig = d["live"]["sig"]
        if svc.xenv is None:  # a failed deployment found in state.json: nothing runs, nothing to apply
            return
        try:
            self.write_settings(svc)
        except OSError as e:
            log(f"[{self.plugin}] settings.json not written: {e}")
        svc.retry.clear()
        svc.keeper_wake.set()
        self.agent.save_state()
        log(f"[{self.plugin}] live settings applied ({svc.live_sig})")

    def halt(self, svc):
        """Stop everything of a deployment: loops, setup, service, background."""
        with svc.lock:
            svc.stop_event.set()
        svc.keeper_wake.set()
        deadline = time.time() + 60
        for t in list(svc.threads):
            if t is not threading.current_thread():
                t.join(max(0.1, deadline - time.time()))
        if svc.setup:
            kill_group(svc.setup["pgid"], 5, svc.setup.get("proc"))
            svc.setup = None
        if svc.pgid:
            kill_group(svc.pgid, svc.cfg["stop_timeout"], svc.proc)
        if svc.bg:
            kill_group(svc.bg["pgid"], svc.cfg["stop_timeout"], svc.bg.get("proc"))
        for f in list(svc.followers.values()):
            f.finish(2)
        if svc.shared or svc.legacy_comfy:
            self.agent.comfy.detach(svc)

    def fail(self, svc, text):
        log(f"[{self.plugin}] deployment {svc.nonce} failed: {clip(text, 500)}")
        self.halt(svc)
        svc.phase, svc.error = "failed", text
        svc.rep.phase("failed", error=text)
        self.agent.save_state()

    def stop_service(self, report=True):
        svc = self.svc
        if svc is None:
            return
        log(f"[{self.plugin}] stopping {svc.nonce}")
        self.halt(svc)
        self.svc = None
        self.agent.save_state()
        if report and svc.phase != "failed":
            svc.rep.phase("stopped", line="已停止")


def _file_size(path):
    try:
        return os.stat(path).st_size
    except OSError:
        return 0


# ---------------------------------------------------------------- one ComfyUI per machine


def comfy_environment(venv=True):
    # Never inherit a plugin's settings, download headers or agent credentials into the shared server.
    env = {k: v for k, v in os.environ.items() if not k.startswith("CG_") and k not in ("HF_TOKEN", "CIVITAI_TOKEN")}
    env["PYTHONUNBUFFERED"] = "1"
    env["PYTHONNOUSERSITE"] = "1"
    for key in ("PYTHONPATH", "PYTHONHOME", "PYTHONUSERBASE", "VIRTUAL_ENV"):
        env.pop(key, None)
    if venv:
        use_comfy_python(env)
        env["CUDA_CACHE_MAXSIZE"] = "4294967296"
    return env


def comfy_args(cfg):
    try:
        args = shlex.split(cfg["env"].get("COMFY_ARGS", ""))
    except ValueError as e:
        raise Failed(f"ComfyUI 启动参数格式不对：{e}") from None
    reserved = {"--listen", "--port", "--base-directory", "--input-directory", "--output-directory",
                "--user-directory", "--multi-user", "--enable-cors-header", "--auto-launch"}
    if any(arg == "--" or (arg.startswith("--") and any(k.startswith(arg.split("=", 1)[0]) for k in reserved))
           for arg in args):
        raise Failed("共享 ComfyUI 的监听地址、端口和工作区由代理程序管理")
    return args


def comfy_idle(port):
    """An unreachable queue (e.g. during a Manager restart) is not an empty queue."""
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=4)
    try:
        conn.request("GET", "/queue", headers={"User-Agent": UA})
        response = conn.getresponse()
        if response.status != 200:
            return False
        queue = json.loads(response.read(4 << 20))
        return isinstance(queue, dict) and queue.get("queue_running") == [] and queue.get("queue_pending") == []
    except (OSError, ValueError, http.client.HTTPException):
        return False
    finally:
        conn.close()


class ComfyOutputs(SyncDir):
    """One ledger, even when the plugin through which a native workflow was opened disappears."""

    def owner(self, rel):
        directory, _, filename = rel.rpartition("/")
        match = COMFY_OUTPUT.match(filename) if directory in ("gen", "gen/new") else None
        return match.group(1) if match else self.plugin

    def scan(self):
        current = super().scan()
        if current is None:
            return None
        # A stopped plugin's files wait for it. Never upload them through a different deployment.
        return {rel: sig for rel, sig in current.items() if self.owner(rel) in self.active}

    def query(self, rel=None, **extra):
        q = super().query(rel, **extra)
        if rel:
            q["plugin"] = self.owner(rel)
        return q


class SharedComfy:
    """Workers own leases, not copies of the process group. Only this object starts/stops ComfyUI.

    `gate` protects leases and the right to change the installation or process. Never hold it
    while installing, restoring files or waiting for startup: other workers must be able to leave.
    `sync_lock` protects one set of ledgers, independent of the lifetime of a particular lease.
    """

    def __init__(self, agent):
        self.agent = agent
        self.gate = threading.Condition()
        self.changing = False
        self.sync_lock = threading.Lock()
        self.leases = {}
        self.legacy = set()
        self.entry = self.snapshot = None
        self.reset()
        self.log_path = ROOT / "comfy-service.log"
        self.syncs = {}
        self.wake = threading.Event()

    def start(self):
        for name, fn in (("comfy-watch", self.watch), ("comfy-sync", self.sync_loop)):
            threading.Thread(target=fn, name=name, daemon=True).start()

    def reserve_legacy(self, svc):
        with self.gate:
            if self.entry or self.leases or self.changing:
                raise Failed("共享 ComfyUI 已被使用，不能同时启动旧版独占服务，请更新插件后重新部署")
            self.legacy.add(svc)

    def reserve(self, svc):
        args = comfy_args(svc.cfg)
        with self.gate:
            if self.legacy:
                raise Failed("本机仍在使用旧版独占 ComfyUI，请先停止旧实例并重新部署为共享版本")
            if self.args is not None and args != self.args:
                if not self.leases and not self.changing and self.entry and (not self.alive() or comfy_idle(self.port)):
                    self.stop()
                else:
                    raise Failed("本机 ComfyUI 的启动参数不同，请使用同一组参数，或等队列空闲后停止所有相关插件再部署")
            if self.port is None:
                self.port = self.agent.alloc_port(None)
                self.args = args
            self.leases[svc.plugin] = svc
            return self.port

    def detach(self, svc):
        with self.gate:
            self.legacy.discard(svc)
            if self.leases.get(svc.plugin) is not svc:
                return
            del self.leases[svc.plugin]
            if not self.leases and not self.entry and not self.changing:
                self.reset()
            self.wake.set()

    def reset(self):
        self.port = self.args = None
        self.ready = False
        self.restore_pending = {"user", "input"}
        self.restarts = []

    def alive(self):
        entry = self.entry
        if not entry or (entry.get("proc") and entry["proc"].poll() is not None):
            return False
        return proc_alive(entry["pid"], entry["ticks"])

    def route(self, svc):
        if (svc.phase == "ready" and not svc.stop_event.is_set() and self.leases.get(svc.plugin) is svc
                and self.ready and self.alive()):
            return self.port
        return None

    def active(self):
        return {p: s for p, s in self.leases.copy().items() if s.phase == "ready" and not s.stop_event.is_set()}

    def configure_syncs(self, svc):
        # Keep using the original MOSS ledger paths, including already delivered gen/new/ files.
        run = plugin_dirs("moss-image")["run"]
        for spec in svc.cfg["syncs"]:
            name = spec["name"]
            if name not in COMFY_SYNCS:
                continue
            if name not in self.syncs:
                # The panel supplies the workspace layout; only the machine can resolve symlinks.
                root = Path(cg.expand_with(spec["path"], svc.xenv, svc.dirs["work"])).resolve()
                if comfy_setup.COMFY_DIR.resolve() not in root.parents:
                    raise Failed(f"共享同步目录 {name} 必须位于 ComfyUI 目录内")
                cls = ComfyOutputs if name == "output" else SyncDir
                self.syncs[name] = cls(self.agent.panel, svc.plugin, spec, root, run, self.agent.exit_event)
            self.syncs[name].plugin = svc.plugin

    def restore_sync(self, sync, cancel):
        # On adoption, retry just the failed folder. Never treat a missing workspace
        # as a batch of remote deletes or replace an unsent local edit.
        if cancel():
            raise Cancelled()
        sync.root.mkdir(parents=True, exist_ok=True)
        sync.load()
        sync.pull(cancel, restore=True, keep_edits=True)
        sync.save()
        if cancel():
            raise Cancelled()
        self.restore_pending.discard(sync.name)

    @contextmanager
    def deployment_change(self, svc, check, *, preparing=False):
        # Cold setup may install dependencies and nodes, so it must exclude launches.
        # A live setup cannot modify them and must not stall crash recovery.
        with self.gate:
            if self.changing:
                svc.rep.step("等待本机其他插件准备 ComfyUI")
            while self.changing:
                check()
                self.gate.wait(0.5)
            check()
            if self.leases.get(svc.plugin) is not svc:
                raise Cancelled()
            # A failed restart can leave a ready lease without a process. Keep the
            # live-setup contract even during that gap, including across a later crash.
            live_setup = preparing and (self.entry is not None or bool(self.active()))
            if not live_setup:
                self.changing = True
        try:
            yield live_setup
        finally:
            if not live_setup:
                self.finish_change()

    def finish_change(self):
        with self.gate:
            self.changing = False
            if not self.leases and not self.entry:
                self.reset()
            self.gate.notify_all()

    def prepare(self, worker, svc, check, cancel):
        with self.deployment_change(svc, check, preparing=True) as live_setup:
            if not live_setup and self.restore_pending:
                worker.run_setup(svc, check, base=True)
            else:
                svc.rep.line("复用本机共享 ComfyUI 环境，不重复安装基础依赖")
            while self.restore_pending:
                check()
                if self.sync_lock.acquire(timeout=0.5):
                    try:
                        self.configure_syncs(svc)
                        for name in ("user", "input"):
                            if name in self.restore_pending:
                                self.restore_sync(self.syncs[name], cancel)
                    finally:
                        self.sync_lock.release()
            check()
            svc.env["CG_COMFY_RUNNING"] = "1" if live_setup else "0"
            if svc.cfg["setup"]:
                worker.run_setup(svc, check)

    def sync_once(self):
        with self.sync_lock:
            active = self.active()
            if not active:
                return
            # Native, unmarked output prefers the historical owner. Never scan once per plugin.
            owner = active.get("moss-image") or next(iter(active.values()))
            self.configure_syncs(owner)
            self.syncs["output"].active = set(active)
            for sync in self.syncs.values():
                if self.agent.exiting or owner.stop_event.is_set():
                    return
                try:
                    if sync.name in self.restore_pending:
                        self.restore_sync(sync, owner.stop_event.is_set)
                    else:
                        sync.pass_once(owner.stop_event.is_set)
                except (Revoked, Cancelled):
                    raise
                except Exception as e:
                    log(f"[comfyui] sync {sync.name}: {e!r}")

    def sync_loop(self):
        while not self.agent.exit_event.wait(SYNC_EVERY):
            try:
                self.sync_once()
            except Revoked:
                self.agent.revoke("comfy sync")
                return
            except Cancelled:
                continue
            except Exception as e:
                log(f"[comfyui] sync: {e!r}")

    def checkpoint(self):
        entry = self.entry
        self.snapshot = (dict(pid=entry["pid"], ticks=entry["ticks"], port=self.port, args=list(self.args),
                              restarts=list(self.restarts)) if entry else None)
        self.agent.save_state()

    def adopt(self, rec):
        if not isinstance(rec, dict):
            return
        pid, ticks, port, args = (rec.get(k) for k in ("pid", "ticks", "port", "args"))
        if (not all(isinstance(n, int) and n > 0 for n in (pid, ticks, port)) or pid <= 1 or port > 65535
                or not isinstance(args, list) or not all(isinstance(a, str) for a in args)):
            return
        leader = proc_stat(pid)
        if leader is None or (leader[0] == "Z" and leader[1:] == (pid, ticks)):
            # A crashed leader's surviving group can still own the GPU. A reused PID must
            # never be signalled; in particular, a new process group has a new start time.
            if group_pids(pid):
                kill_group(pid, 5)
            return
        if leader[1:] != (pid, ticks):
            return
        # A live process may be in the middle of a Manager restart. Remember it even when
        # its port isn't open yet, but do not route or adopt plugins until it answers.
        self.port, self.args = port, args
        self.entry = {"pid": pid, "pgid": pid, "ticks": ticks, "proc": None}
        self.snapshot = rec
        self.restarts = [t for t in rec.get("restarts", []) if isinstance(t, (int, float))]
        self.ready = port_open(port) and health_ok(port, "/system_stats", strict=True)

    def can_resume(self, port, cfg):
        try:
            return self.ready and self.port == port and self.args == comfy_args(norm_config(cfg))
        except (ValueError, Failed):
            return False

    def resume(self, svc):
        self.leases[svc.plugin] = svc
        svc.env["CG_COMFY_RUNNING"] = "1"

    def launch(self):
        if self.entry:
            self.terminate()  # clean up any children of the previous, dead group leader
        if not port_free(self.port):
            raise Failed("共享 ComfyUI 的端口已被占用，请检查本机的服务后重试")
        root = comfy_setup.COMFY_DIR
        cmd = [str(comfy_setup.PYTHON), str(root / "main.py"), "--listen", "127.0.0.1", "--port", str(self.port),
               "--enable-compress-response-body"]
        if (root / "manager_requirements.txt").is_file():
            cmd.append("--enable-manager")
        with self.log_path.open("ab") as out:
            out.write(f"\n==== {time.strftime('%Y-%m-%d %H:%M:%S')} 启动共享 ComfyUI ====\n".encode())
            p = subprocess.Popen(cmd + self.args, cwd=str(root), env=comfy_environment(), stdin=subprocess.DEVNULL,
                                 stdout=out, stderr=subprocess.STDOUT, start_new_session=True)
        self.entry = proc_entry(p)
        self.ready = False
        self.checkpoint()

    def wait(self, check, timeout):
        deadline = time.monotonic() + timeout
        while True:
            check()
            if not self.alive():
                raise Failed(f"共享 ComfyUI 启动后退出：\n{tail_text(self.log_path, 1500)}")
            if health_ok(self.port, "/system_stats", strict=True):
                self.ready = True
                return
            if time.monotonic() >= deadline:
                raise Failed(f"共享 ComfyUI 在 {timeout} 秒内没有就绪：\n{tail_text(self.log_path, 1500)}")
            time.sleep(1)

    def start_and_wait(self, check, timeout):
        self.launch()
        try:
            self.wait(check, timeout)
        except Exception:
            # Only a process started here, and never exposed to any client, is safe to
            # terminate on a cancelled/failed startup. An adopted server can still be busy.
            self.terminate()
            self.checkpoint()
            raise

    def attach(self, svc, check):
        with self.deployment_change(svc, check):
            if not self.alive():
                svc.rep.step("启动共享 ComfyUI")
                self.start_and_wait(check, svc.cfg["ready_timeout"])
            else:
                svc.rep.step("连接本机共享 ComfyUI")
                self.wait(check, svc.cfg["ready_timeout"])
            svc.env["CG_COMFY_RUNNING"] = "1"
            svc.rep.line(f"共享 ComfyUI 已就绪（端口 {self.port}）")

    def terminate(self):
        self.ready = False
        if self.entry:
            pid = self.entry["pid"]
            # The session leader may already be gone but its children can still own GPU memory.
            # If its pid has since been reused it is no longer our process group to signal.
            leader = proc_stat(pid)
            if leader is None or leader[1:] == (pid, self.entry["ticks"]):
                kill_group(pid, 15, self.entry["proc"])
        self.entry = None

    def stop(self):
        self.terminate()
        self.reset()
        self.checkpoint()

    def supervise(self):
        with self.gate:
            if self.changing:
                return
            if not self.leases:
                if self.entry and (not self.alive() or comfy_idle(self.port)):
                    self.stop()
                return
            active = self.active()
            if not active or self.alive():
                return
            self.ready = False
            now = time.time()
            self.restarts = [t for t in self.restarts if now - t < RESTART_WINDOW]
            if len(self.restarts) >= RESTART_LIMIT:
                msg = f"共享 ComfyUI 在 {RESTART_WINDOW // 60} 分钟内多次退出，已停止自动重启：\n{tail_text(self.log_path, 1000)}"
                for svc in active.values():
                    svc.phase, svc.error = "failed", msg
                    svc.rep.phase("failed", error=msg)
                    svc.stop_event.set()
                    svc.keeper_wake.set()
                    if svc.bg:
                        kill_group(svc.bg["pgid"], 5, svc.bg.get("proc"))
                        svc.bg = None
                    self.leases.pop(svc.plugin, None)
                if not self.leases:
                    self.stop()
                else:
                    self.checkpoint()
                return
            self.restarts.append(now)
            for svc in active.values():
                svc.rep.warn("共享 ComfyUI 意外退出，正在重启")
            self.changing = True

        def check():
            if self.agent.exiting or not self.active():
                raise Cancelled()

        try:
            self.start_and_wait(check, max(s.cfg["ready_timeout"] for s in active.values()))
            for svc in self.active().values():
                svc.rep.line("共享 ComfyUI 已重新启动")
        finally:
            self.finish_change()

    def watch(self):
        while not self.agent.exiting:
            self.wake.wait(5)
            self.wake.clear()
            if self.agent.exiting:
                return
            try:
                self.supervise()
            except Cancelled:
                continue
            except Exception as e:
                log(f"[comfyui] watchdog: {e!r}")
                for svc in self.active().values():
                    svc.rep.warn(f"共享 ComfyUI 重启失败：{clip_tail(error_text(e), 250)}")

    def shutdown(self):
        # Revoked by the panel, not an in-place agent upgrade (SIGTERM).
        with self.gate:
            self.gate.wait_for(lambda: not self.changing)
            if self.entry:
                self.stop()


# ---------------------------------------------------------------- the agent

class Agent:
    def __init__(self, cfg):
        self.panel = Panel(cfg["url"], cfg["token"])
        self.session = str(cfg.get("session") or "")
        self.version = str(cfg.get("version") or "")
        self.workers = {}
        self.lock = threading.Lock()
        self.state_lock = threading.Lock()
        self.exiting = False
        self.revoked = False
        self.stop_requested = False
        self.exit_event = threading.Event()
        self.sender = StatusSender(self)
        self.comfy = SharedComfy(self)
        self.gpu, self.vram = "", ""
        self.started_at = time.time()

    # ---- workers

    def worker(self, plugin):
        with self.lock:
            w = self.workers.get(plugin)
            if w is None:
                w = self.workers[plugin] = Worker(self, plugin)
                w.start()
            return w

    def apply_want(self, instances):
        if self.exiting:
            return
        wanted, problems = wanted_configs(instances)
        for p in problems:
            log(f"want: {p}")
        for plugin, cfg in wanted.items():
            self.worker(plugin).want(cfg)
        with self.lock:
            others = [w for p, w in self.workers.items() if p not in wanted]
        for w in others:
            w.want(None)
        log("want: " + (", ".join(f"{p} {c['nonce']}" for p, c in wanted.items()) or "nothing"))

    def control(self, msg):
        op = msg.get("op") if isinstance(msg, dict) else None
        if op == "want":
            self.apply_want(msg.get("instances"))
        else:
            log(f"unknown control message: {op!r}")

    def hello(self):
        services = []
        with self.lock:
            workers = list(self.workers.values())
        for w in workers:
            svc = w.svc
            if svc is not None:
                services.append({"plugin": svc.plugin, "nonce": svc.nonce, "phase": svc.phase})
        return {"op": "hello", "agent_version": self.version, "comfy_runtime": True, "services": services}

    def alloc_port(self, worker):
        with self.lock:
            avoid = {w.svc.port for w in self.workers.values() if w is not worker and w.svc and w.svc.port}
        return free_port(avoid)

    def service_port(self, plugin):
        w = self.workers.get(plugin) if isinstance(plugin, str) else None
        svc = w.svc if w is not None else None
        if svc is not None and svc.shared:
            return self.comfy.route(svc)
        if svc is None or svc.phase == "failed" or not svc.pid or not svc.port:
            return None
        return svc.port

    # ---- state.json

    def save_state(self):
        with self.state_lock:
            with self.lock:
                workers = list(self.workers.values())
            recs = [s.record() for w in workers if (s := w.svc) is not None]
            data = {"version": 1, "pid": os.getpid(), "saved_at": time.time(), "services": recs,
                    "comfy": self.comfy.snapshot}
            try:
                ROOT.mkdir(parents=True, exist_ok=True)
                tmp = STATE_FILE.with_name("state.json.tmp")
                with open(tmp, "w", encoding="utf-8") as f:
                    json.dump(data, f, ensure_ascii=False)
                os.chmod(tmp, 0o600)  # it holds download headers
                os.replace(tmp, STATE_FILE)
            except OSError as e:
                log(f"state.json not written: {e}")

    def adopt(self):
        try:
            data = json.loads(STATE_FILE.read_text(encoding="utf-8"))
            records = [r for r in data.get("services") or [] if isinstance(r, dict)]
        except (OSError, ValueError, AttributeError):
            return

        self.comfy.adopt(data.get("comfy"))

        def alive(x):
            return isinstance(x, dict) and proc_alive(x.get("pid"), x.get("ticks"))

        def probe(rec):
            port = rec.get("port")
            cfg = rec.get("config")
            if isinstance(cfg, dict) and cfg.get("runtime") == "comfyui":
                attached = rec.get("phase") == "ready" and self.comfy.can_resume(port, cfg)
                return {"setup": alive(rec.get("setup")), "service": attached,
                        "background": alive(rec.get("background")), "port": attached}
            service = alive(rec.get("service"))
            return {"setup": alive(rec.get("setup")), "service": service, "background": alive(rec.get("background")),
                    "port": bool(service and isinstance(port, int) and port_open(port))}

        for d in plan_adoption(records, probe):
            rec = d["rec"]
            for pgid in d["kill"]:
                kill_group(pgid, 10)
            label = f"{rec.get('plugin')} {rec.get('nonce')}"
            if d["action"] == "drop":
                log(f"adopt: dropped {label} (phase {rec.get('phase')})")
                continue
            try:
                svc = self.service_from(rec, d["action"])
            except (ValueError, KeyError, TypeError, Failed) as e:
                log(f"adopt: {label} unreadable: {e!r}")
                continue
            w = Worker(self, svc.plugin)
            w.svc = svc
            self.workers[svc.plugin] = w
            log(f"adopt: {label} {d['action']} (phase {svc.phase}, port {svc.port})")
        self.save_state()

    def service_from(self, rec, action):
        if action == "failed":
            cfg = norm_config({"plugin": rec["plugin"], "nonce": rec["nonce"], "name": rec["plugin"]})
        else:
            cfg = norm_config(rec["config"])
            if (cfg["plugin"], cfg["nonce"]) != (rec["plugin"], rec["nonce"]):
                raise ValueError("config does not match the record")
        svc = Service(cfg, plugin_dirs(cfg["plugin"]))
        svc.rep = Reporter(self.sender, svc.plugin, svc.nonce)
        svc.phase = "failed" if action == "failed" else ("ready" if rec.get("phase") == "ready" else "deploying")
        svc.error = rec.get("error")
        svc.live_sig = str(rec.get("live_sig") or "")
        svc.started_at = rec.get("started_at") or time.time()
        svc.ready_at = rec.get("ready_at")
        svc.restarts = [t for t in rec.get("restarts") or [] if isinstance(t, (int, float))]
        svc.static_version = rec.get("static_version")
        if action == "adopt":
            svc.port = rec["port"]
            svc.env, svc.xenv = script_env(cfg, svc.port, svc.dirs, self.gpu, self.vram, self.session)
            svc.configure_syncs(self.panel)
            if svc.shared:
                self.comfy.resume(svc)
            else:
                s = rec["service"]
                svc.pid, svc.pgid, svc.ticks = s["pid"], s["pgid"], s.get("ticks")
                if svc.legacy_comfy:
                    self.comfy.reserve_legacy(svc)
            bg = rec.get("background")
            if isinstance(bg, dict) and proc_alive(bg.get("pid"), bg.get("ticks")):
                svc.bg = {"proc": None, "pid": bg["pid"], "pgid": bg["pgid"], "ticks": bg.get("ticks")}
        return svc

    # ---- the `_agent` target of the tunnel

    def agent_request(self, method, path):
        """(status, content type, body) for a request to the agent itself."""
        u = urllib.parse.urlsplit(path)
        q = dict(urllib.parse.parse_qsl(u.query))
        if method not in ("GET", "HEAD"):
            return 405, "text/plain; charset=utf-8", "只支持 GET".encode()
        if u.path == "/log":
            plugin, which = q.get("plugin", ""), q.get("file", "service")
            n = _num(q.get("lines"), 200, 1, 5000)
            if which == "agent":
                p = AGENT_LOG
            elif which in LOG_FILES and PLUGIN_ID.match(plugin):
                w = self.workers.get(plugin)
                svc = w.svc if w else None
                if which == "service" and svc and svc.shared:
                    p = self.comfy.log_path
                else:
                    p = PLUGINS_DIR / plugin / "run" / f"{which}.log"
            else:
                return 400, "text/plain; charset=utf-8", "参数不对：plugin=<id>&file=setup|service|background".encode()
            return 200, "text/plain; charset=utf-8", tail_lines(p, n).encode()
        if u.path == "/state":
            return 200, "application/json", json.dumps(self.state_view(), ensure_ascii=False).encode()
        return 404, "text/plain; charset=utf-8", "没有这个地址".encode()

    def state_view(self):
        with self.lock:
            workers = list(self.workers.values())
        services = []
        for w in workers:
            svc = w.svc
            if svc is None:
                continue
            services.append({
                "plugin": svc.plugin, "name": svc.cfg["name"], "version": svc.cfg["version"],
                "variant": svc.cfg["variant"], "nonce": svc.nonce, "package": svc.cfg["package"],
                "phase": svc.phase, "step": svc.rep.last_step if svc.rep else "", "error": svc.error,
                "port": svc.port, "pid": (self.comfy.snapshot or {}).get("pid") if svc.shared else svc.pid,
                "setup_running": svc.setup is not None,
                "background_pid": svc.bg["pid"] if svc.bg else None,
                "started_at": svc.started_at, "ready_at": svc.ready_at,
                "restarts": len(self.comfy.restarts if svc.shared else svc.restarts),
                "live_sig": svc.live_sig, "static_version": svc.static_version,
            })
        return {"agent_version": self.version, "pid": os.getpid(), "started_at": self.started_at,
                "session": self.session, "gpu": self.gpu, "vram_gb": self.vram, "services": services}

    # ---- lifetime

    def revoke(self, where):
        if not self.revoked:
            log(f"token revoked ({where}): stopping every service")
        self.revoked = True
        self.exit_event.set()

    def request_stop(self):
        log("stop requested by the panel: stopping every service")
        self.stop_requested = True
        self.exit_event.set()

    def takeover(self):
        """Older agents (also of the old layout) must not run beside this one."""
        pids = find_processes(AGENT_NEEDLES)
        if not pids:
            return
        log(f"stopping older agents: {pids}")
        for sig, wait in ((signal.SIGTERM, 10), (signal.SIGKILL, 5)):
            for pid in pids:
                try:
                    os.kill(pid, sig)
                except OSError:
                    pass
            end = time.monotonic() + wait
            while time.monotonic() < end and any(proc_alive(p) for p in pids):
                time.sleep(0.2)
            if not any(proc_alive(p) for p in pids):
                return

    def on_sigterm(self, signum, frame):
        # replaced by a newer agent: services keep running for it to adopt; our downloads stop
        log("SIGTERM: exiting, services keep running")
        cg.kill_children()
        os._exit(0)

    def shutdown(self):
        self.exiting = True
        with self.lock:
            workers = list(self.workers.values())
        for w in workers:
            w.want(None)
        deadline = time.time() + 120
        for w in workers:
            if w.is_alive():
                w.join(max(0.1, deadline - time.time()))
        for w in workers:  # a worker that did not finish in time
            svc = w.svc
            if svc is not None:
                for pgid in (svc.setup or {}).get("pgid"), svc.pgid, (svc.bg or {}).get("pgid"):
                    if pgid:
                        kill_group(pgid, 5)
        self.comfy.shutdown()
        cg.kill_children()
        try:
            STATE_FILE.unlink()
        except OSError:
            pass
        if not self.revoked:
            self.sender.drain(5)  # the "stopped" reports
        log("agent stopped")

    async def main_async(self):
        task = asyncio.create_task(tunnel(self))
        while not self.exit_event.is_set():
            await asyncio.sleep(0.5)
        task.cancel()
        try:
            await task
        except BaseException:
            pass

    def run(self):
        signal.signal(signal.SIGTERM, self.on_sigterm)
        self.takeover()
        self.gpu, self.vram = detect_gpu()
        self.adopt()
        self.sender.start()
        self.comfy.start()
        with self.lock:
            workers = list(self.workers.values())
        for w in workers:
            w.start()
        try:
            asyncio.run(self.main_async())
        except KeyboardInterrupt:
            pass
        self.shutdown()


# ---------------------------------------------------------------- tunnel

async def serve(agent, ws, http):
    """One WebSocket connection to the panel: requests to the plugins' services, control."""
    import aiohttp

    loop = asyncio.get_running_loop()
    out = asyncio.Queue(maxsize=256)
    streams, tasks = {}, {}

    async def emit(kind, sid, payload=b""):
        await out.put(bytes([kind]) + sid.to_bytes(4, "big") + payload)

    async def sender():
        while True:
            await ws.send_bytes(await out.get())

    async def read_body(q):
        chunks = []
        while True:
            c = await q.get()
            if c is None:
                return b"".join(chunks)
            chunks.append(c)

    async def do_http(sid, head, q):
        try:
            body = await read_body(q)
            target = head.get("t")
            if target == "_agent":
                status, ctype, data = await loop.run_in_executor(None, agent.agent_request,
                                                                 head.get("m") or "GET", head.get("p") or "/")
                hdrs = [["Content-Type", ctype], ["Cache-Control", "no-store"]]
                await emit(R_HEAD, sid, json.dumps({"s": status, "h": hdrs}).encode())
                for i in range(0, len(data), BODY_CHUNK):
                    await emit(R_BODY, sid, data[i:i + BODY_CHUNK])
                await emit(R_END, sid)
                return
            port = agent.service_port(target)
            if not port:
                await emit(R_ERR, sid, json.dumps({"e": NOT_RUNNING}, ensure_ascii=False).encode())
                return
            # only the client's own Accept-Encoding: bodies are passed through still encoded
            async with http.request(head["m"], f"http://127.0.0.1:{port}{head['p']}", headers=head.get("h") or [],
                                    data=body or None, allow_redirects=False,
                                    skip_auto_headers=("Accept-Encoding",)) as r:
                hdrs = [[k.decode("latin-1"), v.decode("latin-1")] for k, v in r.raw_headers]
                await emit(R_HEAD, sid, json.dumps({"s": r.status, "h": hdrs}).encode())
                async for chunk in r.content.iter_chunked(BODY_CHUNK):
                    await emit(R_BODY, sid, chunk)
            await emit(R_END, sid)
        except asyncio.CancelledError:
            raise
        except Exception as e:
            await emit(R_ERR, sid, json.dumps({"e": f"{type(e).__name__}: {e}"}, ensure_ascii=False).encode())
        finally:
            streams.pop(sid, None)
            tasks.pop(sid, None)

    async def do_ws(sid, head, q):
        opened = False
        try:
            port = agent.service_port(head.get("t"))
            if not port:
                await emit(R_WS_OPENED, sid, json.dumps({"ok": False, "e": NOT_RUNNING}, ensure_ascii=False).encode())
                return
            async with http.ws_connect(f"ws://127.0.0.1:{port}{head['p']}", max_msg_size=0, compress=0) as cws:
                opened = True
                await emit(R_WS_OPENED, sid, b'{"ok":true}')

                async def pump_in():
                    while True:
                        m = await q.get()
                        if m is None:
                            await cws.close()
                            return
                        kind, data = m
                        if kind == T_WS_TEXT:
                            await cws.send_str(data.decode("utf-8", "replace"))
                        else:
                            await cws.send_bytes(data)

                pin = asyncio.create_task(pump_in())
                try:
                    async for msg in cws:
                        if msg.type == aiohttp.WSMsgType.TEXT:
                            await emit(R_WS_TEXT, sid, msg.data.encode())
                        elif msg.type == aiohttp.WSMsgType.BINARY:
                            await emit(R_WS_BIN, sid, msg.data)
                        else:
                            break
                finally:
                    pin.cancel()
            await emit(R_WS_CLOSE, sid)
        except asyncio.CancelledError:
            raise
        except Exception as e:
            if opened:
                await emit(R_WS_CLOSE, sid)
            else:
                await emit(R_WS_OPENED, sid, json.dumps({"ok": False, "e": str(e)}, ensure_ascii=False).encode())
        finally:
            streams.pop(sid, None)
            tasks.pop(sid, None)

    send_task = asyncio.create_task(sender())
    await emit(R_CTRL, 0, json.dumps(agent.hello(), ensure_ascii=False).encode())  # first message: hello
    try:
        async for msg in ws:
            if msg.type != aiohttp.WSMsgType.BINARY:
                if msg.type in (aiohttp.WSMsgType.CLOSE, aiohttp.WSMsgType.CLOSED, aiohttp.WSMsgType.ERROR):
                    break
                continue
            d = msg.data
            if len(d) < 5:
                continue
            kind, sid, p = d[0], int.from_bytes(d[1:5], "big"), d[5:]
            if kind == T_CTRL:
                try:
                    agent.control(json.loads(p))
                except Exception as e:
                    log(f"control message failed: {e!r}")
                continue
            q = streams.get(sid)
            if kind in (T_HTTP_REQ, T_WS_OPEN):
                try:
                    head = json.loads(p)
                    if not isinstance(head, dict):
                        raise ValueError("head is not an object")
                except ValueError as e:
                    if kind == T_HTTP_REQ:
                        await emit(R_ERR, sid, json.dumps({"e": f"bad request head: {e}"}).encode())
                    else:
                        await emit(R_WS_OPENED, sid, json.dumps({"ok": False, "e": f"bad head: {e}"}).encode())
                    continue
                q = asyncio.Queue()
                streams[sid] = q
                handler = do_http if kind == T_HTTP_REQ else do_ws
                tasks[sid] = asyncio.create_task(handler(sid, head, q))
            elif kind == T_HTTP_BODY and q is not None:
                q.put_nowait(p)
            elif kind in (T_HTTP_END, T_WS_CLOSE) and q is not None:
                q.put_nowait(None)
            elif kind in (T_WS_TEXT, T_WS_BIN) and q is not None:
                q.put_nowait((kind, p))
            elif kind == T_CANCEL:
                t = tasks.pop(sid, None)
                if t is not None:
                    t.cancel()
                streams.pop(sid, None)
            elif kind == T_STOP:
                agent.request_stop()
                break
    finally:
        for t in list(tasks.values()):
            t.cancel()
        send_task.cancel()


async def tunnel(agent):
    import aiohttp

    backoff = 1
    timeout = aiohttp.ClientTimeout(total=None, sock_connect=30)
    async with aiohttp.ClientSession(auto_decompress=False, timeout=timeout) as http:
        while not agent.exit_event.is_set():
            try:
                async with http.ws_connect(agent.panel.ws_url(),
                                           headers={"Authorization": "Bearer " + agent.panel.token, "User-Agent": UA},
                                           heartbeat=20, max_msg_size=0, compress=0) as ws:
                    backoff = 1
                    log("tunnel connected")
                    await serve(agent, ws, http)
                    log("tunnel closed")
            except aiohttp.WSServerHandshakeError as e:
                if e.status in (401, 403, 410):
                    agent.revoke("tunnel")
                    break
                log(f"tunnel handshake failed: HTTP {e.status}")
            except asyncio.CancelledError:
                raise
            except Exception as e:
                log(f"tunnel error: {e!r}")
            if not agent.exit_event.is_set():
                await asyncio.sleep(backoff)
                backoff = min(backoff * 2, 30)


def ensure_aiohttp():
    try:
        import aiohttp  # noqa: F401
        return
    except ImportError:
        pass
    log("aiohttp is missing: installing it")
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", "aiohttp"],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def main():
    raw = os.environ.pop("CG_AGENT", "")  # the token must not reach the plugins' scripts
    try:
        cfg = json.loads(raw)
        if not cfg.get("url") or not cfg.get("token"):
            raise ValueError("url and token are required")
    except (ValueError, AttributeError) as e:
        print(f"CG_AGENT is missing or invalid: {e}", file=sys.stderr)
        return 2
    setup_log()
    log(f"agent {cfg.get('version') or '?'} starting (pid {os.getpid()}, session {cfg.get('session') or '?'})")
    ensure_aiohttp()
    Agent(cfg).run()
    os._exit(0)  # leftover executor threads must not keep the process


if __name__ == "__main__":
    sys.exit(main())
