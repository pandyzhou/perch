//! A tiny monitoring agent for held machines.
//!
//! Polling through `colab exec` would queue behind whatever the kernel is
//! running (e.g. a training cell), so instead a stdlib-only Python script is
//! started on the machine as its own detached process. It samples GPU / CPU /
//! memory / disk every few seconds and POSTs to `<public_url>/api/probe` with a
//! per-machine bearer token. Releasing or losing the machine revokes the token
//! and the probe exits on the next rejected report.

use std::{
    collections::{BTreeMap, VecDeque},
    time::Duration,
};

use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::{
    auth, colab,
    state::{now_ms, Acct, AppState},
};

/// Samples kept per account (about 1.5 h at the default 15 s interval).
const HISTORY: usize = 360;
/// A machine the panel did not create is taken out of the monitoring when its probe has
/// been silent for this long: the panel cannot see that such a machine was reclaimed, the
/// silence is all it gets. A running probe misses a report or two when the panel restarts
/// and no more, so minutes of silence mean the machine is gone.
const EXTERNAL_FORGET_MS: i64 = 5 * 60 * 1000;
/// With a long report interval the same number of reports must be missed.
const EXTERNAL_FORGET_REPORTS: i64 = 10;
/// How often the silent external machines are looked for.
const SWEEP_EVERY_SECS: u64 = 20;
/// After a start of the panel no machine counts as gone for this long: the probes could not
/// report while the panel was down, and a running one reports again within seconds.
const SWEEP_GRACE_MS: i64 = 5 * 60 * 1000;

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

/// One monitored machine.
#[derive(Default)]
pub struct ProbeState {
    pub token_hash: Option<String>,
    /// A machine the panel did not create (installed by pasting code).
    pub external: bool,
    pub installed_at: Option<i64>,
    pub installing: bool,
    pub error: Option<String>,
    pub history: VecDeque<ProbeSample>,
}

/// Monitored machines of an account, keyed by session name.
pub type Probes = BTreeMap<String, ProbeState>;

#[derive(Serialize)]
pub struct MachineView {
    pub session: String,
    pub external: bool,
    pub installed: bool,
    pub installing: bool,
    pub error: Option<String>,
    pub installed_at: Option<i64>,
    pub samples: Vec<ProbeSample>,
}

/// What a tab needs to draw the monitoring card.
#[derive(Serialize)]
pub struct ProbeView {
    /// The machines the panel holds for this account, in the order they were obtained.
    pub held: Vec<String>,
    pub interval_secs: u64,
    /// A machine the panel did not create leaves the monitoring after this long without a report.
    pub external_forget_secs: u64,
    /// The held machines first, then the others; by name within each group.
    pub machines: Vec<MachineView>,
}

pub fn view(acct: &Acct, with_samples: bool) -> ProbeView {
    let interval_secs = acct.app.probe_config().interval_secs;
    let held: Vec<String> = acct.status().machines.into_iter().map(|m| m.name).collect();
    let mut machines: Vec<MachineView> = {
        let probes = acct.rt.probe.lock().unwrap();
        probes
            .iter()
            .map(|(session, p)| MachineView {
                session: session.clone(),
                external: p.external,
                installed: p.token_hash.is_some(),
                installing: p.installing,
                error: p.error.clone(),
                installed_at: p.installed_at,
                samples: if with_samples { p.history.iter().cloned().collect() } else { Vec::new() },
            })
            .collect()
    };
    machines.sort_by_key(|m| (!held.contains(&m.session), m.session.clone()));
    ProbeView { held, interval_secs, external_forget_secs: (external_forget_ms(interval_secs) / 1000) as u64, machines }
}

/// How long an external machine may be silent before it leaves the monitoring.
fn external_forget_ms(interval_secs: u64) -> i64 {
    EXTERNAL_FORGET_MS.max(interval_secs as i64 * 1000 * EXTERNAL_FORGET_REPORTS)
}

fn push_state(acct: &Acct) {
    let payload = json!({ "account": acct.id(), "state": view(acct, false) });
    let _ = acct.app.events.send(("probe_state".into(), payload.to_string()));
}

