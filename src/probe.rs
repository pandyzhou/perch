//! A tiny monitoring agent for held machines.
//!
//! Polling through `colab exec` would queue behind whatever the kernel is
//! running (e.g. a training cell), so instead a stdlib-only Python script is
//! started on the machine as its own detached process. It samples GPU / CPU /
//! memory / disk every few seconds and POSTs to `<public_url>/api/probe` with a
//! per-machine bearer token. Releasing or losing the machine revokes the token
//! and the probe exits on the next rejected report.

use std::{collections::VecDeque, time::Duration};

use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::{
    auth, colab,
    state::{now_ms, Acct, AppState},
};

/// Samples kept per account (about 1.5 h at the default 15 s interval).
const HISTORY: usize = 360;

const PROBE_PY: &str = r#"import json, os, subprocess, time, urllib.error, urllib.request

URL = os.environ['CG_PROBE_URL']
TOKEN = os.environ['CG_PROBE_TOKEN']
SESSION = os.environ.get('CG_PROBE_SESSION', '')
interval = max(5, int(os.environ.get('CG_PROBE_INTERVAL', '15')))


def cpu_times():
    with open('/proc/stat') as f:
        vals = [int(x) for x in f.readline().split()[1:]]
    idle = vals[3] + (vals[4] if len(vals) > 4 else 0)
    return idle, sum(vals)


def memory():
    info = {}
    with open('/proc/meminfo') as f:
        for line in f:
            key, _, rest = line.partition(':')
            parts = rest.split()
            if parts:
                info[key] = int(parts[0]) * 1024
    total = info.get('MemTotal', 0)
    return total - info.get('MemAvailable', info.get('MemFree', 0)), total


def num(x):
    try:
        return float(x)
    except ValueError:
        return None


def gpus():
    try:
        out = subprocess.run(
            ['nvidia-smi',
             '--query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw',
             '--format=csv,noheader,nounits'],
            capture_output=True, text=True, timeout=10).stdout
    except Exception:
        return []
    result = []
    for line in out.strip().splitlines():
        f = [x.strip() for x in line.split(',')]
        if len(f) >= 7:
            result.append({'index': int(num(f[0]) or 0), 'name': f[1], 'util': num(f[2]),
                           'mem_used': num(f[3]), 'mem_total': num(f[4]),
                           'temp': num(f[5]), 'power': num(f[6])})
    return result


prev = cpu_times()
time.sleep(1)
failures = 0
while True:
    idle, total = cpu_times()
    d_idle, d_total = idle - prev[0], total - prev[1]
    prev = (idle, total)
    mem_used, mem_total = memory()
    st = os.statvfs('/')
    sample = {
        'session': SESSION,
        'cpu': round(100.0 * (1 - d_idle / d_total), 1) if d_total > 0 else 0.0,
        'cores': os.cpu_count(),
        'load1': round(os.getloadavg()[0], 2),
        'mem_used': mem_used,
        'mem_total': mem_total,
        'disk_used': (st.f_blocks - st.f_bfree) * st.f_frsize,
        'disk_total': st.f_blocks * st.f_frsize,
        'gpus': gpus(),
    }
    req = urllib.request.Request(
        URL, data=json.dumps(sample).encode(), method='POST',
        headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + TOKEN,
                 'User-Agent': 'colab-grabber-probe/1'})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            reply = json.loads(resp.read() or b'{}')
        failures = 0
        if reply.get('stop'):
            break
        interval = max(5, int(reply.get('interval', interval)))
    except urllib.error.HTTPError as e:
        if e.code in (401, 403, 404, 410):
            break
        failures += 1
    except Exception:
        failures += 1
    if failures > 360:
        break
    time.sleep(interval)
"#;

#[derive(Clone, Serialize, Deserialize, Default, Debug)]
#[serde(default)]
pub struct GpuSample {
    pub index: u32,
    pub name: String,
    /// percent
    pub util: Option<f64>,
    /// MiB
    pub mem_used: Option<f64>,
    /// MiB
    pub mem_total: Option<f64>,
    /// °C
    pub temp: Option<f64>,
    /// W
    pub power: Option<f64>,
}

