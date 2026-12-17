//! 素材库 (library): the plugins' generated files and the user's uploads, kept on the panel.
//!
//! `data/library/generated/<plugin>/<rel>` holds what machines send from a plugin's `outputs`
//! syncs; `data/library/uploads/<rel>` holds uploads, from the page or from machines' `uploads`
//! syncs. An item's id is its path from the library root. New files under
//! `generated/<plugin>/gen/new/` wait for the user's verdict: kept ones move up to `gen/`,
//! discarded ones are deleted (generic by path, nothing here knows a plugin).

use std::{
    collections::HashMap,
    io,
    path::{Path, PathBuf},
    sync::{Arc, LazyLock, Mutex, OnceLock},
    time::{Duration, Instant, UNIX_EPOCH},
};

use axum::{
    body::{Body, Bytes},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use futures_util::StreamExt;
use serde::Serialize;
use serde_json::{json, Map, Value};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

use crate::{
    auth,
    state::{now_ms, AppState},
};

/// Folder of the files the panel's own pages made: the ones the user kept.
pub const GEN_DIR: &str = "gen/";
/// New files of the panel's own pages wait here for the user's verdict.
pub const PENDING_DIR: &str = "gen/new/";
/// PNG text chunk in which the image page stores the settings that made an image.
const PARAMS_KEY: &str = "colab_grabber";
/// How long a verdict is remembered: the file may still be on its way from the machine.
const VERDICT_TTL_MS: i64 = 24 * 3600 * 1000;
const THUMB_MAX: u32 = 480;
/// An upload from the page is at most this big.
pub const MAX_UPLOAD: u64 = 200 << 20;
/// A file a machine sends is at most this big.
pub const MAX_FILE: u64 = 1 << 30;
/// A sidecar (`<file>.json`) is at most this big.
const SIDECAR_MAX: u64 = 64 << 10;
pub const KINDS: [&str; 5] = ["image", "audio", "video", "text", "other"];

pub fn root(data_dir: &Path) -> PathBuf {
    data_dir.join("library")
}

pub fn generated_dir(data_dir: &Path, plugin: &str) -> PathBuf {
    root(data_dir).join("generated").join(plugin)
}

pub fn uploads_dir(data_dir: &Path) -> PathBuf {
    root(data_dir).join("uploads")
}

fn thumbs_dir(data_dir: &Path) -> PathBuf {
    root(data_dir).join(".thumbs")
}

/// Push the `library` event: the page refetches that section.
pub fn push(app: &AppState, section: &str, plugin: Option<&str>, path: Option<&str>) {
    app.library_index.invalidate();
    let mut payload = json!({ "section": section });
    if let Some(p) = plugin {
        payload["plugin"] = json!(p);
    }
    if let Some(p) = path {
        payload["path"] = json!(p);
    }
    let _ = app.events.send(("library".into(), payload.to_string()));
}

// ---------- files ----------

/// `base` joined with a relative path of plain parts; None for anything that could leave it.
pub fn safe_join(base: &Path, rel: &str) -> Option<PathBuf> {
    if rel.is_empty() || rel.len() > 1024 {
        return None;
    }
    let mut p = base.to_path_buf();
    for part in rel.split('/') {
        if part.is_empty()
            || part == "."
            || part == ".."
            || part.contains('\\')
            || part.contains('\0')
            || part.ends_with(".cgpart")
        {
            return None;
        }
        p.push(part);
    }
    Some(p)
}

#[derive(Serialize, Clone)]
pub struct FileInfo {
    pub path: String,
    pub size: u64,
    pub mtime: i64,
}

pub fn mtime_of(meta: &std::fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn walk(base: &Path, dir: &Path, out: &mut Vec<FileInfo>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let path = e.path();
        // not followed: a link could lead out of the folder
        let Ok(meta) = e.metadata() else { continue };
        if meta.is_dir() {
            walk(base, &path, out);
            continue;
        }
        if !meta.is_file() || e.file_name().to_string_lossy().ends_with(".cgpart") {
            continue;
        }
        let Ok(rel) = path.strip_prefix(base) else { continue };
        let rel: Vec<String> = rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect();
        out.push(FileInfo { path: rel.join("/"), size: meta.len(), mtime: mtime_of(&meta) });
    }
}

/// Every file below `base` (unfinished uploads left out), relative to it.
pub fn list_files(base: &Path) -> Vec<FileInfo> {
    let mut out = Vec::new();
    walk(base, base, &mut out);
    out
}

fn ext_of(path: &str) -> String {
    let name = path.rsplit('/').next().unwrap_or(path);
    match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => ext.to_ascii_lowercase(),
        _ => String::new(),
    }
}

/// An item's kind follows its extension.
pub fn kind_of(path: &str) -> &'static str {
    match ext_of(path).as_str() {
        "png" | "jpg" | "jpeg" | "webp" | "gif" => "image",
        "wav" | "mp3" | "flac" | "ogg" | "m4a" | "opus" | "aac" | "weba" => "audio",
        "mp4" | "webm" | "mov" => "video",
        "txt" | "md" | "json" => "text",
        _ => "other",
    }
}

pub fn content_type(path: &str) -> &'static str {
    match ext_of(path).as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "wav" => "audio/wav",
        "mp3" => "audio/mpeg",
        "flac" => "audio/flac",
        "ogg" | "opus" => "audio/ogg",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "weba" => "audio/webm",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "json" => "application/json",
        "txt" | "md" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// Append one chunk of a file sent in pieces to `rel` below `base`. Once the last chunk is in,
/// the complete temporary file is returned (its mtime set); the caller puts it in its place.
pub(crate) fn put_chunk(
    base: &Path,
    rel: &str,
    source: &str,
    offset: u64,
    total: u64,
    mtime: i64,
    data: &[u8],
) -> Result<Option<PathBuf>, String> {
    use std::io::Write;
    let target = safe_join(base, rel).ok_or("非法路径")?;
    let end = offset.checked_add(data.len() as u64).filter(|&n| n <= total).ok_or("分块越界")?;
    // Different deployments can send the same relative path concurrently. The ID
    // stays stable across panel restarts, but a redeploy starts a new transfer.
    let key = auth::sha256_hex(format!("{source}\n{rel}").as_bytes());
    let tmp = target.with_file_name(format!(".{key}.cgpart"));
    if let Some(dir) = target.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let opened = if offset == 0 {
        std::fs::File::create(&tmp)
    } else {
        let len = std::fs::metadata(&tmp).map(|m| m.len()).unwrap_or(u64::MAX);
        if len != offset {
            return Err("分块顺序不对，请从头重传".into());
        }
        std::fs::OpenOptions::new().append(true).open(&tmp)
    };
    let mut f = opened.map_err(|e| e.to_string())?;
    f.write_all(data).map_err(|e| e.to_string())?;
    if end == total {
        let _ = f.set_modified(UNIX_EPOCH + Duration::from_secs(mtime.max(0) as u64));
        drop(f);
        return Ok(Some(tmp));
    }
    Ok(None)
}