fn public_base(acct: &Acct) -> Result<(String, u64), String> {
    let cfg = acct.app.probe_config();
    let base = cfg.public_url.trim().trim_end_matches('/').to_string();
    if base.is_empty() {
        return Err("还不知道面板的公网地址：用域名打开一次面板即可自动设置".into());
    }
    Ok((base, cfg.interval_secs))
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

/// Install (or reinstall) the probe on a machine the panel holds (`session` may be left
/// out when the account holds one).
pub async fn install(acct: &Acct, session: Option<&str>) -> Result<String, String> {
    let name = acct.pick_machine(session)?.name;
    let (base, interval) = public_base(acct)?;
    let token = auth::random_token(40);
    {
        let mut probes = acct.rt.probe.lock().unwrap();
        if probes.get(&name).map(|p| p.installing).unwrap_or(false) {
            return Err("正在安装，请稍候".into());
        }
        // accept reports right away: the probe sends its first one about a second after start
        probes.insert(
            name.clone(),
            ProbeState {
                token_hash: Some(auth::sha256_hex(token.as_bytes())),
                external: false,
                installed_at: Some(now_ms()),
                installing: true,
                error: None,
                history: VecDeque::new(),
            },
        );
    }
    acct.persist_runtime(&name, "开始安装探针");
    push_state(acct);

    let code = install_code(&format!("{base}/api/probe"), &token, interval, &name);
    let args = vec!["exec".to_string(), "-s".to_string(), name.clone()];
    let outcome = match colab::run(acct, &args, Some(code), Duration::from_secs(120), &[], None).await {
        Ok(out) if out.ok() && out.stdout.contains("PROBE_STARTED") => Ok(()),
        Ok(out) => Err(out.summary()),
        Err(e) => Err(format!("{e:#}")),
    };
    {
        let mut probes = acct.rt.probe.lock().unwrap();
        if let Some(p) = probes.get_mut(&name) {
            p.installing = false;
            if let Err(e) = &outcome {
                p.error = Some(e.clone());
                p.token_hash = None;
                p.installed_at = None;
            }
        }
    }
    acct.persist_runtime(&name, "更新探针安装结果");
    push_state(acct);
    match outcome {
        Ok(()) => {
            acct.log("info", format!("已在 {name} 上安装监控探针"));
            Ok("探针已安装".into())
        }
        Err(e) => {
            acct.log("warn", format!("监控探针安装失败：{e}"));
            Err(e)
        }
    }
}

/// Install in the background (right after a machine was obtained).
pub fn install_soon(acct: &Acct, session: &str) {
    let (acct, session) = (acct.clone(), session.to_string());
    tokio::spawn(async move {
        let _ = install(&acct, Some(&session)).await;
    });
}

/// Monitor a machine the panel did not create: register a token and return the
/// Python snippet to run on that machine (a notebook cell or `colab exec`).
pub fn register_external(acct: &Acct, label: &str) -> Result<String, String> {
    let label = label.trim();
    if !colab::valid_session_name(label) {
        return Err("名称只能包含字母、数字、-、_ 和 .，长度 1～64".into());
    }
    if acct.status().machine(label).is_some() {
        return Err("这是面板抢到的机器，请用「安装探针」".into());
    }
    let (base, interval) = public_base(acct)?;
    let token = auth::random_token(40);
    acct.rt.probe.lock().unwrap().insert(
        label.to_string(),
        ProbeState {
            token_hash: Some(auth::sha256_hex(token.as_bytes())),
            external: true,
            installed_at: Some(now_ms()),
            ..ProbeState::default()
        },
    );
    acct.persist_runtime(label, "注册外部探针");
    push_state(acct);
    acct.log("info", format!("已为外部机器 {label} 生成探针安装代码"));
    Ok(install_code(&format!("{base}/api/probe"), &token, interval, label))
}

/// Stop monitoring one machine; its token stops working and the probe exits on its next report.
pub fn stop(acct: &Acct, session: &str) -> bool {
    let removed = acct.rt.probe.lock().unwrap().remove(session).is_some();
    if removed {
        acct.persist_runtime(session, "停止探针");
        push_state(acct);
        acct.log("info", format!("已停止监控 {session}"));
    }
    removed
}

/// A held machine went away (released or lost): stop monitoring it.
/// External machines are left alone.
pub fn forget_machine(acct: &Acct, session: &str) {
    let removed = {
        let mut probes = acct.rt.probe.lock().unwrap();
        let panel_machine = probes.get(session).map(|p| !p.external).unwrap_or(false);
        panel_machine && probes.remove(session).is_some()
    };
    if removed {
        acct.persist_runtime(session, "移除机器探针");
        push_state(acct);
    }
}

/// Every few seconds: stop monitoring the external machines that have gone silent.
pub fn spawn_sweeper(app: AppState) {
    let started = now_ms();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(SWEEP_EVERY_SECS)).await;
            let now = now_ms();
            if now - started < SWEEP_GRACE_MS {
                continue;
            }
            for acct in app.all_accts() {
                sweep(&acct, now);
            }
        }
    });
}

