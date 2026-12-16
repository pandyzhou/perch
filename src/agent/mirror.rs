//! Receive and serve a plugin's static mirror. The plugin page itself stays behind the proxy.

use std::{io, path::{Path, PathBuf}, sync::LazyLock};

use axum::{
    http::{header, Method},
    response::{IntoResponse, Response},
};
use chrono::{FixedOffset, TimeZone, Utc};

use crate::{auth, library, plugins, state::{Acct, AppState}};

// ---------- the service's static files, mirrored on the panel ----------

fn static_root(data_dir: &Path, plugin: &str) -> PathBuf {
    data_dir.join("plugin-static").join(plugin)
}

fn valid_version(v: &str) -> bool {
    !v.is_empty() && v.len() <= 40 && v.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

/// Static mirror calls are for deployments whose plugin allows a mirror.
pub fn mirror_allowed(acct: &Acct, session: &str, plugin: &str) -> Result<(), String> {
    let map = acct.rt.agents.lock().unwrap();
    match map.get(session).and_then(|m| m.instances.get(plugin)) {
        None => Err("这台机器上没有部署这个插件".into()),
        Some(i) if !i.mirror => Err("这个插件没有开启静态文件镜像（web_ui.mirror）".into()),
        Some(_) => Ok(()),
    }
}

pub fn has_static(app: &AppState, plugin: &str, version: &str) -> bool {
    plugins::valid_id(plugin)
        && valid_version(version)
        && static_root(&app.data_dir, plugin).join(version).join("index.html").is_file()
}

/// Receive a mirror as a .tgz in chunks; it is unpacked once complete.
pub fn put_static_chunk(
    app: &AppState,
    plugin: &str,
    uploader: &str,
    version: &str,
    offset: u64,
    total: u64,
    data: &[u8],
) -> Result<bool, String> {
    use std::io::Write;
    if !plugins::valid_id(plugin) || !valid_version(version) || total > 512 << 20 || offset + data.len() as u64 > total {
        return Err("版本号无效或文件太大".into());
    }
    let root = static_root(&app.data_dir, plugin);
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let upload = root.join(format!(".upload-{version}-{uploader}.tgz"));
    let opened = if offset == 0 {
        std::fs::File::create(&upload)
    } else {
        let len = std::fs::metadata(&upload).map(|m| m.len()).unwrap_or(u64::MAX);
        if len != offset {
            return Err("分块顺序不对，请从头重传".into());
        }
        std::fs::OpenOptions::new().append(true).open(&upload)
    };
    let mut f = opened.map_err(|e| e.to_string())?;
    f.write_all(data).map_err(|e| e.to_string())?;
    drop(f);
    if offset + (data.len() as u64) < total {
        return Ok(false);
    }
    let result = unpack_static(&root, version, &upload);
    let _ = std::fs::remove_file(&upload);
    result.map(|()| true)
}

fn unpack_static(root: &Path, version: &str, tgz: &Path) -> Result<(), String> {
    let tmp = root.join(format!(".tmp-{version}-{}", auth::random_token(8)));
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let unpacked = (|| -> io::Result<()> {
        let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(std::fs::File::open(tgz)?));
        for entry in archive.entries()? {
            let mut entry = entry?;
            // plain files and directories only: no links that could point outside the mirror
            let kind = entry.header().entry_type();
            if kind.is_file() || kind.is_dir() {
                // false = skipped because the path would leave the target directory
                let _ = entry.unpack_in(&tmp)?;
            }
        }
        Ok(())
    })();
    if let Err(e) = unpacked {
        let _ = std::fs::remove_dir_all(&tmp);
        return Err(format!("解压静态文件失败：{e}"));
    }
    if !tmp.join("index.html").is_file() {
        let _ = std::fs::remove_dir_all(&tmp);
        return Err("静态文件压缩包里没有 index.html".into());
    }
    let dst = root.join(version);
    let _ = std::fs::remove_dir_all(&dst);
    std::fs::rename(&tmp, &dst).map_err(|e| e.to_string())?;
    // keep the three most recent versions
    if let Ok(entries) = std::fs::read_dir(root) {
        let mut dirs: Vec<(std::time::SystemTime, PathBuf)> = entries
            .flatten()
            .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false) && !e.file_name().to_string_lossy().starts_with('.'))
            .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
            .collect();
        dirs.sort_by_key(|a| std::cmp::Reverse(a.0));
        for (_, old) in dirs.into_iter().skip(3) {
            let _ = std::fs::remove_dir_all(old);
        }
    }
    Ok(())
}

/// The agent says the service of this deployment runs this (mirrored) version.
pub fn activate_static(acct: &Acct, session: &str, plugin: &str, version: &str) -> Result<(), String> {
    if !has_static(&acct.app, plugin, version) {
        return Err("面板上没有这个版本的静态文件".into());
    }
    let found = {
        let mut map = acct.rt.agents.lock().unwrap();
        match map.get_mut(session).and_then(|m| m.instances.get_mut(plugin)) {
            Some(i) => {
                i.static_version = Some(version.to_string());
                true
            }
            None => false,
        }
    };
    if !found {
        return Err("这台机器上没有部署这个插件".into());
    }
    acct.persist_runtime(session, "更新静态资源版本");
    Ok(())
}

