"""llama-chat setup: get a llama-server for this GPU (restore the panel's build, compile, or the
official release as a fallback) and download the GGUF model and the optional mmproj.
Safe to run again. `python3 setup.py --dry-run --cc 8.9 --settings s.json --work /tmp/w` prints the
plan and runs nothing (see the options below)."""
import argparse
import json
import os
import posixpath
import re
import shlex
import shutil
import subprocess
import sys
import tarfile
import threading
import urllib.error
import urllib.parse
import urllib.request

import cg

DEFAULT_TAG = "b13171"
DEFAULT_REPO = "https://github.com/ggml-org/llama.cpp"
SPLIT = re.compile(r"-(\d{5})-of-(\d{5})\.gguf$", re.I)
UA = {"User-Agent": "colab-grabber-agent"}
GB = 1 << 30


class Fail(Exception):
    """A deployment error with a message for the user."""


# ---------------------------------------------------------------- links

def normalize(url):
    """A HuggingFace /blob/ link becomes /resolve/; ?download=true is dropped."""
    u = urllib.parse.urlsplit(url.strip())
    path = u.path
    if (u.hostname or "").lower() == "huggingface.co":
        path = path.replace("/blob/", "/resolve/", 1)
    query = [(k, v) for k, v in urllib.parse.parse_qsl(u.query, keep_blank_values=True) if k != "download"]
    return urllib.parse.urlunsplit((u.scheme, u.netloc, path, urllib.parse.urlencode(query), ""))


def split_parts(url):
    """[url] or, for -00001-of-0000N.gguf, the N urls of the parts."""
    u = urllib.parse.urlsplit(url)
    m = SPLIT.search(u.path)
    if not m or int(m.group(1)) != 1:
        return [url]
    n = int(m.group(2))
    out = []
    for i in range(1, n + 1):
        p = u.path[:m.start()] + "-%05d-of-%05d.gguf" % (i, n)
        out.append(urllib.parse.urlunsplit((u.scheme, u.netloc, p, u.query, "")))
    return out


def file_name(url):
    return urllib.parse.unquote(posixpath.basename(urllib.parse.urlsplit(url).path))


def alias_of(name, first_file):
    if name:
        return name
    stem = first_file[:-5] if first_file.lower().endswith(".gguf") else first_file
    return re.sub(r"-\d{5}-of-\d{5}$", "", stem)


def hf_headers(url, token):
    if token and (urllib.parse.urlsplit(url).hostname or "").lower() == "huggingface.co":
        return {"Authorization": "Bearer " + token}
    return {}


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def probe(url, token):
    """(size, first 4 bytes) of a remote file; Fail with a Chinese message otherwise."""
    cur = url
    origin = urllib.parse.urlsplit(url).netloc
    opener = urllib.request.build_opener(_NoRedirect)
    for _ in range(10):
        h = dict(UA, Range="bytes=0-3")
        if urllib.parse.urlsplit(cur).netloc == origin:  # credentials stay on the first host
            h.update(hf_headers(cur, token))
        try:
            with opener.open(urllib.request.Request(cur, headers=h), timeout=60) as r:
                magic = r.read(4)
                cr = r.headers.get("Content-Range") or ""
                m = re.search(r"/(\d+)$", cr)
                size = int(m.group(1)) if m else int(r.headers.get("Content-Length") or 0)
                return size, magic
        except urllib.error.HTTPError as e:
            loc = e.headers.get("Location") if e.headers else None
            e.close()
            if e.code in (301, 302, 303, 307, 308) and loc:
                cur = urllib.parse.urljoin(cur, loc)
                continue
            if e.code in (401, 403) and (urllib.parse.urlsplit(url).hostname or "").lower() == "huggingface.co":
                raise Fail("这个模型要先在 HuggingFace 上同意使用条款，并在「插件」页填好 HuggingFace 令牌") from None
            raise Fail(f"模型链接打不开（HTTP {e.code}）：{url}") from None
        except (urllib.error.URLError, OSError) as e:
            raise Fail(f"模型链接打不开（{e}）：{url}") from None
    raise Fail(f"模型链接打不开（重定向太多）：{url}")