/// Stop monitoring the external machines whose probe reported once and has been silent
/// since (the machine was reclaimed or released). Their stored data stays. A machine that
/// never reported is left: its install code may not have been run yet.
fn sweep(acct: &Acct, now: i64) {
    let limit = external_forget_ms(acct.app.probe_config().interval_secs);
    let gone: Vec<String> = {
        let mut probes = acct.rt.probe.lock().unwrap();
        let gone: Vec<String> = probes
            .iter()
            .filter(|entry| entry.1.external && !entry.1.installing)
            .filter(|entry| entry.1.history.back().is_some_and(|last| now - last.ts > limit))
            .map(|entry| entry.0.clone())
            .collect();
        for session in &gone {
            probes.remove(session);
        }
        gone
    };
    if gone.is_empty() {
        return;
    }
    acct.persist_runtime(&gone.join("、"), "清理失联探针");
    push_state(acct);
    let mins = limit / 60_000;
    for session in gone {
        acct.log("info", format!("外部机器 {session} 已经 {mins} 分钟没有上报，自动停止监控（已保存的历史数据不受影响）"));
    }
}

/// After a restart, refill the live history of running probes from disk.
pub fn warm_start(acct: &Acct) {
    let sessions: Vec<String> = acct
        .rt
        .probe
        .lock()
        .unwrap()
        .iter()
        .filter(|entry| entry.1.token_hash.is_some() && entry.1.history.is_empty())
        .map(|entry| entry.0.clone())
        .collect();
    for session in sessions {
        let recent = crate::probe::metrics::load_recent(&acct.app.data_dir, acct.id(), &session, HISTORY);
        if recent.is_empty() {
            continue;
        }
        if let Some(p) = acct.rt.probe.lock().unwrap().get_mut(&session) {
            p.history = recent.into();
        }
    }
}

/// Delete stored monitoring data: one machine, or the whole account. Probes keep running.
pub fn delete_history(acct: &Acct, session: Option<&str>) -> Result<(), String> {
    match session {
        Some(s) => crate::probe::metrics::delete_session(&acct.app.data_dir, acct.id(), s),
        None => crate::probe::metrics::delete(&acct.app.data_dir, acct.id()),
    }
    .map_err(|e| format!("删除失败：{e}"))?;
    {
        let mut probes = acct.rt.probe.lock().unwrap();
        for (name, p) in probes.iter_mut() {
            if session.map(|s| s == name.as_str()).unwrap_or(true) {
                p.history.clear();
            }
        }
    }
    push_state(acct);
    acct.log(
        "info",
        match session {
            Some(s) => format!("已删除 {s} 的监控数据"),
            None => "已删除这个账号的全部监控数据".to_string(),
        },
    );
    Ok(())
}

/// Handle a report from a probe. Returns the HTTP status and JSON reply.
pub fn report(app: &AppState, token: &str, body: &[u8]) -> (StatusCode, Value) {
    let hash = auth::sha256_hex(token.as_bytes());
    let matches = |p: &ProbeState| {
        p.token_hash
            .as_deref()
            .map(|h| auth::ct_eq(h.as_bytes(), hash.as_bytes()))
            .unwrap_or(false)
    };
    let found = app.all_accts().into_iter().find_map(|a| {
        let session = a.rt.probe.lock().unwrap().iter().find(|entry| matches(entry.1)).map(|entry| entry.0.clone());
        session.map(|s| (a, s))
    });
    let Some((acct, session)) = found else { return (StatusCode::NOT_FOUND, json!({ "stop": true })) };
    if body.len() > 64 * 1024 {
        return (StatusCode::PAYLOAD_TOO_LARGE, json!({ "error": "sample too large" }));
    }
    let Ok(mut sample) = serde_json::from_slice::<ProbeSample>(body) else {
        return (StatusCode::BAD_REQUEST, json!({ "error": "bad sample" }));
    };
    // a probe left over from another machine must not report into this one
    if sample.session != session {
        return (StatusCode::GONE, json!({ "stop": true }));
    }
    sample.ts = now_ms();
    sample.gpus.truncate(16);
    let interval = app.probe_config().interval_secs;
    {
        let mut probes = acct.rt.probe.lock().unwrap();
        let Some(p) = probes.get_mut(&session) else { return (StatusCode::GONE, json!({ "stop": true })) };
        if p.history.back().map(|last| sample.ts - last.ts < 2000).unwrap_or(false) {
            return (StatusCode::OK, json!({ "ok": true, "interval": interval }));
        }
        p.history.push_back(sample.clone());
        while p.history.len() > HISTORY {
            p.history.pop_front();
        }
    }
    // kept on disk until the user deletes it
    if let Err(e) = crate::probe::metrics::append(&app.data_dir, acct.id(), &sample) {
        eprintln!("failed to store probe sample: {e}");
    }
    let payload = json!({ "account": acct.id(), "session": session, "sample": sample });
    let _ = app.events.send(("probe".into(), payload.to_string()));
    (StatusCode::OK, json!({ "ok": true, "interval": interval }))
}

