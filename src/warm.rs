//! Keeping the GPU of a held machine at work (`src/gpu_warm.py`, which runs on the machine).
//!
//! The panel writes the program to the machine, starts it detached and, with every keep-alive
//! round, keeps it in step with the `gpu_warm` task setting. The program tells what happens to it
//! through a file of event lines; `control_code` collects that file and prints the lines, and
//! `reports` turns what the code printed into lines of the panel's log.

/// The program that runs on the machine.
pub const GPU_WARM_PY: &str = include_str!("gpu_warm.py");

/// Python for `colab exec`: start, stop or leave alone the program on the machine as `enabled`
/// says, then print the lines that the program has written since the last time. Nothing stays in
/// the notebook's namespace and nothing raises. A machine without `nvidia-smi` is left alone.
pub fn control_code(enabled: bool) -> String {
    let flag = if enabled { "True" } else { "False" };
    let script = if enabled { serde_json::to_string(GPU_WARM_PY).unwrap() } else { "None".to_string() };
    format!(
        r#"def _colab_grabber_gpu_warm():
    import os, shutil, signal, subprocess, sys, tempfile, time
    if shutil.which('nvidia-smi') is None:
        return
    root = '/content/cg'
    lib = root + '/lib'
    path = lib + '/gpu_warm.py'
    off = root + '/gpu-warm.off'
    events = root + '/gpu-warm.events'
    enabled = {flag}
    script = {script}
    def supervisors():
        found = []
        try:
            names = os.listdir('/proc')
        except Exception:
            return found
        for n in names:
            if not n.isdigit() or int(n) == os.getpid():
                continue
            try:
                with open('/proc/' + n + '/cmdline', 'rb') as f:
                    args = f.read().split(b'\0')
            except Exception:
                continue
            if b'--work' in args:
                continue
            if any(a.endswith(b'gpu_warm.py') for a in args):
                found.append(int(n))
        return found
    def stop(pids):
        for p in pids:
            try:
                os.kill(p, signal.SIGTERM)
            except Exception:
                pass
    try:
        running = supervisors()
        if not enabled:
            try:
                os.makedirs(root, exist_ok=True)
                open(off, 'w').close()
            except Exception:
                pass
            stop(running)
            if running:
                print('GPU_WARM_STOPPED')
        else:
            try:
                os.unlink(off)
            except Exception:
                pass
            try:
                with open(path, 'r', encoding='utf-8') as f:
                    current = f.read()
            except Exception:
                current = None
            if current != script:
                stop(running)
                deadline = time.monotonic() + 8
                while time.monotonic() < deadline and set(running) & set(supervisors()):
                    time.sleep(0.5)
                running = []
                os.makedirs(lib, exist_ok=True)
                with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=lib, delete=False) as f:
                    f.write(script)
                os.replace(f.name, path)
            if not running:
                with open(root + '/gpu-warm.log', 'ab') as log:
                    proc = subprocess.Popen([sys.executable, '-I', '-u', path],
                                            cwd=root, stdin=subprocess.DEVNULL, stdout=log,
                                            stderr=subprocess.STDOUT, start_new_session=True)
                print('GPU_WARM_STARTED', proc.pid)
    except Exception:
        pass
    try:
        os.replace(events, events + '.read')
        with open(events + '.read', 'r', encoding='utf-8', errors='replace') as f:
            lines = f.read().splitlines()
        os.unlink(events + '.read')
        for line in lines[-10:]:
            print('GPU_WARM_EVENT', line[:200])
    except Exception:
        pass
_colab_grabber_gpu_warm()
del _colab_grabber_gpu_warm
"#
    )
}

