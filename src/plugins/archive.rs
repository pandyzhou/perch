//! Plugin zip installation and export, and the tarball sent to a machine.

use std::{
    collections::HashSet,
    io::{Read, Write},
    path::Path,
    time::{Duration, UNIX_EPOCH},
};

use crate::state::AppState;
use super::{
    builtin::undismiss, check_manifest, check_rel_path, get,
    packages::{load_dir, plugin_files, swap_in, temp_dir, MAX_FILES, MAX_TOTAL},
    plugins_root, problems_error, reload, Problem, MANIFEST,
};

/// Unpack a plugin zip into `dst`: `plugin.yaml` at the root, or in the zip's only top-level
/// folder (GitHub archives).
fn unpack_zip(bytes: &[u8], dst: &Path) -> Result<(), String> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| format!("不是有效的 zip 文件：{e}"))?;
    let mut entries: Vec<(usize, String)> = Vec::new();
    for i in 0..zip.len() {
        let f = zip.by_index(i).map_err(|e| format!("读取 zip 失败：{e}"))?;
        let name = f.name().to_string();
        if f.is_dir() || name.starts_with("__MACOSX/") || name.rsplit('/').next() == Some(".DS_Store") {
            continue;
        }
        if f.unix_mode().is_some_and(|m| (m & 0o170000) == 0o120000) {
            return Err(format!("压缩包里不能有链接：{name}"));
        }
        entries.push((i, name));
    }
    if entries.len() > MAX_FILES {
        return Err(format!("文件太多：{} 个（上限 {MAX_FILES} 个）", entries.len()));
    }
    let prefix = if entries.iter().any(|e| e.1 == MANIFEST) {
        String::new()
    } else {
        let tops: HashSet<&str> = entries.iter().map(|e| e.1.split('/').next().unwrap_or("")).collect();
        let top = match tops.into_iter().collect::<Vec<_>>().as_slice() {
            [top] => top.to_string(),
            _ => String::new(),
        };
        let manifest = format!("{top}/{MANIFEST}");
        if top.is_empty() || !entries.iter().any(|e| e.1 == manifest) {
            return Err("压缩包里没有 plugin.yaml（要放在根目录，或唯一的顶层文件夹里）".into());
        }
        format!("{top}/")
    };
    let mut total = 0u64;
    for (i, name) in entries {
        let rel = name.strip_prefix(&prefix).unwrap_or(&name).to_string();
        check_rel_path(&rel)?;
        let mut f = zip.by_index(i).map_err(|e| format!("读取 zip 失败：{e}"))?;
        if total + f.size() > MAX_TOTAL {
            return Err(format!("解压后太大（上限 {} MB）", MAX_TOTAL >> 20));
        }
        let target = dst.join(&rel);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut out = std::fs::File::create(&target).map_err(|e| format!("写入 {rel} 失败：{e}"))?;
        let mut limited = (&mut f).take(MAX_TOTAL - total + 1);
        let n = std::io::copy(&mut limited, &mut out).map_err(|e| format!("解压 {rel} 失败：{e}"))?;
        total += n;
        if total > MAX_TOTAL {
            return Err(format!("解压后太大（上限 {} MB）", MAX_TOTAL >> 20));
        }
    }
    Ok(())
}

pub enum InstallError {
    /// The package is not a valid plugin.
    Invalid { error: String, problems: Vec<Problem> },
    /// A plugin with this id is installed; repeat with overwrite.
    Exists { id: String, installed_version: String, new_version: String },
    Other(String),
}

pub struct Installation {
    pub id: String,
    pub name: String,
    pub version: String,
    pub replaced: bool,
}

/// Install a plugin from a zip. Machines running an older version keep running it.
pub fn install_zip(app: &AppState, bytes: &[u8], overwrite: bool) -> Result<Installation, InstallError> {
    let tmp = temp_dir(&app.data_dir).map_err(InstallError::Other)?;
    let result = install_unpacked(app, bytes, &tmp, overwrite);
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&tmp);
    }
    result
}

