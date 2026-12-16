//! Agent file transfer. The library owns output names, metadata and pending decisions.

use std::{io, path::PathBuf, sync::Arc};

use serde_json::Value;

use crate::{library, plugins, state::{Acct, AppState}};

/// Where the files of one of a deployment's syncs are kept on the panel.
pub struct SyncTarget {
    pub mode: String,
    sync: String,
    source: String,
    base: PathBuf,
    kinds: Vec<String>,
    max_file: u64,
    outputs: Arc<library::OutputNames>,
}

impl SyncTarget {
    /// An `uploads` sync only takes the kinds it declares.
    fn kind_ok(&self, rel: &str) -> bool {
        self.mode != "uploads" || self.kinds.is_empty() || self.kinds.iter().any(|k| k == library::kind_of(rel))
    }
}

/// The sync a file call is about. Refused unless the machine has a deployment of the plugin
/// and that deployment declares the sync.
pub fn sync_target(acct: &Acct, session: &str, plugin: &str, sync: &str) -> Result<SyncTarget, String> {
    if !plugins::valid_id(plugin) || !plugins::valid_short(sync) {
        return Err("插件或同步的名字不对".into());
    }
    let (decl, outputs, source, comfy_user) = {
        let map = acct.rt.agents.lock().unwrap();
        let inst = map.get(session).and_then(|m| m.instances.get(plugin)).ok_or("这台机器上没有部署这个插件")?;
        let decl = inst.frozen
            .get("syncs")
            .and_then(Value::as_array)
            .and_then(|list| list.iter().find(|s| s.get("name").and_then(Value::as_str) == Some(sync)))
            .cloned();
        let source = format!("{}/{session}/{plugin}/{sync}/{}", acct.id(), inst.nonce);
        // Authorize and isolate partial uploads by the real deployment. Only the final
        // shared user folder is common, at the location older MOSS installs already use.
        (decl, inst.outputs.clone(), source, sync == "user" && inst.comfy_workflow().is_some())
    };
    let decl = decl.ok_or("插件没有声明这个同步")?;
    let mode = decl.get("mode").and_then(Value::as_str).unwrap_or("").to_string();
    let kinds = decl
        .get("kinds")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|k| k.as_str().map(str::to_string)).collect())
        .unwrap_or_default();
    let max_file = decl.get("max_file").and_then(Value::as_u64).unwrap_or(200 << 20);
    let data = &acct.app.data_dir;
    let base = match mode.as_str() {
        "shared" => plugins::shared_dir(data, if comfy_user { "moss-image" } else { plugin }, sync),
        "uploads" => library::uploads_dir(data),
        "outputs" => library::generated_dir(data, plugin),
        _ => return Err("未知的同步方式".into()),
    };
    Ok(SyncTarget { mode, base, kinds, max_file, sync: sync.to_string(), outputs, source })
}

/// The panel's files of a `shared` or `uploads` sync.
pub fn sync_files(t: &SyncTarget) -> Result<Vec<library::FileInfo>, String> {
    if t.mode == "outputs" {
        return Err("outputs 同步只从机器传到面板".into());
    }
    let mut files = library::list_files(&t.base);
    files.retain(|f| t.kind_ok(&f.path));
    Ok(files)
}

