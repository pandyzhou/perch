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