fn install_unpacked(app: &AppState, bytes: &[u8], tmp: &Path, overwrite: bool) -> Result<Installation, InstallError> {
    unpack_zip(bytes, tmp).map_err(|e| InstallError::Invalid { error: e, problems: Vec::new() })?;
    let text = std::fs::read_to_string(tmp.join(MANIFEST))
        .map_err(|_| InstallError::Invalid { error: "plugin.yaml 不是 UTF-8 文本".into(), problems: Vec::new() })?;
    let (manifest, problems) = check_manifest(&text, None);
    let manifest = match manifest {
        Some(m) if problems.is_empty() => m,
        _ => return Err(InstallError::Invalid { error: problems_error(&problems), problems }),
    };
    let checked = load_dir(tmp, &manifest.id);
    if !checked.problems.is_empty() {
        let problems = checked.problems;
        return Err(InstallError::Invalid { error: problems_error(&problems), problems });
    }
    let existing = get(app, &manifest.id);
    let root = plugins_root(&app.data_dir);
    let replaced = root.join(&manifest.id).exists();
    if replaced && !overwrite {
        return Err(InstallError::Exists {
            id: manifest.id.clone(),
            installed_version: existing.map(|i| i.version()).unwrap_or_default(),
            new_version: manifest.version.clone(),
        });
    }
    swap_in(&root, &manifest.id, tmp).map_err(InstallError::Other)?;
    // a package from the user is never "an unedited built-in"
    if app.plugin_configs().get(&manifest.id).is_some_and(|c| c.builtin_sig.is_some()) {
        let _ = app.update_config(|c| {
            if let Some(p) = c.plugins.get_mut(&manifest.id) {
                p.builtin_sig = None;
            }
            Ok(())
        });
    }
    undismiss(app, &manifest.id);
    reload(app, &manifest.id);
    Ok(Installation { id: manifest.id, name: manifest.name, version: manifest.version, replaced })
}

/// Download a plugin zip (https only, at most 50 MB, 60 s).
pub async fn fetch_zip(url: &str) -> Result<Vec<u8>, String> {
    let u = reqwest::Url::parse(url.trim()).map_err(|_| "链接格式不对".to_string())?;
    if u.scheme() != "https" {
        return Err("只支持 https 链接".into());
    }
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 {
                attempt.error("重定向次数太多")
            } else if attempt.url().scheme() != "https" {
                attempt.error("重定向到了不是 https 的地址")
            } else {
                attempt.follow()
            }
        }))
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;
    let mut resp = client
        .get(u)
        .header("User-Agent", "colab-grabber")
        .send()
        .await
        .map_err(|e| format!("下载失败：{e}"))?;
    if !resp.status().is_success() {
        return Err(format!("下载失败：HTTP {}", resp.status()));
    }
    if resp.content_length().is_some_and(|n| n > MAX_TOTAL) {
        return Err(format!("文件太大（上限 {} MB）", MAX_TOTAL >> 20));
    }
    let mut out = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("下载失败：{e}"))? {
        out.extend_from_slice(&chunk);
        if out.len() as u64 > MAX_TOTAL {
            return Err(format!("文件太大（上限 {} MB）", MAX_TOTAL >> 20));
        }
    }
    Ok(out)
}

/// A zip of the plugin's files with a top-level `<id>/` folder, and its file name.
pub fn export_zip(app: &AppState, id: &str) -> Result<(Vec<u8>, String), String> {
    let inst = get(app, id).ok_or("插件没有安装")?;
    let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::<u8>::new()));
    for (rel, _) in plugin_files(&inst.dir) {
        let data = std::fs::read(inst.dir.join(&rel)).map_err(|e| format!("读取 {rel} 失败：{e}"))?;
        let options =
            zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        w.start_file(format!("{id}/{rel}"), options).map_err(|e| e.to_string())?;
        w.write_all(&data).map_err(|e| e.to_string())?;
    }
    let cursor = w.finish().map_err(|e| e.to_string())?;
    let version: String =
        inst.version().chars().map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' { c } else { '_' }).collect();
    let name = if version.is_empty() { format!("{id}.zip") } else { format!("{id}-{version}.zip") };
    Ok((cursor.into_inner(), name))
}

/// The plugin's current files as a .tgz for the machine agent, and their signature.
pub fn package(app: &AppState, id: &str) -> Result<(Vec<u8>, String), String> {
    let inst = get(app, id).ok_or("插件没有安装")?;
    let gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    let mut builder = tar::Builder::new(gz);
    for (rel, _) in plugin_files(&inst.dir) {
        let path = inst.dir.join(&rel);
        let data = std::fs::read(&path).map_err(|e| format!("读取 {rel} 失败：{e}"))?;
        let mtime = std::fs::metadata(&path)
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let mut header = tar::Header::new_gnu();
        header.set_size(data.len() as u64);
        // a script with a shebang can be run directly
        header.set_mode(if data.starts_with(b"#!") { 0o755 } else { 0o644 });
        header.set_mtime(mtime);
        header.set_cksum();
        builder.append_data(&mut header, &rel, data.as_slice()).map_err(|e| e.to_string())?;
    }
    let gz = builder.into_inner().map_err(|e| e.to_string())?;
    let bytes = gz.finish().map_err(|e| e.to_string())?;
    Ok((bytes, inst.sig.clone()))
}