pub fn sync_read(t: &SyncTarget, rel: &str) -> Result<Option<Vec<u8>>, String> {
    if t.mode == "outputs" {
        return Err("outputs 同步只从机器传到面板".into());
    }
    if !t.kind_ok(rel) {
        return Ok(None);
    }
    let path = library::safe_join(&t.base, rel).ok_or("非法路径")?;
    match std::fs::read(path) {
        Ok(b) => Ok(Some(b)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// One chunk of a file a machine sends; returns where it is kept once complete.
pub fn sync_put(
    acct: &Acct,
    t: &SyncTarget,
    rel: &str,
    offset: u64,
    total: u64,
    mtime: i64,
    data: &[u8],
) -> Result<Option<String>, String> {
    if !t.kind_ok(rel) {
        return Err(format!("这个同步只收这些类型的文件：{}", t.kinds.join("、")));
    }
    let max = t.max_file.min(library::MAX_FILE);
    if total > max || offset.checked_add(data.len() as u64).is_none_or(|n| n > total) {
        return Err(format!("文件太大（上限 {} MB）或分块越界", max >> 20));
    }
    let Some(tmp) = library::put_chunk(&t.base, rel, &t.source, offset, total, mtime, data)? else { return Ok(None) };
    let placed = if t.mode == "outputs" {
        t.outputs.place(&t.sync, &t.base, rel, &tmp, total, mtime)
    } else {
        let target = library::safe_join(&t.base, rel).ok_or("非法路径")?;
        std::fs::rename(&tmp, &target).map(|()| rel.to_string()).map_err(|e| e.to_string())
    };
    if placed.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    let stored = placed?;
    if t.mode == "uploads" {
        library::forget_thumb(&acct.app.data_dir, &format!("uploads/{stored}"));
    }
    Ok(Some(stored))
}

/// A machine deleted a file of a `shared` or `uploads` sync.
pub fn sync_delete(app: &AppState, t: &SyncTarget, rel: &str) -> Result<(), String> {
    if t.mode == "outputs" {
        return Err("outputs 同步的文件不会从面板删除".into());
    }
    if !t.kind_ok(rel) {
        return Ok(());
    }
    let path = library::safe_join(&t.base, rel).ok_or("非法路径")?;
    match std::fs::remove_file(path) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e.to_string()),
    }
    if t.mode == "uploads" {
        library::forget_thumb(&app.data_dir, &format!("uploads/{rel}"));
    }
    Ok(())
}

/// The plugin package for a machine that has a deployment of it.
pub fn package_for(acct: &Acct, session: &str, plugin: &str) -> Result<(Vec<u8>, String), String> {
    let deployed = acct.rt.agents.lock().unwrap().get(session).is_some_and(|m| m.instances.contains_key(plugin));
    if !deployed {
        return Err("这台机器上没有部署这个插件".into());
    }
    plugins::package(&acct.app, plugin)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{agent::restore_entry, config::AppConfig};
    use serde_json::json;

    #[test]
    fn only_the_comfy_user_folder_is_shared_and_auth_stays_with_the_deployment() {
        let app = AppState::new(PathBuf::from("fixture"), AppConfig::default(), String::new(), String::new());
        let acct = app.default_acct();
        let saved = json!({"session":"gpu", "token_hash":"fixture", "instances":[
            {"plugin":"other", "nonce":"now", "config":{"runtime":"comfyui", "workflow":"a.json", "syncs":[
                {"name":"user", "mode":"shared"}, {"name":"state", "mode":"shared"},
                {"name":"input", "mode":"uploads"}, {"name":"output", "mode":"outputs"}
            ]}},
            {"plugin":"legacy", "nonce":"old", "config":{"syncs":[{"name":"user", "mode":"shared"}]}}
        ]});
        restore_entry(&acct, serde_json::from_value(saved).unwrap());
        let lookup = |plugin, sync| sync_target(&acct, "gpu", plugin, sync);
        let user = lookup("other", "user").unwrap();
        assert_eq!(user.base, plugins::shared_dir(&app.data_dir, "moss-image", "user"));
        assert!(user.source.ends_with("/gpu/other/user/now"));
        assert_eq!(lookup("other", "state").unwrap().base, plugins::shared_dir(&app.data_dir, "other", "state"));
        assert_eq!(lookup("other", "input").unwrap().base, library::uploads_dir(&app.data_dir));
        assert_eq!(lookup("other", "output").unwrap().base, library::generated_dir(&app.data_dir, "other"));
        assert_eq!(lookup("legacy", "user").unwrap().base, plugins::shared_dir(&app.data_dir, "legacy", "user"));
        assert!(lookup("legacy", "output").is_err());
        assert!(lookup("moss-image", "user").is_err());
        assert!(lookup("_comfy", "user").is_err());
        assert!(sync_target(&acct, "other-gpu", "other", "user").is_err());
    }
}