/// The log lines (level, text) for what `control_code` printed. `arrival` is the start right
/// after the grab; otherwise it is a keep-alive round.
pub fn reports(name: &str, stdout: &str, arrival: bool) -> Vec<(&'static str, String)> {
    let mut out = Vec::new();
    for line in stdout.lines() {
        let line = line.trim();
        if line.starts_with("GPU_WARM_STARTED") {
            out.push(if arrival {
                (
                    "info",
                    format!("{name} 已启动显卡占用：空闲时每 2–4 分钟用 Qwen3-0.6B 让显卡算 15 秒左右，有别的程序用显卡时暂停（日志：/content/cg/gpu-warm.log）"),
                )
            } else {
                ("info", format!("{name} 的显卡占用已重新启动"))
            });
        } else if line == "GPU_WARM_STOPPED" {
            out.push(("info", format!("{name} 的显卡占用已关闭")));
        } else if let Some(event) = line.strip_prefix("GPU_WARM_EVENT ") {
            let event = event.trim();
            if event == "ready" {
                out.push(("info", format!("{name}：显卡占用第一次运行完成（模型已下载）")));
            } else if event == "paused" {
                out.push(("info", format!("{name}：有别的程序在用显卡，显卡占用暂停")));
            } else if event == "resumed" {
                out.push(("info", format!("{name}：显卡空闲了，显卡占用继续")));
            } else if let Some(reason) = event.strip_prefix("failed ") {
                let reason: String = reason.chars().filter(|c| !c.is_control()).take(150).collect();
                out.push(("warn", format!("{name}：显卡占用没能运行：{reason}（日志：/content/cg/gpu-warm.log）")));
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_enabled_code_carries_the_program_and_starts_it_detached() {
        let code = control_code(true);
        assert!(code.contains("enabled = True") && !code.contains("enabled = true"));
        assert!(code.contains("start_new_session=True"));
        assert!(code.contains("gpu-warm.off"));
        assert!(code.contains("GPU_WARM_STARTED"));
        assert!(code.contains("gpu_warm.py"));
        assert!(code.contains(&serde_json::to_string(GPU_WARM_PY).unwrap()));
    }

    #[test]
    fn the_disabled_code_only_stops() {
        let code = control_code(false);
        assert!(code.contains("enabled = False"));
        assert!(code.contains("GPU_WARM_STOPPED"));
        assert!(code.contains("gpu-warm.off"));
        assert!(!code.contains(&serde_json::to_string(GPU_WARM_PY).unwrap()));
    }

    #[test]
    fn every_marker_has_its_log_line() {
        let start = reports("l4", "colab-grabber keepalive\nGPU_WARM_STARTED 77\n", true);
        assert_eq!(start.len(), 1);
        assert_eq!(start[0].0, "info");
        assert!(start[0].1.contains("l4 已启动显卡占用") && start[0].1.contains("Qwen3-0.6B"));
        assert_eq!(reports("l4", "GPU_WARM_STARTED 77", false), vec![("info", "l4 的显卡占用已重新启动".to_string())]);
        assert_eq!(reports("l4", "GPU_WARM_STOPPED", false), vec![("info", "l4 的显卡占用已关闭".to_string())]);
        assert_eq!(
            reports("l4", "GPU_WARM_EVENT ready", false),
            vec![("info", "l4：显卡占用第一次运行完成（模型已下载）".to_string())]
        );
        assert_eq!(
            reports("l4", "GPU_WARM_EVENT paused", false),
            vec![("info", "l4：有别的程序在用显卡，显卡占用暂停".to_string())]
        );
        assert_eq!(
            reports("l4", "GPU_WARM_EVENT resumed", false),
            vec![("info", "l4：显卡空闲了，显卡占用继续".to_string())]
        );
        let failed = reports("l4", "GPU_WARM_EVENT failed no cuda", false);
        assert_eq!(failed[0].0, "warn");
        assert!(failed[0].1.contains("没能运行：no cuda（"));
    }

    #[test]
    fn a_failed_reason_is_cleaned_and_cut() {
        let long = format!("GPU_WARM_EVENT failed a\u{1b}[31mb{}", "x".repeat(300));
        let out = reports("l4", &long, false);
        let text = &out[0].1;
        assert!(!text.contains('\u{1b}'));
        assert!(text.contains("没能运行：a[31mb"));
        assert_eq!(text.matches('x').count(), 150 - "a[31mb".chars().count());
    }

    #[test]
    fn unknown_lines_give_nothing() {
        assert!(reports("l4", "colab-grabber keepalive\nGPU_WARM_EVENT dancing\nGPU_WARM_OTHER\nhello", false).is_empty());
        assert!(reports("l4", "", true).is_empty());
    }
}