/// `rel` with `-n` before its extension: "dir/name.png", 2 -> "dir/name-2.png".
fn numbered(rel: &str, n: u32) -> String {
    let (dir, file) = match rel.rsplit_once('/') {
        Some((dir, file)) => (format!("{dir}/"), file),
        None => (String::new(), rel),
    };
    let (stem, ext) = match file.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => (stem, format!(".{ext}")),
        _ => (file, String::new()),
    };
    format!("{dir}{stem}-{n}{ext}")
}

/// A path next to `rel` that no file has yet: "name-2.png", "name-3.png", ...
pub fn free_name(base: &Path, rel: &str) -> Option<String> {
    (2..10_000).map(|n| numbered(rel, n)).find(|r| safe_join(base, r).is_some_and(|p| !p.exists()))
}

/// Names chosen for files of one deployment. The same deployment can update its
/// own files. Other machines often start counting at 1 again, so pick a free name
/// unless this is the same file arriving again after a panel restart.
#[derive(Default)]
pub(crate) struct OutputNames(Mutex<HashMap<String, String>>);

impl OutputNames {
    pub(crate) fn place(&self, sync: &str, base: &Path, rel: &str, tmp: &Path, size: u64, mtime: i64) -> Result<String, String> {
        // Serialize name selection and rename across machines, without locking any agent.
        static PLACEMENT: Mutex<()> = Mutex::new(());
        let _placement = PLACEMENT.lock().unwrap();
        let mut names = self.0.lock().unwrap();
        let key = format!("{sync}/{rel}");
        let stored = match names.get(&key) {
            Some(prev) => prev.clone(),
            None => {
                let target = safe_join(base, rel).ok_or("非法路径")?;
                match std::fs::metadata(&target) {
                    Ok(m) if m.len() != size || mtime_of(&m) != mtime => free_name(base, rel).ok_or("给文件起名失败")?,
                    _ => rel.to_string(),
                }
            }
        };
        let target = safe_join(base, &stored).ok_or("非法路径")?;
        std::fs::rename(tmp, &target).map_err(|e| e.to_string())?;
        if names.len() >= 50_000 {
            names.clear();
        }
        names.insert(key, stored.clone());
        Ok(stored)
    }
}

// ---------- sidecars: <file>.json next to a file ----------

/// Is this a sidecar: `<name>.<ext>.json` with a known image, audio or video extension?
pub fn is_sidecar(path: &str) -> bool {
    match path.strip_suffix(".json") {
        Some(file) => !file.is_empty() && matches!(kind_of(file), "image" | "audio" | "video"),
        None => false,
    }
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut s = path.as_os_str().to_os_string();
    s.push(suffix);
    PathBuf::from(s)
}

/// Where the sidecar of a file lives.
fn sidecar_abs(file: &Path) -> PathBuf {
    with_suffix(file, ".json")
}

/// The sidecar's JSON object, if the file has a readable one.
pub fn read_sidecar(file: &Path) -> Option<Value> {
    let p = sidecar_abs(file);
    let meta = std::fs::metadata(&p).ok()?;
    if !meta.is_file() || meta.len() > SIDECAR_MAX {
        return None;
    }
    let v: Value = serde_json::from_slice(&std::fs::read(&p).ok()?).ok()?;
    v.is_object().then_some(v)
}