fn avg(values: impl Iterator<Item = f64>) -> Option<f64> {
    let (sum, n) = values.fold((0.0, 0usize), |(s, n), v| (s + v, n + 1));
    (n > 0).then(|| (sum / n as f64 * 10.0).round() / 10.0)
}

/// For the MCP tool: latest sample plus 5-minute averages of each monitored machine.
pub fn summaries(acct: &Acct, machine: Option<&str>) -> Value {
    let v = view(acct, true);
    let since = now_ms() - 5 * 60 * 1000;
    let gb = |b: Option<u64>| b.map(|b| (b as f64 / 1_073_741_824.0 * 10.0).round() / 10.0);
    let machines: Vec<Value> = v
        .machines
        .iter()
        .filter(|m| machine.map(|x| x == m.session).unwrap_or(true))
        .map(|m| {
            let recent: Vec<&ProbeSample> = m.samples.iter().filter(|s| s.ts >= since).collect();
            let latest = m.samples.last();
            json!({
                "machine": m.session,
                "held_by_panel": v.held.contains(&m.session),
                "external": m.external,
                "installed": m.installed,
                "installing": m.installing,
                "error": m.error,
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
        })
        .collect();
    json!({ "held": v.held, "interval_secs": v.interval_secs, "machines": machines })
}

// ---------- monitoring history (was metrics.rs) ----------

pub mod metrics {
    //! Persistent monitoring history. Every probe sample is appended to
    //! `<data>/metrics/<account>/<YYYY-MM-DD>.jsonl` (UTC day) and kept until the
    //! user deletes it. Queries read only the days they cover and average the
    //! samples into fixed time buckets.

    use std::{
        collections::BTreeMap,
        fs,
        io::{BufRead, BufReader, Write},
        path::{Path, PathBuf},
        sync::Mutex,
    };

    use chrono::{DateTime, Duration as ChronoDuration, NaiveDate, Utc};
    use serde::{Deserialize, Serialize};

    use crate::probe::{GpuSample, ProbeSample};

    /// Compact on-disk form (about 200 bytes a line).
    #[derive(Serialize, Deserialize)]
    struct Stored {
        t: i64,
        s: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        c: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        n: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        l: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        mu: Option<u64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        mt: Option<u64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        du: Option<u64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        dt: Option<u64>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        g: Vec<StoredGpu>,
    }

    #[derive(Serialize, Deserialize)]
    struct StoredGpu {
        #[serde(default)]
        i: u32,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        nm: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        u: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        mu: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        mt: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tp: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pw: Option<f64>,
    }

    impl From<&ProbeSample> for Stored {
        fn from(s: &ProbeSample) -> Self {
            Stored {
                t: s.ts,
                s: s.session.clone(),
                c: s.cpu,
                n: s.cores,
                l: s.load1,
                mu: s.mem_used,
                mt: s.mem_total,
                du: s.disk_used,
                dt: s.disk_total,
                g: s.gpus
                    .iter()
                    .map(|g| StoredGpu {
                        i: g.index,
                        nm: g.name.clone(),
                        u: g.util,
                        mu: g.mem_used,
                        mt: g.mem_total,
                        tp: g.temp,
                        pw: g.power,
                    })
                    .collect(),
            }
        }
    }

    impl From<Stored> for ProbeSample {
        fn from(s: Stored) -> Self {
            ProbeSample {
                session: s.s,
                ts: s.t,
                cpu: s.c,
                cores: s.n,
                load1: s.l,
                mem_used: s.mu,
                mem_total: s.mt,
                disk_used: s.du,
                disk_total: s.dt,
                gpus: s
                    .g
                    .into_iter()
                    .map(|g| GpuSample { index: g.i, name: g.nm, util: g.u, mem_used: g.mu, mem_total: g.mt, temp: g.tp, power: g.pw })
                    .collect(),
            }
        }
    }

    fn account_dir(data_dir: &Path, account: &str) -> PathBuf {
        data_dir.join("metrics").join(account)
    }

    fn day_of(ts_ms: i64) -> NaiveDate {
        DateTime::<Utc>::from_timestamp_millis(ts_ms).unwrap_or_default().date_naive()
    }

    /// Append one sample to the account's file for that day.
    /// Serialises writers: `delete_session` rewrites day files that probes append to.
    static WRITE_LOCK: Mutex<()> = Mutex::new(());

    pub fn append(data_dir: &Path, account: &str, sample: &ProbeSample) -> std::io::Result<()> {
        let _guard = WRITE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let dir = account_dir(data_dir, account);
        fs::create_dir_all(&dir)?;
        let path = dir.join(format!("{}.jsonl", day_of(sample.ts)));
        let mut line = serde_json::to_string(&Stored::from(sample)).map_err(std::io::Error::other)?;
        line.push('\n');
        let mut f = fs::OpenOptions::new().create(true).append(true).open(path)?;
        f.write_all(line.as_bytes())
    }

    /// All samples with `from <= ts <= to`, oldest first.
    pub fn load_range(data_dir: &Path, account: &str, from: i64, to: i64) -> Vec<ProbeSample> {
        let dir = account_dir(data_dir, account);
        let (mut day, last) = (day_of(from), day_of(to));
        let mut out = Vec::new();
        while day <= last {
            if let Ok(f) = fs::File::open(dir.join(format!("{day}.jsonl"))) {
                for line in BufReader::new(f).lines().map_while(Result::ok) {
                    if let Ok(s) = serde_json::from_str::<Stored>(&line) {
                        if s.t >= from && s.t <= to {
                            out.push(ProbeSample::from(s));
                        }
                    }
                }
            }
            day += ChronoDuration::days(1);
        }
        out.sort_by_key(|s| s.ts);
        out
    }

    /// The latest `n` samples of one machine from the last two days (warm start after a restart).
    pub fn load_recent(data_dir: &Path, account: &str, session: &str, n: usize) -> Vec<ProbeSample> {
        let to = crate::state::now_ms();
        let mut list: Vec<ProbeSample> = load_range(data_dir, account, to - 2 * 86_400_000, to)
            .into_iter()
            .filter(|s| s.session == session)
            .collect();
        let skip = list.len().saturating_sub(n);
        list.drain(..skip);
        list
    }

    /// Delete every stored sample of the account.
    pub fn delete(data_dir: &Path, account: &str) -> std::io::Result<()> {
        let dir = account_dir(data_dir, account);
        if dir.exists() {
            fs::remove_dir_all(dir)?;
        }
        Ok(())
    }

    /// Delete one machine's samples from every day file (rewriting the files).
    pub fn delete_session(data_dir: &Path, account: &str, session: &str) -> std::io::Result<()> {
        let _guard = WRITE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let Ok(entries) = fs::read_dir(account_dir(data_dir, account)) else { return Ok(()) };
        for e in entries.flatten() {
            let path = e.path();
            if path.extension().and_then(|x| x.to_str()) != Some("jsonl") {
                continue;
            }
            let text = fs::read_to_string(&path)?;
            let kept: Vec<&str> = text
                .lines()
                .filter(|line| serde_json::from_str::<Stored>(line).map(|s| s.s != session).unwrap_or(true))
                .collect();
            if kept.is_empty() {
                fs::remove_file(&path)?;
            } else if kept.len() != text.lines().count() {
                let tmp = path.with_extension("jsonl.tmp");
                fs::write(&tmp, kept.join("\n") + "\n")?;
                fs::rename(&tmp, &path)?;
            }
        }
        Ok(())
    }

    /// Bytes on disk and the oldest day kept, for the UI.
    pub fn usage(data_dir: &Path, account: &str) -> (u64, Option<String>) {
        let mut bytes = 0;
        let mut oldest: Option<String> = None;
        if let Ok(entries) = fs::read_dir(account_dir(data_dir, account)) {
            for e in entries.flatten() {
                let name = e.file_name().to_string_lossy().to_string();
                if let Some(day) = name.strip_suffix(".jsonl") {
                    bytes += e.metadata().map(|m| m.len()).unwrap_or(0);
                    if oldest.as_deref().map(|o| day < o).unwrap_or(true) {
                        oldest = Some(day.to_string());
                    }
                }
            }
        }
        (bytes, oldest)
    }

    /// Range presets: (span, bucket width), both in seconds.
    pub fn preset(range: &str) -> Option<(i64, i64)> {
        Some(match range {
            "1h" => (3_600, 15),
            "6h" => (21_600, 60),
            "24h" => (86_400, 300),
            "3d" => (259_200, 900),
            "7d" => (604_800, 1_800),
            "30d" => (2_592_000, 7_200),
            _ => return None,
        })
    }

    #[derive(Serialize)]
    pub struct Point {
        /// Bucket start, ms.
        pub t: i64,
        pub gpu: Option<f64>,
        pub vram: Option<f64>,
        pub cpu: Option<f64>,
        pub mem: Option<f64>,
        pub disk: Option<f64>,
        /// Samples averaged into this bucket.
        pub n: u32,
        /// Machine reporting at the end of the bucket.
        pub session: String,
    }

    #[derive(Serialize)]
    pub struct SessionSpan {
        pub name: String,
        pub gpu: Option<String>,
        pub from: i64,
        pub to: i64,
    }

    #[derive(Serialize)]
    pub struct Series {
        pub range: String,
        /// Machine the points belong to.
        pub selected: Option<String>,
        pub start: i64,
        pub end: i64,
        pub bucket_ms: i64,
        /// Only buckets that have samples, oldest first.
        pub points: Vec<Point>,
        pub sessions: Vec<SessionSpan>,
    }

    fn pct(used: Option<f64>, total: Option<f64>) -> Option<f64> {
        match (used, total) {
            (Some(u), Some(t)) if t > 0.0 => Some((u / t * 100.0).clamp(0.0, 100.0)),
            _ => None,
        }
    }

    #[derive(Default)]
    struct Acc {
        sums: [f64; 5],
        counts: [u32; 5],
        n: u32,
        session: String,
    }

    impl Acc {
        fn add(&mut self, i: usize, v: Option<f64>) {
            if let Some(v) = v.filter(|v| v.is_finite()) {
                self.sums[i] += v;
                self.counts[i] += 1;
            }
        }
        fn avg(&self, i: usize) -> Option<f64> {
            (self.counts[i] > 0).then(|| (self.sums[i] / self.counts[i] as f64 * 10.0).round() / 10.0)
        }
    }

    /// Percent-of-capacity series of one machine, averaged per bucket over the preset
    /// range. Without `session`, the machine that reported last in the range is used;
    /// `sessions` always lists every machine seen in the range.
    pub fn series(data_dir: &Path, account: &str, range: &str, session: Option<&str>) -> Option<Series> {
        let (span, bucket) = preset(range)?;
        let bucket_ms = bucket * 1000;
        let end = crate::state::now_ms();
        let start = (end - span * 1000) / bucket_ms * bucket_ms;
        let samples = load_range(data_dir, account, start, end);
        let selected = session.map(str::to_string).or_else(|| samples.last().map(|s| s.session.clone()));

        let mut buckets: BTreeMap<i64, Acc> = BTreeMap::new();
        let mut sessions: Vec<SessionSpan> = Vec::new();
        for s in &samples {
            let g = s.gpus.first();
            match sessions.iter_mut().find(|m| m.name == s.session) {
                Some(m) => m.to = s.ts,
                None => sessions.push(SessionSpan {
                    name: s.session.clone(),
                    gpu: g.map(|g| g.name.clone()).filter(|n| !n.is_empty()),
                    from: s.ts,
                    to: s.ts,
                }),
            }
            if selected.as_deref() != Some(s.session.as_str()) {
                continue;
            }
            let acc = buckets.entry(s.ts / bucket_ms * bucket_ms).or_default();
            acc.add(0, g.and_then(|g| g.util));
            acc.add(1, g.and_then(|g| pct(g.mem_used, g.mem_total)));
            acc.add(2, s.cpu);
            acc.add(3, pct(s.mem_used.map(|v| v as f64), s.mem_total.map(|v| v as f64)));
            acc.add(4, pct(s.disk_used.map(|v| v as f64), s.disk_total.map(|v| v as f64)));
            acc.n += 1;
            acc.session = s.session.clone();
        }
        let points = buckets
            .into_iter()
            .map(|(t, a)| Point {
                t,
                gpu: a.avg(0),
                vram: a.avg(1),
                cpu: a.avg(2),
                mem: a.avg(3),
                disk: a.avg(4),
                n: a.n,
                session: a.session,
            })
            .collect();
        Some(Series { range: range.to_string(), selected, start, end, bucket_ms, points, sessions })
    }
}
