"""llama-chat start: build llama-server's command line and exec it (so the agent's signals reach it).
`python3 start.py --dry-run [--run DIR] [--settings FILE] [--port N]` prints the command only."""
import argparse
import json
import os
import posixpath
import shlex
import sys

import cg


def load(run_dir, name):
    try:
        with open(posixpath.join(run_dir, name), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        sys.stderr.write(f"::error::找不到 {name}：先重新部署（setup 没有成功跑完）\n")
        sys.exit(1)


def number(value):
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return 0


def command(llama, model, s, port):
    cmd = [llama["bin"], "-m", model["model"]]
    if model.get("mmproj"):
        cmd += ["--mmproj", model["mmproj"]]
    cmd += ["--host", "127.0.0.1", "--port", str(port), "--alias", model["alias"]]
    if number(s.get("context")) > 0:
        cmd += ["-c", str(number(s.get("context")))]
    if number(s.get("parallel")) > 0:
        cmd += ["-np", str(number(s.get("parallel")))]
    cmd += ["--jinja", "--no-webui"]
    extra = str(s.get("extra_args") or "").strip()
    if extra:
        cmd += shlex.split(extra)  # last: the user's own flags win
    return cmd


def environment(llama):
    env = dict(os.environ)
    env["CUDA_CACHE_MAXSIZE"] = "4294967296"  # JIT cache of the official build
    paths = [llama["lib"]] if llama.get("lib") else []
    if env.get("LD_LIBRARY_PATH"):
        paths.append(env["LD_LIBRARY_PATH"])
    if not llama.get("lib") and os.path.isdir("/usr/local/cuda/lib64"):
        paths.append("/usr/local/cuda/lib64")  # a compiled build uses the image's CUDA libraries
    if paths:
        env["LD_LIBRARY_PATH"] = ":".join(paths)
    return env


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="只打印命令")
    ap.add_argument("--run", help="（演示用）代替 $CG_RUN")
    ap.add_argument("--settings", help="（演示用）代替 $CG_SETTINGS")
    ap.add_argument("--port", help="（演示用）代替 $CG_PORT")
    args = ap.parse_args()
    if args.settings:
        os.environ["CG_SETTINGS"] = args.settings
    run_dir = args.run or os.environ.get("CG_RUN") or ""
    port = args.port or os.environ.get("CG_PORT") or ""
    if not port:
        sys.stderr.write("::error::缺少 CG_PORT\n")
        sys.exit(1)
    llama, model = load(run_dir, "llama.json"), load(run_dir, "model.json")
    cmd = command(llama, model, cg.settings(), port)
    env = environment(llama)
    if args.dry_run:
        print("LD_LIBRARY_PATH=" + env.get("LD_LIBRARY_PATH", "") + " CUDA_CACHE_MAXSIZE=" + env["CUDA_CACHE_MAXSIZE"])
        print(" ".join(shlex.quote(c) for c in cmd))
        return
    os.execvpe(cmd[0], cmd, env)


if __name__ == "__main__":
    main()