#[derive(Clone, Serialize, Deserialize, Default, Debug)]
#[serde(default)]
pub struct ProbeSample {
    pub session: String,
    /// Receive time (panel clock), ms.
    pub ts: i64,
    /// percent
    pub cpu: Option<f64>,
    pub cores: Option<u32>,
    pub load1: Option<f64>,
    /// bytes
    pub mem_used: Option<u64>,
    pub mem_total: Option<u64>,
    pub disk_used: Option<u64>,
    pub disk_total: Option<u64>,
    pub gpus: Vec<GpuSample>,
}

#[derive(Default)]
pub struct ProbeState {
    pub token_hash: Option<String>,
    pub session: Option<String>,
    /// Monitoring a machine the panel did not create (installed by pasting code).
    pub external: bool,
    pub installed_at: Option<i64>,
    pub installing: bool,
    pub error: Option<String>,
    pub history: VecDeque<ProbeSample>,
}

/// What a tab needs to draw the monitoring card.
#[derive(Serialize)]
pub struct ProbeView {
    pub installed: bool,
    pub installing: bool,
    pub session: Option<String>,
    pub external: bool,
    pub installed_at: Option<i64>,
    pub error: Option<String>,
    pub interval_secs: u64,
    pub samples: Vec<ProbeSample>,
}

pub fn view(acct: &Acct, with_samples: bool) -> ProbeView {
    let interval_secs = acct.app.probe_config().interval_secs;
    let p = acct.rt.probe.lock().unwrap();
    ProbeView {
        installed: p.token_hash.is_some(),
        installing: p.installing,
        session: p.session.clone(),
        external: p.external,
        installed_at: p.installed_at,
        error: p.error.clone(),
        interval_secs,
        samples: if with_samples { p.history.iter().cloned().collect() } else { Vec::new() },
    }
}

fn push_state(acct: &Acct) {
    let payload = json!({ "account": acct.id(), "state": view(acct, false) });
    let _ = acct.app.events.send(("probe_state".into(), payload.to_string()));
}