fn static_mime(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json",
        "svg" => "image/svg+xml",
        "wasm" => "application/wasm",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "ico" => "image/x-icon",
        "txt" => "text/plain; charset=utf-8",
        _ => library::content_type(path),
    }
}

/// Build files of a page: the name carries a content hash, so they never change.
pub(super) static HASHED_ASSET: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(r"^/assets/[^/?]+-[A-Za-z0-9_-]{8,}\.(?:js|mjs|css|woff2?|ttf|wasm)(?:\?.*)?$").unwrap()
});

/// The page a plugin's own UI starts with, of the path a request asks for.
pub(super) fn is_page(path: &str) -> bool {
    matches!(path.split('?').next().unwrap_or("/"), "/" | "/index.html")
}

/// What stands before the title of a plugin's own page (ComfyUI), so that the browser tabs of
/// several machines tell apart: the machine's GPU and when it was grabbed, `L4 12-13 19:11`.
pub(super) fn tab_label(label: &str, since_ms: i64, zone: FixedOffset) -> String {
    let gpu = label.trim();
    let gpu = gpu.strip_prefix("GPU ").or_else(|| gpu.strip_prefix("TPU ")).unwrap_or(gpu);
    let gpu = gpu.split('（').next().unwrap_or(gpu).trim();
    let at = Utc.timestamp_millis_opt(since_ms).single().unwrap_or_else(Utc::now).with_timezone(&zone);
    format!("{gpu} {}", at.format("%m-%d %H:%M"))
}

/// The tab label of a machine this account holds.
pub(super) fn machine_tab_label(acct: &Acct, session: &str) -> Option<String> {
    let m = acct.pick_machine(Some(session)).ok()?;
    Some(tab_label(&m.label, m.since, crate::openai::tz_offset()))
}

/// Scripts for the top-level page only. The workflow module is panel code, never supplied
/// by a plugin, and belongs exclusively on the stable machine-wide entry point.
#[derive(Clone, Copy)]
pub(super) struct PageScripts<'a> {
    pub label: Option<&'a str>,
    pub comfy: bool,
}

pub(super) fn with_tab_label(html: &[u8], scripts: PageScripts<'_>) -> Option<Vec<u8>> {
    let text = std::str::from_utf8(html).ok()?;
    // ASCII lowercasing keeps every byte where it is
    let at = text.to_ascii_lowercase().find("</head>")?;
    let mut out = String::with_capacity(text.len() + 512);
    out.push_str(&text[..at]);
    if let Some(label) = scripts.label {
        let prefix = serde_json::to_string(&format!("{label} · ")).ok()?.replace('<', "\\u003c");
        out.push_str(&format!(
            "<script>(()=>{{const p={prefix};const f=()=>{{if(!document.title.startsWith(p))document.title=p+document.title;}};\
             f();new MutationObserver(f).observe(document.head,{{subtree:true,childList:true,characterData:true}});}})();</script>"
        ));
    }
    if scripts.comfy {
        out.push_str(concat!("<script type=\"module\">\n", include_str!("../comfy_tabs.js"), "\n</script>"));
    }
    out.push_str(&text[at..]);
    Some(out.into_bytes())
}

/// A GET for the page of a deployment with a mirror is served from the mirror when it has the
/// file (but paths of `mirror_skip`). The page itself gets the machine's tab label.
pub(super) async fn serve_static(
    app: &AppState,
    plugin: &str,
    version: Option<&str>,
    mirror_skip: &[String],
    method: &Method,
    path: &str,
    scripts: Option<PageScripts<'_>>,
) -> Option<Response> {
    if *method != Method::GET && *method != Method::HEAD {
        return None;
    }
    let version = version?;
    let clean = path.split('?').next().unwrap_or("/");
    if clean.contains('%') || mirror_skip.iter().any(|p| clean.starts_with(p.as_str())) {
        return None;
    }
    let rel = if clean == "/" { "index.html" } else { clean.trim_start_matches('/') };
    let file = library::safe_join(&static_root(&app.data_dir, plugin).join(version), rel)?;
    let bytes = tokio::fs::read(&file).await.ok()?;
    let bytes = match scripts.filter(|_| rel == "index.html") {
        Some(s) => with_tab_label(&bytes, s).unwrap_or(bytes),
        None => bytes,
    };
    let cache = if HASHED_ASSET.is_match(path) { "private, max-age=31536000, immutable" } else { "no-cache" };
    Some(([(header::CONTENT_TYPE, static_mime(rel)), (header::CACHE_CONTROL, cache)], bytes).into_response())
}