# ---------------------------------------------------------------- plan

def plan_model(s, work):
    """The files to download, from the settings."""
    model_url = normalize(str(s.get("model_url") or ""))
    if not model_url:
        raise Fail("还没有填模型链接：到「插件」页的设置里填好再部署")
    mm_url = normalize(str(s.get("mmproj_url") or "")) if str(s.get("mmproj_url") or "").strip() else ""
    files = []
    for u in split_parts(model_url):
        files.append({"url": u, "dst": posixpath.join(work, "models", file_name(u)), "kind": "model"})
    if mm_url:
        files.append({"url": mm_url, "dst": posixpath.join(work, "models", file_name(mm_url)), "kind": "mmproj"})
    first = files[0]["dst"]
    mm = files[-1]["dst"] if mm_url else None
    return files, {"model": first, "mmproj": mm, "alias": alias_of(str(s.get("model_name") or "").strip(),
                                                                    posixpath.basename(first))}


def make_key(tag, cc, cuda, glibc):
    return f"{tag}-sm{cc}-cu{cuda}-glibc{glibc}"


def pick_arch(cc, nvcc_ver):
    if int(cc) == 120 and nvcc_ver >= (12, 8):
        return "120a-real"
    return f"{cc}-real"


def cmake_configure(arch):
    return ["cmake", "-S", ".", "-B", "build", "-DCMAKE_BUILD_TYPE=Release", "-DGGML_CUDA=ON",
            f"-DCMAKE_CUDA_ARCHITECTURES={arch}", "-DGGML_NATIVE=OFF", "-DGGML_AVX2=ON", "-DGGML_FMA=ON",
            "-DGGML_F16C=ON", "-DBUILD_SHARED_LIBS=OFF", "-DLLAMA_BUILD_TESTS=OFF", "-DLLAMA_BUILD_EXAMPLES=OFF",
            "-DLLAMA_BUILD_SERVER=ON"]


def cmake_build(jobs):
    return ["cmake", "--build", "build", "--config", "Release", "-j", str(jobs), "--target", "llama-server"]


def release_urls(repo, tag):
    base = f"{repo}/releases/download/{tag}"
    return (f"{base}/llama-{tag}-bin-ubuntu-cuda-12.8-x64.tar.gz",
            f"{base}/cudart-llama-{tag}-bin-ubuntu-cuda-12.8-x64.tar.gz")


# ---------------------------------------------------------------- machine facts

def read_cc():
    out = cg.run(["nvidia-smi", "--query-gpu=compute_cap", "--format=csv,noheader"], "读取显卡信息", timeout=60)
    first = out.strip().splitlines()[0].strip()
    return parse_cc(first)


def parse_cc(text):
    m = re.match(r"^(\d+)\.(\d+)$", str(text).strip())
    if not m:
        raise Fail(f"认不出显卡的计算能力：{text}")
    return m.group(1) + m.group(2)


def find_nvcc():
    path = shutil.which("nvcc")
    if path:
        return path
    return "/usr/local/cuda/bin/nvcc" if os.path.isfile("/usr/local/cuda/bin/nvcc") else None