fn write_sidecar(file: &Path, v: &Value) -> Result<(), String> {
    let bytes = serde_json::to_vec(v).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > SIDECAR_MAX {
        return Err("附带信息太大".into());
    }
    let p = sidecar_abs(file);
    let tmp = with_suffix(&p, ".cgpart");
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

fn remove_sidecar(file: &Path) {
    let _ = std::fs::remove_file(sidecar_abs(file));
}

/// The sidecar goes where its file went.
fn move_sidecar(from: &Path, to: &Path) {
    let side = sidecar_abs(from);
    if side.is_file() {
        let _ = std::fs::rename(&side, sidecar_abs(to));
    }
}

fn text_key(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(Value::as_str).filter(|t| !t.is_empty()).map(str::to_string)
}

/// Every file below `base` except sidecars.
fn visible_files(base: &Path) -> Vec<FileInfo> {
    let mut files = list_files(base);
    files.retain(|f| !is_sidecar(&f.path));
    files
}

/// Two files of the same size and time: the same file, as far as the panel can tell.
pub fn same_file(a: &Path, b: &Path) -> bool {
    match (std::fs::metadata(a), std::fs::metadata(b)) {
        (Ok(a), Ok(b)) => a.is_file() && b.is_file() && a.len() == b.len() && mtime_of(&a) == mtime_of(&b),
        _ => false,
    }
}

// ---------- items ----------

#[derive(Serialize)]
pub struct Item {
    /// The item's id: its path from the library root.
    pub path: String,
    pub section: &'static str,
    pub plugin: Option<String>,
    pub kind: &'static str,
    pub name: String,
    pub size: u64,
    pub mtime: i64,
    /// Pixel size of an image, if its header could be read.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    /// The image page's settings that made an image, if it made it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub params: Option<Value>,
    /// The name the user (or a plugin) gave the item, from its sidecar.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// The text that goes with the item (what a voice says), from its sidecar.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

fn item(base: &Path, plugin: Option<&str>, f: FileInfo) -> Item {
    let kind = kind_of(&f.path);
    let (params, pixels) = if kind == "image" {
        safe_join(base, &f.path).map(|p| image_facts(&p, f.mtime, f.size)).unwrap_or_default()
    } else {
        (None, None)
    };
    let (width, height) = pixels.unzip();
    let side = match kind {
        "image" | "audio" | "video" => safe_join(base, &f.path).and_then(|p| read_sidecar(&p)),
        _ => None,
    };
    // for a PNG the chunk wins
    let params = params.or_else(|| side.as_ref().and_then(|s| s.get("params")).filter(|p| p.is_object()).cloned());
    let title = side.as_ref().and_then(|s| text_key(s, "title"));
    let text = side.as_ref().and_then(|s| text_key(s, "text"));
    let (section, path) = match plugin {
        Some(p) => ("generated", format!("generated/{p}/{}", f.path)),
        None => ("uploads", format!("uploads/{}", f.path)),
    };
    Item {
        path,
        section,
        plugin: plugin.map(str::to_string),
        kind,
        name: f.path.rsplit('/').next().unwrap_or(&f.path).to_string(),
        size: f.size,
        mtime: f.mtime,
        width,
        height,
        params,
        title,
        text,
    }
}

/// Where a library path points: the file, and the section and plugin it belongs to.
pub struct Loc {
    pub abs: PathBuf,
    pub section: &'static str,
    pub plugin: Option<String>,
}

pub fn resolve_path(data_dir: &Path, path: &str) -> Result<Loc, String> {
    if let Some(rest) = path.strip_prefix("generated/") {
        let (plugin, rel) = rest.split_once('/').ok_or("非法路径")?;
        if !crate::plugins::valid_id(plugin) {
            return Err("非法路径".into());
        }
        let abs = safe_join(&generated_dir(data_dir, plugin), rel).ok_or("非法路径")?;
        return Ok(Loc { abs, section: "generated", plugin: Some(plugin.to_string()) });
    }
    if let Some(rel) = path.strip_prefix("uploads/") {
        let abs = safe_join(&uploads_dir(data_dir), rel).ok_or("非法路径")?;
        return Ok(Loc { abs, section: "uploads", plugin: None });
    }
    Err("非法路径".into())
}

// A scan belongs to one generation. Replacing the slot on a write never waits for
// disk I/O and an older scan cannot publish its result into the new generation.
#[derive(Default)]
pub struct LibraryIndex(Mutex<Arc<Snapshot>>);

#[derive(Default)]
struct Snapshot {
    files: OnceLock<(Instant, Vec<IndexedFile>)>,
}

struct IndexedFile {
    plugin: Option<String>,
    file: FileInfo,
    kind: &'static str,
}

impl LibraryIndex {
    fn invalidate(&self) {
        *self.0.lock().unwrap() = Arc::default();
    }

    fn snapshot(&self, refresh: bool) -> Arc<Snapshot> {
        let mut slot = self.0.lock().unwrap();
        // Bound staleness for files changed outside the panel.
        if refresh || slot.files.get().is_some_and(|(t, _)| t.elapsed() >= Duration::from_secs(60)) {
            *slot = Arc::default();
        }
        Arc::clone(&slot)
    }
}

fn scan_library(data_dir: &Path) -> Vec<IndexedFile> {
    let mut files = Vec::new();
    let mut add = |base: &Path, plugin: Option<String>| {
        for file in visible_files(base) {
            if plugin.is_some() && file.path.starts_with(PENDING_DIR) {
                continue;
            }
            files.push(IndexedFile { plugin: plugin.clone(), kind: kind_of(&file.path), file });
        }
    };
    if let Ok(entries) = std::fs::read_dir(root(data_dir).join("generated")) {
        for entry in entries.flatten() {
            let plugin = entry.file_name().to_string_lossy().into_owned();
            if entry.file_type().is_ok_and(|t| t.is_dir()) && crate::plugins::valid_id(&plugin) {
                add(&entry.path(), Some(plugin));
            }
        }
    }
    add(&uploads_dir(data_dir), None);
    // Different plugins can produce identical relative paths in the same second.
    files.sort_unstable_by(|a, b| b.file.mtime.cmp(&a.file.mtime)
        .then_with(|| b.file.path.cmp(&a.file.path))
        .then_with(|| a.plugin.cmp(&b.plugin)));
    files
}

#[derive(Default)]
pub struct Query {
    pub refresh: bool,
    pub section: Option<String>,
    pub plugin: Option<String>,
    pub kind: Option<String>,
    pub mine: bool,
    pub offset: usize,
    pub limit: usize,
}

#[derive(Serialize)]
pub struct Listing {
    pub total: usize,
    pub items: Vec<Item>,
}

/// Library items, newest first. `plugin` keeps the generated files of that plugin only;
/// `mine` only those the panel's own pages made. Files waiting for a verdict are left out.
pub fn list(app: &AppState, q: &Query) -> Result<Listing, String> {
    let section = q.section.as_deref().filter(|s| !s.is_empty());
    if section.is_some_and(|s| s != "generated" && s != "uploads") {
        return Err("未知的分区".into());
    }
    let kind = q.kind.as_deref().filter(|k| !k.is_empty());
    if kind.is_some_and(|k| !KINDS.contains(&k)) {
        return Err("未知的类型".into());
    }
    let plugin = q.plugin.as_deref().filter(|p| !p.is_empty());
    if plugin.is_some_and(|p| !crate::plugins::valid_id(p)) {
        return Err("插件 id 不对".into());
    }
    let snapshot = app.library_index.snapshot(q.refresh);
    let (_, files) = snapshot.files.get_or_init(|| {
        let files = scan_library(&app.data_dir);
        (Instant::now(), files)
    });
    let mut total = 0;
    let mut items = Vec::new();
    for entry in files {
        if kind.is_some_and(|k| k != entry.kind) {
            continue;
        }
        let matches = match entry.plugin.as_deref() {
            Some(p) => section != Some("uploads") && plugin.is_none_or(|filter| filter == p)
                && (!q.mine || entry.file.path.starts_with(GEN_DIR)),
            None => section == Some("uploads") || (section.is_none() && plugin.is_none() && !q.mine),
        };
        if !matches {
            continue;
        }
        // Read sidecars and image facts only for the requested page.
        if total >= q.offset && items.len() < q.limit {
            let base = match &entry.plugin {
                Some(p) => generated_dir(&app.data_dir, p),
                None => uploads_dir(&app.data_dir),
            };
            items.push(item(&base, entry.plugin.as_deref(), entry.file.clone()));
        }
        total += 1;
    }
    Ok(Listing { total, items })
}

/// Cache policy of a library answer: an address that names the file's current mtime (`v`) can
/// never show anything else, so it may be kept for good; any other address is re-checked sooner.
fn cache_control(v: Option<i64>, mtime: i64, otherwise: &'static str) -> &'static str {
    if v == Some(mtime) {
        "private, max-age=31536000, immutable"
    } else {
        otherwise
    }
}

/// HTTP date of a file time.
fn http_date(secs: i64) -> String {
    chrono::DateTime::<chrono::Utc>::from_timestamp(secs, 0)
        .map(|d| d.format("%a, %d %b %Y %H:%M:%S GMT").to_string())
        .unwrap_or_default()
}

/// Do the request's validators say the client's copy is current?
fn not_modified(headers: &HeaderMap, etag: &str, mtime: i64) -> bool {
    if let Some(v) = headers.get(header::IF_NONE_MATCH).and_then(|v| v.to_str().ok()) {
        return v.split(',').any(|t| {
            let t = t.trim();
            t == "*" || t.trim_start_matches("W/") == etag
        });
    }
    headers
        .get(header::IF_MODIFIED_SINCE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| chrono::DateTime::parse_from_rfc2822(v).ok())
        .is_some_and(|t| t.timestamp() >= mtime)
}

fn not_modified_response(etag: &str, mtime: i64, control: &str) -> Response {
    Response::builder()
        .status(StatusCode::NOT_MODIFIED)
        .header(header::ETAG, etag)
        .header(header::LAST_MODIFIED, http_date(mtime))
        .header(header::CACHE_CONTROL, control)
        .body(Body::empty())
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

/// The bytes of an item, with Range support so audio and video can seek, and validators
/// (ETag from size and mtime, Last-Modified) so a picture is not fetched again while it is unchanged.
pub async fn serve_file(app: &AppState, path: &str, headers: &HeaderMap, v: Option<i64>) -> Response {
    let loc = match resolve_path(&app.data_dir, path) {
        Ok(l) => l,
        Err(e) => return (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    };
    let Ok(mut file) = tokio::fs::File::open(&loc.abs).await else { return StatusCode::NOT_FOUND.into_response() };
    let meta = match file.metadata().await {
        Ok(m) if m.is_file() => m,
        _ => return StatusCode::NOT_FOUND.into_response(),
    };
    let len = meta.len();
    let mtime = mtime_of(&meta);
    let etag = format!("\"{len:x}-{mtime:x}\"");
    let modified = http_date(mtime);
    let control = cache_control(v, mtime, "private, max-age=3600");
    if not_modified(headers, &etag, mtime) {
        return not_modified_response(&etag, mtime, control);
    }
    // a resumed download only gets its range if the file is still the one the first part came from
    let if_range_ok = match headers.get(header::IF_RANGE).and_then(|v| v.to_str().ok()) {
        Some(v) => v.trim() == etag || v.trim() == modified,
        None => true,
    };
    let range = headers.get(header::RANGE).and_then(|v| v.to_str().ok()).and_then(|r| parse_range(r, len));
    let range = if if_range_ok { range } else { None };
    let (status, start, count) = match range {
        Some(Ok((start, end))) => (StatusCode::PARTIAL_CONTENT, start, end - start + 1),
        Some(Err(())) => {
            return (StatusCode::RANGE_NOT_SATISFIABLE, [(header::CONTENT_RANGE, format!("bytes */{len}"))])
                .into_response()
        }
        None => (StatusCode::OK, 0, len),
    };
    if start > 0 && file.seek(io::SeekFrom::Start(start)).await.is_err() {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }
    let stream = futures_util::stream::unfold((file, count), |(mut f, left)| async move {
        if left == 0 {
            return None;
        }
        let mut buf = vec![0u8; left.min(256 * 1024) as usize];
        match f.read(&mut buf).await {
            Ok(0) => None,
            Ok(n) => {
                buf.truncate(n);
                Some((Ok::<Bytes, io::Error>(Bytes::from(buf)), (f, left - n as u64)))
            }
            Err(e) => Some((Err(e), (f, 0))),
        }
    });
    let mut builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type(path))
        .header(header::CONTENT_LENGTH, count.to_string())
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CACHE_CONTROL, control)
        .header(header::ETAG, etag)
        .header(header::LAST_MODIFIED, modified)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    if status == StatusCode::PARTIAL_CONTENT {
        builder = builder.header(header::CONTENT_RANGE, format!("bytes {start}-{}/{len}", start + count - 1));
    }
    builder
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

/// One `bytes=` range of a file of `len` bytes: None when the header is not one this
/// understands (the whole file is sent), Err when the range is outside the file.
fn parse_range(r: &str, len: u64) -> Option<Result<(u64, u64), ()>> {
    let spec = r.trim().strip_prefix("bytes=")?;
    if spec.contains(',') {
        return None;
    }
    let (a, b) = spec.split_once('-')?;
    let (a, b) = (a.trim(), b.trim());
    if a.is_empty() {
        // the last n bytes
        let n: u64 = b.parse().ok()?;
        if n == 0 || len == 0 {
            return Some(Err(()));
        }
        return Some(Ok((len - n.min(len), len - 1)));
    }
    let start: u64 = a.parse().ok()?;
    if start >= len {
        return Some(Err(()));
    }
    let end = if b.is_empty() { len - 1 } else { b.parse::<u64>().ok()?.min(len - 1) };
    if end < start {
        return Some(Err(()));
    }
    Some(Ok((start, end)))
}

/// Delete items (the machines are not touched: an `outputs` file is not sent again).
/// Returns (section, plugin) of each deleted item, for the events.
pub fn delete(app: &AppState, paths: &[String]) -> Result<Vec<(&'static str, Option<String>)>, String> {
    let locs = paths.iter().map(|p| resolve_path(&app.data_dir, p)).collect::<Result<Vec<_>, _>>()?;
    let mut out = Vec::new();
    for (loc, path) in locs.into_iter().zip(paths) {
        match std::fs::remove_file(&loc.abs) {
            Ok(()) => {}
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("删除 {path} 失败：{e}")),
        }
        remove_sidecar(&loc.abs);
        forget_thumb(&app.data_dir, path);
        out.push((loc.section, loc.plugin));
    }
    Ok(out)
}

/// A file name for an upload: the last part of what the page sent.
fn upload_name(name: &str) -> Result<String, String> {
    let n = name.rsplit(['/', '\\']).next().unwrap_or("").trim();
    if n.is_empty() || n.len() > 200 || n.starts_with('.') || n.chars().any(char::is_control) {
        return Err("文件名不对".into());
    }
    Ok(n.to_string())
}

async fn receive(file: &mut tokio::fs::File, body: Body) -> Result<u64, String> {
    let mut stream = body.into_data_stream();
    let mut total = 0u64;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("接收文件失败：{e}"))?;
        total += chunk.len() as u64;
        if total > MAX_UPLOAD {
            return Err(format!("文件太大（上限 {} MB）", MAX_UPLOAD >> 20));
        }
        file.write_all(&chunk).await.map_err(|e| e.to_string())?;
    }
    file.flush().await.map_err(|e| e.to_string())?;
    Ok(total)
}

/// Store an upload from the page in `uploads/`, under a free name if the name is taken.
/// Machines with a matching `uploads` sync pull it within seconds.
pub async fn upload(app: &AppState, name: &str, body: Body) -> Result<Item, String> {
    let name = upload_name(name)?;
    let base = uploads_dir(&app.data_dir);
    tokio::fs::create_dir_all(&base).await.map_err(|e| e.to_string())?;
    let tmp = base.join(format!(".upload-{}.cgpart", auth::random_token(12)));
    let mut file = tokio::fs::File::create(&tmp).await.map_err(|e| e.to_string())?;
    let received = receive(&mut file, body).await;
    drop(file);
    let size = match received {
        Ok(0) => Err("文件是空的".to_string()),
        other => other,
    };
    let size = match size {
        Ok(n) => n,
        Err(e) => {
            let _ = tokio::fs::remove_file(&tmp).await;
            return Err(e);
        }
    };
    let rel = if base.join(&name).exists() { free_name(&base, &name).ok_or("给文件起名失败")? } else { name };
    if let Err(e) = tokio::fs::rename(&tmp, base.join(&rel)).await {
        let _ = tokio::fs::remove_file(&tmp).await;
        return Err(e.to_string());
    }
    let mtime = std::fs::metadata(base.join(&rel)).map(|m| mtime_of(&m)).unwrap_or(0);
    Ok(item(&base, None, FileInfo { path: rel, size, mtime }))
}

// ---------- images: settings in the PNG, pixel size, thumbnails ----------

/// A text chunk of a PNG file; they come before the image data, so only the start is read.
fn png_text(path: &Path, key: &str) -> Option<String> {
    use std::io::{Read, Seek, SeekFrom};
    let mut f = std::fs::File::open(path).ok()?;
    let mut sig = [0u8; 8];
    f.read_exact(&mut sig).ok()?;
    if sig != *b"\x89PNG\r\n\x1a\n" {
        return None;
    }
    for _ in 0..64 {
        let mut head = [0u8; 8];
        f.read_exact(&mut head).ok()?;
        let len = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as usize;
        let kind = &head[4..8];
        if kind == b"IDAT" || kind == b"IEND" {
            return None;
        }
        if (kind == b"tEXt" || kind == b"iTXt") && len <= 8 << 20 {
            let mut data = vec![0u8; len];
            f.read_exact(&mut data).ok()?;
            f.seek(SeekFrom::Current(4)).ok()?;
            let nul = data.iter().position(|&b| b == 0)?;
            if data[..nul] != *key.as_bytes() {
                continue;
            }
            let rest = &data[nul + 1..];
            if kind == b"tEXt" {
                return Some(rest.iter().map(|&b| b as char).collect()); // Latin-1
            }
            // iTXt: compression flag, compression method, language\0, translated keyword\0, text
            if rest.len() < 2 || rest[0] != 0 {
                return None;
            }
            let mut parts = rest[2..].splitn(3, |&b| b == 0);
            let (_, _, text) = (parts.next()?, parts.next()?, parts.next()?);
            return String::from_utf8(text.to_vec()).ok();
        }
        f.seek(SeekFrom::Current(len as i64 + 4)).ok()?;
    }
    None
}

/// Pixel size of an image file, from its header.
fn image_pixels(path: &Path) -> Option<(u32, u32)> {
    image::ImageReader::open(path).and_then(|r| r.with_guessed_format()).ok()?.into_dimensions().ok()
}

/// What the library tells about an image besides its file: the settings that made it, its pixel size.
type ImageFacts = (Option<Value>, Option<(u32, u32)>);
type FactsCache = HashMap<PathBuf, (i64, u64, ImageFacts)>;
static FACTS: LazyLock<Mutex<FactsCache>> = LazyLock::new(Default::default);

/// Read from the file once per version of it (its time and size).
fn image_facts(path: &Path, mtime: i64, size: u64) -> ImageFacts {
    if let Some((m, s, facts)) = FACTS.lock().unwrap().get(path) {
        if *m == mtime && *s == size {
            return facts.clone();
        }
    }
    let png = path.extension().is_some_and(|e| e.eq_ignore_ascii_case("png"));
    let params = if png {
        png_text(path, PARAMS_KEY).and_then(|t| serde_json::from_str::<Value>(&t).ok()).filter(Value::is_object)
    } else {
        None
    };
    let facts = (params, image_pixels(path));
    let mut cache = FACTS.lock().unwrap();
    if cache.len() > 20_000 {
        cache.clear();
    }
    cache.insert(path.to_path_buf(), (mtime, size, facts.clone()));
    facts
}

fn thumb_prefix(path: &str) -> String {
    format!("{}-", &auth::sha256_hex(path.as_bytes())[..20])
}

fn remove_prefixed(dir: &Path, prefix: &str) {
    if let Ok(entries) = std::fs::read_dir(dir) {
        for e in entries.flatten() {
            if e.file_name().to_string_lossy().starts_with(prefix) {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
}

/// Drop the thumbnails of a library path (the file changed or went away).
pub fn forget_thumb(data_dir: &Path, path: &str) {
    remove_prefixed(&thumbs_dir(data_dir), &thumb_prefix(path));
}

static THUMB_SLOTS: LazyLock<tokio::sync::Semaphore> = LazyLock::new(|| tokio::sync::Semaphore::new(2));

/// Long side and JPEG quality of the picture the enlarged view shows.
const VIEW_MAX: u32 = 2048;
const VIEW_QUALITY: u8 = 90;

pub(crate) fn make_thumb(src: &Path, max: u32, quality: u8) -> Result<Vec<u8>, String> {
    let mut reader = image::ImageReader::open(src)
        .and_then(|r| r.with_guessed_format())
        .map_err(|e| format!("无法读取图片：{e}"))?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(16_384);
    limits.max_image_height = Some(16_384);
    limits.max_alloc = Some(1 << 30);
    reader.limits(limits);
    let img = reader.decode().map_err(|e| format!("无法解码图片：{e}"))?;
    // never enlarge a picture that already fits
    let small = if img.width() <= max && img.height() <= max { img } else { img.thumbnail(max, max) };
    let rgb = if small.color().has_alpha() {
        // transparent parts on white
        let rgba = small.to_rgba8();
        let mut out = image::RgbImage::new(rgba.width(), rgba.height());
        for (o, p) in out.pixels_mut().zip(rgba.pixels()) {
            let a = u32::from(p[3]);
            let mix = |c: u8| ((u32::from(c) * a + 255 * (255 - a)) / 255) as u8;
            *o = image::Rgb([mix(p[0]), mix(p[1]), mix(p[2])]);
        }
        out
    } else {
        small.to_rgb8()
    };
    let mut out = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, quality)
        .encode_image(&rgb)
        .map_err(|e| format!("生成缩略图失败：{e}"))?;
    Ok(out)
}

/// A small JPEG of an image item, made on first request and kept in `library/.thumbs/`.
/// Returns the bytes and their content type (a GIF is its own thumbnail).
/// With `view`, the picture at most `VIEW_MAX` px on the long side (for the enlarged view).
pub async fn thumbnail(app: &AppState, path: &str, view: bool) -> Result<Option<(Vec<u8>, &'static str)>, String> {
    let loc = resolve_path(&app.data_dir, path)?;
    if kind_of(path) != "image" {
        return Err("不是图片".into());
    }
    let meta = match tokio::fs::metadata(&loc.abs).await {
        Ok(m) if m.is_file() => m,
        _ => return Ok(None),
    };
    if ext_of(path) == "gif" {
        return tokio::fs::read(&loc.abs).await.map(|b| Some((b, "image/gif"))).map_err(|e| e.to_string());
    }
    let mtime = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
    let dir = thumbs_dir(&app.data_dir);
    let all = thumb_prefix(path);
    // view files carry their own name part, so the two sizes never collide
    let prefix = if view { format!("{all}view-") } else { all.clone() };
    let cached = dir.join(format!("{prefix}{mtime}-{}.jpg", meta.len()));
    if let Ok(b) = tokio::fs::read(&cached).await {
        return Ok(Some((b, "image/jpeg")));
    }
    let _slot = THUMB_SLOTS.acquire().await.map_err(|e| e.to_string())?;
    if let Ok(b) = tokio::fs::read(&cached).await {
        return Ok(Some((b, "image/jpeg"))); // made by another request while this one waited
    }
    let src = loc.abs;
    let bytes = tokio::task::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let b = if view { make_thumb(&src, VIEW_MAX, VIEW_QUALITY)? } else { make_thumb(&src, THUMB_MAX, 82)? };
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        // earlier versions of the file, of this size only
        if view {
            remove_prefixed(&dir, &prefix);
        } else if let Ok(entries) = std::fs::read_dir(&dir) {
            let view_prefix = format!("{all}view-");
            for e in entries.flatten() {
                let name = e.file_name().to_string_lossy().into_owned();
                if name.starts_with(&all) && !name.starts_with(&view_prefix) {
                    let _ = std::fs::remove_file(e.path());
                }
            }
        }
        let tmp = cached.with_extension("jpg.tmp");
        std::fs::write(&tmp, &b).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, &cached).map_err(|e| e.to_string())?;
        Ok(b)
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(Some((bytes, "image/jpeg")))
}

/// The `/api/library/thumb` answer: validators from the source picture's size and mtime plus the
/// size kind, so an unchanged picture is answered with 304 before anything is decoded.
pub async fn thumb_response(app: &AppState, path: &str, view: bool, v: Option<i64>, headers: &HeaderMap) -> Response {
    let loc = match resolve_path(&app.data_dir, path) {
        Ok(l) => l,
        Err(e) => return (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    };
    let meta = match tokio::fs::metadata(&loc.abs).await {
        Ok(m) if m.is_file() => m,
        _ => return StatusCode::NOT_FOUND.into_response(),
    };
    let mtime = mtime_of(&meta);
    let etag = format!("\"{:x}-{mtime:x}-{}\"", meta.len(), if view { "v" } else { "t" });
    let control = cache_control(v, mtime, "private, max-age=604800");
    if not_modified(headers, &etag, mtime) {
        return not_modified_response(&etag, mtime, control);
    }
    match thumbnail(app, path, view).await {
        Ok(Some((bytes, content_type))) => Response::builder()
            .header(header::CONTENT_TYPE, content_type)
            .header(header::CACHE_CONTROL, control)
            .header(header::ETAG, etag)
            .header(header::LAST_MODIFIED, http_date(mtime))
            .body(Body::from(bytes))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response()),
        Ok(None) => StatusCode::NOT_FOUND.into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

// ---------- new files wait for the user's verdict ----------

/// (plugin, file name) -> (keep it?, when the user said so).
type Verdicts = HashMap<(String, String), (bool, i64)>;
static VERDICTS: LazyLock<Mutex<Verdicts>> = LazyLock::new(Default::default);

#[derive(Serialize)]
pub struct Pending {
    /// Waiting files the panel has, oldest first.
    pub items: Vec<Item>,
    /// File names the user gave a verdict on lately: a page may still show one of them
    /// from the machine.
    pub decided: Vec<String>,
}

#[derive(Serialize, Default)]
pub struct Decided {
    /// The files kept right away: file name -> its library path.
    pub kept: HashMap<String, String>,
    pub discarded: usize,
    /// Files still on their way from the machine: the verdict is carried out when they arrive.
    pub waiting: usize,
}

enum Outcome {
    Kept(String),
    Discarded,
    /// The panel does not have the file (yet).
    Absent,
}

fn pending_name_ok(name: &str) -> bool {
    !name.contains('/') && safe_join(Path::new("x"), name).is_some()
}

/// The files of a plugin's `gen/new/` that the user has neither kept nor discarded yet.
pub fn pending(app: &AppState, plugin: &str) -> Result<Pending, String> {
    if !crate::plugins::valid_id(plugin) {
        return Err("插件 id 不对".into());
    }
    let base = generated_dir(&app.data_dir, plugin);
    let mut files = Vec::new();
    if let Some(dir) = safe_join(&base, PENDING_DIR.trim_end_matches('/')) {
        walk(&base, &dir, &mut files);
    }
    files.retain(|f| !is_sidecar(&f.path) && f.path.strip_prefix(PENDING_DIR).is_some_and(|name| !name.contains('/')));
    files.sort_by(|a, b| a.mtime.cmp(&b.mtime).then_with(|| a.path.cmp(&b.path)));
    let items = files.into_iter().map(|f| item(&base, Some(plugin), f)).collect();
    let now = now_ms();
    let decided = VERDICTS
        .lock()
        .unwrap()
        .iter()
        .filter(|entry| entry.0 .0 == plugin && now - entry.1 .1 < VERDICT_TTL_MS)
        .map(|entry| entry.0 .1.clone())
        .collect();
    Ok(Pending { items, decided })
}

/// The user's verdict on waiting files: keep them (they move up to `gen/`) or discard them.
pub fn decide(app: &AppState, plugin: &str, names: &[String], keep: bool) -> Result<Decided, String> {
    if !crate::plugins::valid_id(plugin) {
        return Err("插件 id 不对".into());
    }
    if names.iter().any(|n| !pending_name_ok(n)) {
        return Err("不是等待确认的文件".into());
    }
    let base = generated_dir(&app.data_dir, plugin);
    let now = now_ms();
    let mut out = Decided::default();
    // held until the verdicts are carried out: a file arriving meanwhile sees them (output_arrived)
    let mut verdicts = VERDICTS.lock().unwrap();
    verdicts.retain(|_, v| now - v.1 < VERDICT_TTL_MS);
    for name in names {
        verdicts.insert((plugin.to_string(), name.clone()), (keep, now));
        match carry_out(app, &base, plugin, name, keep)? {
            Outcome::Kept(path) => {
                out.kept.insert(name.clone(), path);
            }
            Outcome::Discarded => out.discarded += 1,
            Outcome::Absent => out.waiting += 1,
        }
    }
    Ok(out)
}

/// Carry out a verdict on a waiting file, if the panel has it.
fn carry_out(app: &AppState, base: &Path, plugin: &str, name: &str, keep: bool) -> Result<Outcome, String> {
    let rel = format!("{PENDING_DIR}{name}");
    let from = safe_join(base, &rel).ok_or("非法路径")?;
    if !from.is_file() {
        return Ok(Outcome::Absent);
    }
    let lib_path = |rel: &str| format!("generated/{plugin}/{rel}");
    if !keep {
        std::fs::remove_file(&from).map_err(|e| e.to_string())?;
        remove_sidecar(&from);
        forget_thumb(&app.data_dir, &lib_path(&rel));
        return Ok(Outcome::Discarded);
    }
    let mut kept = format!("{GEN_DIR}{name}");
    let mut to = safe_join(base, &kept).ok_or("非法路径")?;
    if same_file(&from, &to) {
        // the machine sent a file a second time that is kept already: one copy is enough
        std::fs::remove_file(&from).map_err(|e| e.to_string())?;
        remove_sidecar(&from);
        forget_thumb(&app.data_dir, &lib_path(&rel));
        return Ok(Outcome::Kept(lib_path(&kept)));
    }
    if to.exists() {
        kept = free_name(base, &kept).ok_or("给文件起名失败")?;
        to = safe_join(base, &kept).ok_or("非法路径")?;
    }
    std::fs::rename(&from, &to).map_err(|e| e.to_string())?;
    move_sidecar(&from, &to);
    forget_thumb(&app.data_dir, &lib_path(&rel));
    Ok(Outcome::Kept(lib_path(&kept)))
}

/// A sidecar arrived after its file had been kept (or discarded): it follows the file, which
/// may have been kept under a free name (`x-2.wav`).
fn sidecar_late(base: &Path, name: &str, keep: bool) -> Result<(), String> {
    let from = safe_join(base, &format!("{PENDING_DIR}{name}.json")).ok_or("非法路径")?;
    if !from.is_file() {
        return Ok(());
    }
    if !keep {
        return std::fs::remove_file(&from).map_err(|e| e.to_string());
    }
    let kept = format!("{GEN_DIR}{name}");
    let dest = std::iter::once(kept.clone())
        .chain((2..50).map(|n| numbered(&kept, n)))
        .filter_map(|r| safe_join(base, &r))
        .find(|p| p.is_file() && !sidecar_abs(p).exists());
    match dest {
        Some(p) => std::fs::rename(&from, sidecar_abs(&p)).map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

/// A generated file arrived from a machine (`rel` below the plugin's folder): carry out the
/// verdict the user gave meanwhile. For a sidecar, the verdict given to its file.
pub fn output_arrived(app: &AppState, plugin: &str, rel: &str) {
    let Some(name) = rel.strip_prefix(PENDING_DIR) else { return };
    if name.contains('/') {
        return;
    }
    let side = is_sidecar(name);
    let name = if side { name.strip_suffix(".json").unwrap_or(name) } else { name };
    let verdicts = VERDICTS.lock().unwrap();
    let Some(&(keep, _)) = verdicts.get(&(plugin.to_string(), name.to_string())) else { return };
    let base = generated_dir(&app.data_dir, plugin);
    let waiting = safe_join(&base, &format!("{PENDING_DIR}{name}")).is_some_and(|p| p.is_file());
    let done = if side && !waiting { sidecar_late(&base, name, keep) } else { carry_out(app, &base, plugin, name, keep).map(|_| ()) };
    if let Err(e) = done {
        app.log("warn", format!("处理刚传回面板的文件 {name} 失败：{e}"));
    }
}

// ---------- title and text of an item ----------

const TITLE_MAX: usize = 80;
const TEXT_MAX: usize = 2000;

/// The limits of `PUT /api/library/meta`.
pub fn check_meta(title: Option<&str>, text: Option<&str>) -> Result<(), String> {
    if let Some(t) = title {
        if t.chars().count() > TITLE_MAX {
            return Err(format!("名称最多 {TITLE_MAX} 个字"));
        }
        if t.chars().any(char::is_control) {
            return Err("名称只能写一行".into());
        }
    }
    if text.is_some_and(|t| t.chars().count() > TEXT_MAX) {
        return Err(format!("文字最多 {TEXT_MAX} 个字"));
    }
    Ok(())
}

/// A sidecar with `title` and `text` set, cleared (empty) or left alone (None); other keys kept.
fn apply_meta(side: Option<Value>, title: Option<&str>, text: Option<&str>) -> Value {
    let mut obj = match side {
        Some(Value::Object(m)) => m,
        _ => Map::new(),
    };
    obj.entry("v").or_insert(json!(1));
    for (key, val) in [("title", title), ("text", text)] {
        match val.map(str::trim) {
            Some("") => {
                obj.remove(key);
            }
            Some(t) => {
                obj.insert(key.to_string(), json!(t));
            }
            None => {}
        }
    }
    Value::Object(obj)
}

/// Nothing but the version is left: the sidecar is not needed.
fn is_bare(side: &Value) -> bool {
    side.as_object().is_some_and(|o| o.keys().all(|k| k == "v"))
}

/// Set an item's title and/or text (its sidecar). An empty string clears; None leaves it.
pub fn set_meta(app: &AppState, path: &str, title: Option<String>, text: Option<String>) -> Result<Item, String> {
    check_meta(title.as_deref(), text.as_deref())?;
    let loc = resolve_path(&app.data_dir, path)?;
    let meta = std::fs::metadata(&loc.abs).map_err(|_| "文件不存在".to_string())?;
    if !meta.is_file() || is_sidecar(path) || !matches!(kind_of(path), "image" | "audio" | "video") {
        return Err("这个文件不能设名称或文字".into());
    }
    let side = apply_meta(read_sidecar(&loc.abs), title.as_deref(), text.as_deref());
    if is_bare(&side) {
        remove_sidecar(&loc.abs);
    } else {
        write_sidecar(&loc.abs, &side)?;
    }
    let (base, rel) = match &loc.plugin {
        Some(p) => (generated_dir(&app.data_dir, p), path.splitn(3, '/').nth(2).unwrap_or("")),
        None => (uploads_dir(&app.data_dir), path.strip_prefix("uploads/").unwrap_or("")),
    };
    let info = FileInfo { path: rel.to_string(), size: meta.len(), mtime: mtime_of(&meta) };
    Ok(item(&base, loc.plugin.as_deref(), info))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A fresh empty folder under the system temp dir.
    fn temp_dir(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("cg-lib-{tag}-{}-{nanos}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn library_index_reuses_the_scan_and_invalidates_before_a_reload() {
        let dir = temp_dir("index");
        let app = AppState::new(dir.clone(), Default::default(), String::new(), String::new());
        for plugin in ["aa", "bb"] {
            let base = generated_dir(&dir, plugin);
            std::fs::create_dir_all(base.join(PENDING_DIR)).unwrap();
            for name in ["gen/a.wav", "gen/a.wav.json", "gen/new/wait.wav", "other.txt"] {
                std::fs::write(base.join(name), b"test").unwrap();
            }
        }
        let uploads = uploads_dir(&dir);
        std::fs::create_dir_all(&uploads).unwrap();
        std::fs::write(uploads.join("one.wav"), b"test").unwrap();
        let mut query = Query { limit: 1, ..Default::default() };
        let first = list(&app, &query).unwrap();
        assert_eq!(first.total, 5);
        let snapshot = app.library_index.snapshot(false);
        std::fs::write(uploads.join("two.wav"), b"test").unwrap();
        query.offset = 1;
        let second = list(&app, &query).unwrap();
        assert_eq!(second.total, 5);
        assert_ne!(first.items[0].path, second.items[0].path);
        assert!(Arc::ptr_eq(&snapshot, &app.library_index.snapshot(false)));
        query.plugin = Some("bb".into());
        query.mine = true;
        query.offset = 0;
        assert_eq!(list(&app, &query).unwrap().items[0].path, "generated/bb/gen/a.wav");
        query = Query { section: Some("uploads".into()), refresh: true, limit: 60, ..Default::default() };
        assert_eq!(list(&app, &query).unwrap().total, 2);
        query.refresh = false;
        std::fs::remove_file(uploads.join("one.wav")).unwrap();
        push(&app, "uploads", None, None);
        assert_eq!(list(&app, &query).unwrap().total, 1);
        let active = app.library_index.snapshot(false);
        assert!(!Arc::ptr_eq(&snapshot, &active));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn concurrent_uploads_of_the_same_name_do_not_share_partial_files() {
        let dir = temp_dir("chunks");
        let put = |source: &str, offset: u64, data: &[u8]| put_chunk(&dir, "x.png", source, offset, 4, 1000, data);
        assert!(put("a", 0, b"ab").unwrap().is_none());
        assert!(put("b", 0, b"xy").unwrap().is_none());
        assert!(put("c", 2, b"zz").is_err());
        assert!(put("b", u64::MAX, b"zz").is_err());
        let a = put("a", 2, b"cd").unwrap().unwrap();
        let b = put("b", 2, b"zw").unwrap().unwrap();
        assert_eq!(std::fs::read(a).unwrap(), b"abcd");
        assert_eq!(std::fs::read(b).unwrap(), b"xyzw");
        assert!(list_files(&dir).is_empty());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn output_names_belong_to_the_deployment_that_sent_the_file() {
        let dir = temp_dir("outputs");
        let first = OutputNames::default();
        let second = OutputNames::default();
        let place = |names: &OutputNames, data: &[u8]| {
            let size = data.len() as u64;
            let tmp = put_chunk(&dir, "x.png", "fixture", 0, size, 1000, data).unwrap().unwrap();
            names.place("images", &dir, "x.png", &tmp, size, 1000).unwrap()
        };
        assert_eq!(place(&first, b"one"), "x.png");
        assert_eq!(place(&second, b"another"), "x-2.png");
        assert_eq!(place(&second, b"edited"), "x-2.png");
        assert_eq!(place(&OutputNames::default(), b"one"), "x.png");
        assert_eq!(std::fs::read(dir.join("x.png")).unwrap(), b"one");
        assert_eq!(std::fs::read(dir.join("x-2.png")).unwrap(), b"edited");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn audio_kinds_and_content_types() {
        for ext in ["wav", "mp3", "flac", "ogg", "m4a", "opus", "aac", "weba", "WAV"] {
            assert_eq!(kind_of(&format!("a/x.{ext}")), "audio", "{ext}");
        }
        assert_eq!(kind_of("x.webm"), "video");
        assert_eq!(kind_of("x.png"), "image");
        assert_eq!(kind_of("x.json"), "text");
        assert_eq!(content_type("x.aac"), "audio/aac");
        assert_eq!(content_type("x.weba"), "audio/webm");
        assert_eq!(content_type("x.wav"), "audio/wav");
        assert_eq!(content_type("x.webm"), "video/webm");
    }

    #[test]
    fn sidecars_are_recognised_by_name() {
        assert!(is_sidecar("cat.wav.json"));
        assert!(is_sidecar("gen/new/a.PNG.json") || is_sidecar("gen/new/a.png.json"));
        assert!(is_sidecar("x.mp4.json"));
        assert!(!is_sidecar("notes.json"));
        assert!(!is_sidecar("cat.wav"));
        assert!(!is_sidecar("data.txt.json"));
        assert!(!is_sidecar(".json"));
    }

    #[test]
    fn sidecar_read_write_delete() {
        let dir = temp_dir("side");
        let file = dir.join("cat.wav");
        std::fs::write(&file, b"RIFF").unwrap();
        assert!(read_sidecar(&file).is_none());
        let v = json!({ "v": 1, "params": { "plugin": "tts" }, "title": "小明", "extra": [1] });
        write_sidecar(&file, &v).unwrap();
        assert!(dir.join("cat.wav.json").is_file());
        assert!(!dir.join("cat.wav.json.cgpart").exists());
        assert_eq!(read_sidecar(&file), Some(v));
        // not an object, or too big: no sidecar
        std::fs::write(dir.join("cat.wav.json"), b"[1]").unwrap();
        assert!(read_sidecar(&file).is_none());
        std::fs::write(dir.join("cat.wav.json"), vec![b' '; (SIDECAR_MAX + 1) as usize]).unwrap();
        assert!(read_sidecar(&file).is_none());
        write_sidecar(&file, &json!({ "v": 1 })).unwrap();
        let moved = dir.join("dog.wav");
        std::fs::rename(&file, &moved).unwrap();
        move_sidecar(&file, &moved);
        assert!(read_sidecar(&moved).is_some() && read_sidecar(&file).is_none());
        remove_sidecar(&moved);
        assert!(read_sidecar(&moved).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn listing_hides_sidecars_and_attaches_meta() {
        let dir = temp_dir("list");
        std::fs::write(dir.join("a.wav"), b"RIFF").unwrap();
        std::fs::write(dir.join("b.mp3"), b"ID3").unwrap();
        std::fs::write(dir.join("notes.json"), b"{}").unwrap();
        let side = json!({ "v": 1, "params": { "v": 1, "mode": "speak" }, "title": "小明（温柔）", "text": "大家好" });
        std::fs::write(dir.join("a.wav.json"), side.to_string()).unwrap();
        // a sidecar whose file is not there (yet) is hidden as well
        std::fs::write(dir.join("later.wav.json"), b"{}").unwrap();
        let mut names: Vec<String> = visible_files(&dir).into_iter().map(|f| f.path).collect();
        names.sort();
        assert_eq!(names, ["a.wav", "b.mp3", "notes.json"]);
        let a = list_files(&dir).into_iter().find(|f| f.path == "a.wav").unwrap();
        let it = item(&dir, None, a);
        assert_eq!(it.kind, "audio");
        assert_eq!(it.title.as_deref(), Some("小明（温柔）"));
        assert_eq!(it.text.as_deref(), Some("大家好"));
        assert_eq!(it.params, Some(json!({ "v": 1, "mode": "speak" })));
        let b = list_files(&dir).into_iter().find(|f| f.path == "b.mp3").unwrap();
        let it = item(&dir, None, b);
        assert!(it.title.is_none() && it.text.is_none() && it.params.is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn meta_limits() {
        assert!(check_meta(Some("小明"), Some("你好\n世界")).is_ok());
        assert!(check_meta(Some(&"字".repeat(80)), Some(&"字".repeat(2000))).is_ok());
        assert!(check_meta(Some(&"字".repeat(81)), None).is_err());
        assert!(check_meta(None, Some(&"字".repeat(2001))).is_err());
        assert!(check_meta(Some("两\n行"), None).is_err());
        assert!(check_meta(Some(""), Some("")).is_ok());
        assert!(check_meta(None, None).is_ok());
    }

    #[test]
    fn meta_applies_sets_clears_and_keeps() {
        let base = json!({ "v": 1, "params": { "mode": "speak" }, "title": "旧", "text": "字", "extra": true });
        let v = apply_meta(Some(base.clone()), Some(" 新 "), None);
        assert_eq!(v["title"], "新");
        assert_eq!(v["text"], "字");
        assert_eq!(v["extra"], true);
        assert_eq!(v["params"]["mode"], "speak");
        let v = apply_meta(Some(base), Some(""), Some("  "));
        assert!(v.get("title").is_none() && v.get("text").is_none());
        assert_eq!(v["extra"], true);
        let v = apply_meta(None, Some("x"), None);
        assert_eq!(v, json!({ "v": 1, "title": "x" }));
        assert!(is_bare(&apply_meta(None, Some(""), None)));
        assert!(!is_bare(&v));
    }

    #[test]
    fn numbered_names_follow_free_name() {
        assert_eq!(numbered("gen/x.wav", 2), "gen/x-2.wav");
        assert_eq!(numbered("x", 3), "x-3");
        let dir = temp_dir("free");
        std::fs::write(dir.join("x.wav"), b"a").unwrap();
        assert_eq!(free_name(&dir, "x.wav").as_deref(), Some("x-2.wav"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