/// Python run in the kernel: stop an older probe, write the script, start it detached.
fn install_code(url: &str, token: &str, interval: u64, session: &str) -> String {
    let q = |s: &str| serde_json::to_string(s).unwrap_or_default(); // a JSON string is a valid Python literal
    format!(
        r#"def _colab_grabber_probe_install():
    # wrapped in a function so nothing is left in the notebook's namespace
    import os, signal, subprocess, sys
    path = '/tmp/colab_grabber_probe.py'
    for d in os.listdir('/proc'):
        if d.isdigit() and int(d) != os.getpid():
            try:
                with open('/proc/%s/cmdline' % d, 'rb') as f:
                    if b'colab_grabber_probe.py' in f.read():
                        os.kill(int(d), signal.SIGTERM)
            except Exception:
                pass
    with open(path, 'w') as f:
        f.write({script})
    env = dict(os.environ, CG_PROBE_URL={url}, CG_PROBE_TOKEN={token},
               CG_PROBE_INTERVAL={interval}, CG_PROBE_SESSION={session})
    proc = subprocess.Popen([sys.executable, path], env=env, stdin=subprocess.DEVNULL,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    print('PROBE_STARTED', proc.pid)
_colab_grabber_probe_install()
del _colab_grabber_probe_install
"#,
        script = q(PROBE_PY),
        url = q(url),
        token = q(token),
        interval = q(&interval.to_string()),
        session = q(session),
    )
}

/// Install (or reinstall) the probe on the held machine.
pub async fn install(acct: &Acct) -> Result<String, String> {
    let held = acct.status().held.ok_or("这个账号当前没有持有的机器")?;
    let cfg = acct.app.probe_config();
    let base = cfg.public_url.trim().trim_end_matches('/').to_string();
    if base.is_empty() {
        return Err("还不知道面板的公网地址：用域名打开一次面板即可自动设置".into());
    }
    let token = auth::random_token(40);
    {
        let mut p = acct.rt.probe.lock().unwrap();
        if p.installing {
            return Err("正在安装，请稍候".into());
        }
        // accept reports right away: the probe sends its first one about a second after start
        p.installing = true;
        p.error = None;
        p.external = false;
        p.token_hash = Some(auth::sha256_hex(token.as_bytes()));
        p.session = Some(held.name.clone());
        p.installed_at = Some(now_ms());
        p.history.clear();
    }
    acct.app.persist_runtime();
    push_state(acct);

    let code = install_code(&format!("{base}/api/probe"), &token, cfg.interval_secs, &held.name);
    let args = vec!["exec".to_string(), "-s".to_string(), held.name.clone()];
    let outcome = match colab::run(acct, &args, Some(code), Duration::from_secs(120), &[], None).await {
        Ok(out) if out.ok() && out.stdout.contains("PROBE_STARTED") => Ok(()),
        Ok(out) => Err(out.summary()),
        Err(e) => Err(format!("{e:#}")),
    };
    {
        let mut p = acct.rt.probe.lock().unwrap();
        p.installing = false;
        if let Err(e) = &outcome {
            p.error = Some(e.clone());
            p.token_hash = None;
            p.session = None;
            p.installed_at = None;
        }
    }
    acct.app.persist_runtime();
    push_state(acct);
    match outcome {
        Ok(()) => {
            acct.log("info", format!("已在 {} 上安装监控探针", held.name));
            Ok("探针已安装".into())
        }
        Err(e) => {
            acct.log("warn", format!("监控探针安装失败：{e}"));
            Err(e)
        }
    }
}

/// Install in the background (right after a machine was obtained).
pub fn install_soon(acct: &Acct) {
    let acct = acct.clone();
    tokio::spawn(async move {
        let _ = install(&acct).await;
    });
}

/// Forget the probe; its token stops working and the probe exits on its next report.
pub fn clear(acct: &Acct) {
    {
        let mut p = acct.rt.probe.lock().unwrap();
        *p = ProbeState::default();
    }
    acct.app.persist_runtime();
    push_state(acct);
}

/// After a restart, refill the live history of a running probe from disk.
pub fn warm_start(acct: &Acct) {
    let session = {
        let p = acct.rt.probe.lock().unwrap();
        match (&p.session, p.history.is_empty()) {
            (Some(s), true) => s.clone(),
            _ => return,
        }
    };
    let recent = crate::metrics::load_recent(&acct.app.data_dir, acct.id(), &session, HISTORY);
    if !recent.is_empty() {
        acct.rt.probe.lock().unwrap().history = recent.into();
    }
}

/// Delete all stored monitoring data of the account (the probe keeps running).
pub fn delete_history(acct: &Acct) -> Result<(), String> {
    crate::metrics::delete(&acct.app.data_dir, acct.id()).map_err(|e| format!("删除失败：{e}"))?;
    acct.rt.probe.lock().unwrap().history.clear();
    push_state(acct);
    acct.log("info", "已删除这个账号的全部监控数据");
    Ok(())
}

/// The held machine went away: drop its probe, but keep monitoring of an external machine.
pub fn clear_unless_external(acct: &Acct) {
    if !acct.rt.probe.lock().unwrap().external {
        clear(acct);
    }
}

/// Stop monitoring (button / MCP).
pub fn stop(acct: &Acct) -> bool {
    let had = acct.rt.probe.lock().unwrap().token_hash.is_some();
    if had {
        let label = acct.rt.probe.lock().unwrap().session.clone().unwrap_or_default();
        clear(acct);
        acct.log("info", format!("已停止监控 {label}"));
    }
    had
}

/// Monitor a machine the panel did not create: register a token and return the
/// Python snippet to run on that machine (a notebook cell or `colab exec`).
pub fn register_external(acct: &Acct, label: &str) -> Result<String, String> {
    let label = label.trim();
    if !colab::valid_session_name(label) {
        return Err("名称只能包含字母、数字、-、_ 和 .，长度 1～64".into());
    }
    if acct.status().held.is_some() {
        return Err("这个账号持有面板抢到的机器，探针会装在那台机器上".into());
    }
    let cfg = acct.app.probe_config();
    let base = cfg.public_url.trim().trim_end_matches('/').to_string();
    if base.is_empty() {
        return Err("还不知道面板的公网地址：用域名打开一次面板即可自动设置".into());
    }
    let token = auth::random_token(40);
    {
        let mut p = acct.rt.probe.lock().unwrap();
        *p = ProbeState {
            token_hash: Some(auth::sha256_hex(token.as_bytes())),
            session: Some(label.to_string()),
            external: true,
            installed_at: Some(now_ms()),
            ..ProbeState::default()
        };
    }
    acct.app.persist_runtime();
    push_state(acct);
    acct.log("info", format!("已为外部机器 {label} 生成探针安装代码"));
    Ok(install_code(&format!("{base}/api/probe"), &token, cfg.interval_secs, label))
}

/// Handle a report from a probe. Returns the HTTP status and JSON reply.
pub fn report(app: &AppState, token: &str, body: &[u8]) -> (StatusCode, Value) {
    let hash = auth::sha256_hex(token.as_bytes());
    let acct = app.all_accts().into_iter().find(|a| {
        a.rt.probe
            .lock()
            .unwrap()
            .token_hash
            .as_deref()
            .map(|h| auth::ct_eq(h.as_bytes(), hash.as_bytes()))
            .unwrap_or(false)
    });
    let Some(acct) = acct else { return (StatusCode::NOT_FOUND, json!({ "stop": true })) };
    if body.len() > 64 * 1024 {
        return (StatusCode::PAYLOAD_TOO_LARGE, json!({ "error": "sample too large" }));
    }
    let Ok(mut sample) = serde_json::from_slice::<ProbeSample>(body) else {
        return (StatusCode::BAD_REQUEST, json!({ "error": "bad sample" }));
    };
    sample.ts = now_ms();
    sample.gpus.truncate(16);
    let interval = app.probe_config().interval_secs;
    {
        let mut p = acct.rt.probe.lock().unwrap();
        // a probe left over from an earlier machine must not report into this one
        if p.session.as_deref() != Some(sample.session.as_str()) {
            return (StatusCode::GONE, json!({ "stop": true }));
        }
        if p.history.back().map(|last| sample.ts - last.ts < 2000).unwrap_or(false) {
            return (StatusCode::OK, json!({ "ok": true, "interval": interval }));
        }
        p.history.push_back(sample.clone());
        while p.history.len() > HISTORY {
            p.history.pop_front();
        }
    }
    // kept on disk until the user deletes it
    if let Err(e) = crate::metrics::append(&app.data_dir, acct.id(), &sample) {
        eprintln!("failed to store probe sample: {e}");
    }
    let payload = json!({ "account": acct.id(), "sample": sample });
    let _ = app.events.send(("probe".into(), payload.to_string()));
    (StatusCode::OK, json!({ "ok": true, "interval": interval }))
}

fn avg(values: impl Iterator<Item = f64>) -> Option<f64> {
    let (sum, n) = values.fold((0.0, 0usize), |(s, n), v| (s + v, n + 1));
    (n > 0).then(|| (sum / n as f64 * 10.0).round() / 10.0)
}

/// Summary for the MCP tool: latest sample plus 5-minute averages.
pub fn summary(acct: &Acct) -> Value {
    let v = view(acct, true);
    let since = now_ms() - 5 * 60 * 1000;
    let recent: Vec<&ProbeSample> = v.samples.iter().filter(|s| s.ts >= since).collect();
    let latest = v.samples.last();
    let gb = |b: Option<u64>| b.map(|b| (b as f64 / 1_073_741_824.0 * 10.0).round() / 10.0);
    json!({
        "installed": v.installed,
        "installing": v.installing,
        "session": v.session,
        "external": v.external,
        "error": v.error,
        "interval_secs": v.interval_secs,
        "seconds_since_last_report": latest.map(|s| (now_ms() - s.ts) / 1000),
        "latest": latest.map(|s| json!({
            "cpu_percent": s.cpu,
            "cores": s.cores,
            "load1": s.load1,
            "mem_used_gb": gb(s.mem_used),
            "mem_total_gb": gb(s.mem_total),
            "disk_used_gb": gb(s.disk_used),
            "disk_total_gb": gb(s.disk_total),
            "gpus": s.gpus,
        })),
        "avg_5min": {
            "cpu_percent": avg(recent.iter().filter_map(|s| s.cpu)),
            "gpu_util_percent": avg(recent.iter().filter_map(|s| s.gpus.first().and_then(|g| g.util))),
            "samples": recent.len(),
        },
    })
}