def nvcc_version(nvcc):
    out = subprocess.run([nvcc, "--version"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True).stdout
    m = re.search(r"release (\d+)\.(\d+)", out)
    return (int(m.group(1)), int(m.group(2))) if m else None


def glibc_version():
    try:
        out = subprocess.run(["ldd", "--version"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True).stdout
        m = re.search(r"(\d+\.\d+)\s*$", out.splitlines()[0])
        return m.group(1) if m else "unknown"
    except (OSError, IndexError):
        return "unknown"


# ---------------------------------------------------------------- model download

class Tracker:
    """Log a line every 10 % while the model downloads next to the compile."""

    def __init__(self, total):
        self.total, self.done, self.last = total, {}, -1
        self.lock = threading.Lock()

    def report(self, key):
        def f(done, size=None):
            with self.lock:
                self.done[key] = done
                got = sum(self.done.values())
                pct = int(got * 100 / self.total) if self.total else 0
                if pct // 10 > self.last // 10:
                    self.last = pct
                    cg.log(f"模型已下载 {pct // 10 * 10}%（{got / GB:.1f} / {self.total / GB:.1f} GB）")
        return f


def download_files(files, sizes, token, quiet):
    tr = Tracker(sum(sizes.values()))
    for f in files:
        kw = {"headers": hf_headers(f["url"], token), "size": sizes.get(f["url"]) or None}
        if quiet:
            kw["on_progress"] = tr.report(f["dst"])
        cg.download(f["url"], f["dst"], name=posixpath.basename(f["dst"]), **kw)
        with open(f["dst"], "rb") as fh:
            if fh.read(4) != b"GGUF":
                os.unlink(f["dst"])
                raise Fail(f"下载的不是 GGUF 文件：链接对吗？（{posixpath.basename(f['dst'])}）")


def clean_models(work, files):
    keep = {f["dst"] for f in files}
    folder = posixpath.join(work, "models")
    if not os.path.isdir(folder):
        return
    for n in os.listdir(folder):
        p = posixpath.join(folder, n)
        if n.lower().endswith(".gguf") and p not in keep:
            os.unlink(p)
            cg.log(f"已删除不再用的模型文件 {n}")


# ---------------------------------------------------------------- llama-server

def runs(binary, lib=None):
    env = dict(os.environ)
    if lib:
        env["LD_LIBRARY_PATH"] = lib + ":" + env.get("LD_LIBRARY_PATH", "")
    try:
        return subprocess.run([binary, "--version"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                              env=env, timeout=120).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def safe_extract(tar_path, dest):
    with tarfile.open(tar_path) as t:
        for m in t.getmembers():
            target = os.path.realpath(os.path.join(dest, m.name))
            if not target.startswith(os.path.realpath(dest) + os.sep) and target != os.path.realpath(dest):
                raise Fail(f"压缩包里有不安全的路径：{m.name}")
        t.extractall(dest)


def compile_llama(ctx):
    """Compile llama-server for this GPU only; returns the path of the installed binary."""
    work, tag, repo, key = ctx["work"], ctx["tag"], ctx["repo"], ctx["key"]
    src_tar = posixpath.join(work, "tmp", f"llama.cpp-{tag}.tar.gz")
    cg.download(f"{repo}/archive/refs/tags/{tag}.tar.gz", src_tar, name="llama.cpp 源码")
    src_root = posixpath.join(work, "src")
    shutil.rmtree(src_root, ignore_errors=True)
    os.makedirs(src_root, exist_ok=True)
    safe_extract(src_tar, src_root)
    src = posixpath.join(src_root, f"llama.cpp-{tag}")
    if not os.path.isdir(src):
        dirs = [d for d in os.listdir(src_root) if os.path.isdir(posixpath.join(src_root, d))]
        if not dirs:
            raise Fail("llama.cpp 源码解压后是空的")
        src = posixpath.join(src_root, dirs[0])
    log_path = posixpath.join(ctx["run"], "build.log")
    env = dict(os.environ)
    nvcc = ctx["nvcc"]
    env["PATH"] = posixpath.dirname(nvcc) + ":" + env.get("PATH", "")
    env.setdefault("CUDACXX", nvcc)

    def stream(cmd, what, progress):
        tail = []
        with open(log_path, "a", encoding="utf-8", errors="replace") as lg:
            lg.write("$ " + " ".join(cmd) + "\n")
            p = subprocess.Popen(cmd, cwd=src, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                 text=True, errors="replace")
            last = -1
            for line in p.stdout:
                lg.write(line)
                tail.append(line)
                del tail[:-40]
                m = re.match(r"^\[\s*(\d+)%\]", line) if progress else None
                if m and int(m.group(1)) != last:
                    last = int(m.group(1))
                    cg.progress(last)
            p.wait()
        if p.returncode != 0:
            raise Fail(f"{what}失败：\n" + "".join(tail)[-1500:])

    arch = ctx["arch"]
    try:
        stream(cmake_configure(arch), "编译配置（cmake）", False)
    except Fail as e:
        if "Unsupported gpu architecture" not in str(e):
            raise
        out = subprocess.run([nvcc, "--list-gpu-arch"], stdout=subprocess.PIPE, text=True).stdout
        found = sorted(int(x) for x in re.findall(r"compute_(\d+)", out))
        if not found:
            raise
        arch = f"{found[-1]}-virtual"
        cg.warn(f"nvcc 不认 {ctx['arch']}，改用 {arch}（驱动在第一次用时再编译）")
        shutil.rmtree(posixpath.join(src, "build"), ignore_errors=True)
        stream(cmake_configure(arch), "编译配置（cmake）", False)
    stream(cmake_build(ctx["jobs"]), "编译 llama.cpp", True)
    built = posixpath.join(src, "build", "bin", "llama-server")
    if not runs(built):
        raise Fail("编好的 llama-server 跑不起来（--version 失败）")
    # pack, then move into the synced folder in one step
    os.makedirs(ctx["cache"], exist_ok=True)
    tmp_tar = posixpath.join(work, "tmp", key + ".tar.gz")
    with tarfile.open(tmp_tar, "w:gz") as t:
        t.add(built, arcname="llama-server")
    final = posixpath.join(ctx["cache"], key + ".tar.gz")
    shutil.copyfile(tmp_tar, final + ".tmp")
    os.replace(final + ".tmp", final)
    os.unlink(tmp_tar)
    for n in os.listdir(ctx["cache"]):
        if f"-sm{ctx['cc']}-" in n and n != key + ".tar.gz" and n.endswith(".tar.gz"):
            os.unlink(posixpath.join(ctx["cache"], n))
            cg.log(f"已删除旧版本的编译结果 {n}")
    dest = posixpath.dirname(ctx["bin"])
    os.makedirs(dest, exist_ok=True)
    shutil.copyfile(built, ctx["bin"])
    os.chmod(ctx["bin"], 0o755)
    shutil.rmtree(src_root, ignore_errors=True)
    return ctx["bin"]


def install_release(ctx, why):
    """Fallback: the official CUDA 12.8 build plus its cudart archive. Returns (binary, lib)."""
    cg.warn("编译失败，改用 llama.cpp 官方编译好的版本（T4、A100、H100 第一次回答会慢几分钟）")
    cg.log(why[-1500:])
    cg.step("下载 llama.cpp 官方版本")
    main_url, cudart_url = release_urls(ctx["repo"], ctx["tag"])
    d = posixpath.join(ctx["work"], "llama", "release-" + ctx["tag"])
    os.makedirs(d, exist_ok=True)
    for url in (main_url, cudart_url):
        tar = posixpath.join(ctx["work"], "tmp", posixpath.basename(url))
        cg.download(url, tar)
        safe_extract(tar, d)
        os.unlink(tar)
    binary, libs = None, set()
    for root, _, names in os.walk(d):
        for n in names:
            if n == "llama-server":
                binary = posixpath.join(root.replace(os.sep, "/"), n)
            if ".so" in n:
                libs.add(root.replace(os.sep, "/"))
    if not binary:
        raise Fail("官方版本里没有 llama-server\n" + why[-800:])
    os.chmod(binary, 0o755)
    libs.add(posixpath.dirname(binary))
    lib = ":".join(sorted(libs))
    env = dict(os.environ, LD_LIBRARY_PATH=lib + ":" + os.environ.get("LD_LIBRARY_PATH", ""))
    out = subprocess.run([binary, "--list-devices"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                         text=True, env=env, timeout=120).stdout
    if "CUDA" not in out:
        raise Fail("官方版本也认不到显卡：\n" + out[-800:] + "\n编译的错误：\n" + why[-800:])
    return binary, lib


def install_server(ctx, after_compile_thread):
    """Steps 3.1 to 3.3 and the fallback; returns the content of llama.json."""
    key = ctx["key"]
    local = ctx["bin"]
    if os.path.isfile(local) and runs(local):
        cg.log(f"用这台机器上已有的 llama-server（{key}）")
        return {"bin": local, "lib": None, "key": key}
    cached = posixpath.join(ctx["cache"], key + ".tar.gz")
    if os.path.isfile(cached):
        try:
            d = posixpath.dirname(local)
            shutil.rmtree(d, ignore_errors=True)
            os.makedirs(d, exist_ok=True)
            safe_extract(cached, d)
            os.chmod(local, 0o755)
            if runs(local):
                cg.log(f"用面板上编好的 llama-server（{key}）")
                return {"bin": local, "lib": None, "key": key}
        except (Fail, OSError, tarfile.TarError) as e:
            cg.warn(f"面板上编好的文件不能用，重新编译：{e}")
    after_compile_thread()
    cg.step("编译 llama.cpp（这种显卡第一次部署，大约 10～30 分钟；同时下载模型）")
    try:
        if not ctx["nvcc"]:
            raise Fail("机器上没有 nvcc（CUDA 编译器）")
        return {"bin": compile_llama(ctx), "lib": None, "key": key}
    except Exception as e:  # any compile problem: use the official build
        binary, lib = install_release(ctx, str(e))
        return {"bin": binary, "lib": lib, "key": key}


# ---------------------------------------------------------------- main

def dry_run(args, ctx, files, record):
    cc, key = ctx["cc"], ctx["key"]
    p = print
    p(f"[计划] llama.cpp 版本 {ctx['tag']}，显卡 sm{cc}，CUDA {args.cuda}，glibc {args.glibc}")
    p(f"[计划] 缓存键 key = {key}")
    p(f"[计划] 本机副本 {ctx['bin']}")
    p(f"[计划] 面板缓存 {posixpath.join(ctx['cache'], key + '.tar.gz')}")
    p(f"[计划] 源码 {ctx['repo']}/archive/refs/tags/{ctx['tag']}.tar.gz -> {posixpath.join(ctx['work'], 'src')}")
    p("[计划] cmake 配置（在源码目录里）: " + " ".join(shlex.quote(c) for c in cmake_configure(ctx["arch"])))
    p("[计划] cmake 编译: " + " ".join(shlex.quote(c) for c in cmake_build(ctx["jobs"])))
    p(f"[计划] nvcc 不认 {ctx['arch']} 时：重试一次，改用 nvcc --list-gpu-arch 里最高的 <n>-virtual")
    a, b = release_urls(ctx["repo"], ctx["tag"])
    p(f"[计划] 编译失败时的官方版本 {a}")
    p(f"[计划]                    {b}")
    for f in files:
        p(f"[计划] 下载 {f['kind']}: {f['url']} -> {f['dst']}")
    p("[计划] model.json = " + json.dumps(record, ensure_ascii=False))
    p("[计划] llama.json = " + json.dumps({"bin": ctx["bin"], "lib": None, "key": key}))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="只打印计划，不做任何事")
    ap.add_argument("--cc", help="（演示用）显卡计算能力，例如 8.9")
    ap.add_argument("--cuda", default="13.0", help="（演示用）CUDA 版本")
    ap.add_argument("--glibc", default="2.39", help="（演示用）glibc 版本")
    ap.add_argument("--settings", help="（演示用）settings.json 的路径，默认 $CG_SETTINGS")
    ap.add_argument("--work", help="（演示用）代替 $CG_WORK")
    ap.add_argument("--run", help="（演示用）代替 $CG_RUN")
    args = ap.parse_args()
    if args.settings:
        os.environ["CG_SETTINGS"] = args.settings
    s = cg.settings()
    work = (args.work or os.environ.get("CG_WORK") or "").rstrip("/")
    run_dir = (args.run or os.environ.get("CG_RUN") or "").rstrip("/")
    if not work or not run_dir:
        raise Fail("缺少 CG_WORK 或 CG_RUN")
    tag = os.environ.get("LLAMA_CPP_TAG") or DEFAULT_TAG
    repo = (os.environ.get("LLAMA_CPP_REPO") or DEFAULT_REPO).rstrip("/")
    token = os.environ.get("HF_TOKEN", "")

    cg.step("检查模型链接")
    files, record = plan_model(s, work)

    if args.dry_run:
        cc = parse_cc(args.cc or "8.9")
        cuda_ver = tuple(int(x) for x in args.cuda.split("."))
        glibc, cuda = args.glibc, args.cuda
        nvcc = "/usr/local/cuda/bin/nvcc"
    else:
        sizes = {}
        for f in files:
            size, magic = probe(f["url"], token)
            if magic != b"GGUF":
                raise Fail("下载的不是 GGUF 文件：链接对吗？")
            sizes[f["url"]] = size
        need = sum(sz for f, sz in ((f, sizes[f["url"]]) for f in files) if not cg.complete(f["dst"], sz))
        os.makedirs(work, exist_ok=True)
        free = shutil.disk_usage(work).free
        if free < need + 2 * GB:
            raise Fail(f"机器的硬盘不够：模型要 {need / GB:.1f} GB，只剩 {free / GB:.1f} GB")
        cg.step("查看显卡和编译环境")
        cc = read_cc()
        nvcc = find_nvcc()
        cuda_ver = nvcc_version(nvcc) if nvcc else None
        cuda = f"{cuda_ver[0]}.{cuda_ver[1]}" if cuda_ver else "none"
        glibc = glibc_version()
    key = make_key(tag, cc, cuda, glibc)
    ctx = {"work": work, "run": run_dir, "tag": tag, "repo": repo, "cc": cc, "key": key, "nvcc": nvcc,
           "arch": pick_arch(cc, cuda_ver or (0, 0)), "jobs": os.cpu_count() or 2,
           "cache": cg.expand_with("bin-cache", os.environ, work),
           "bin": posixpath.join(work, "llama", key, "llama-server")}
    if args.dry_run:
        dry_run(args, ctx, files, record)
        return

    os.makedirs(run_dir, exist_ok=True)
    os.makedirs(posixpath.join(work, "tmp"), exist_ok=True)
    thread, err = [None], []

    def start_download():
        # the compile takes the progress bar: the model reports by log lines
        def job():
            try:
                download_files(files, sizes, token, quiet=True)
            except Exception as e:
                err.append(e)
        t = threading.Thread(target=job, daemon=True)
        t.start()
        thread[0] = t

    llama = install_server(ctx, start_download)
    if thread[0]:
        thread[0].join()
        if err:
            raise err[0]
    else:
        total = sum(sizes.values())
        cg.step(f"下载模型（{total / GB:.1f} GB）")
        download_files(files, sizes, token, quiet=False)
    clean_models(work, files)
    with open(posixpath.join(run_dir, "model.json"), "w", encoding="utf-8") as f:
        json.dump(record, f, ensure_ascii=False)
    with open(posixpath.join(run_dir, "llama.json"), "w", encoding="utf-8") as f:
        json.dump(llama, f)
    cg.log(f"准备好了：{record['alias']}，llama-server {key}")


if __name__ == "__main__":
    try:
        main()
    except Fail as e:
        cg.error(str(e))
        sys.exit(1)
    except RuntimeError as e:
        cg.error(str(e))
        sys.exit(1)
