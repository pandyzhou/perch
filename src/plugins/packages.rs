//! Plugin directories, file lists and signatures shared by loading, editing and installation.

use std::path::{Path, PathBuf};

use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::{auth, page};
use super::{check_manifest, check_rel_path, validate::build_problem, Manifest, Problem, MANIFEST};

pub(super) const MAX_FILES: usize = 2000;
pub(super) const MAX_TOTAL: u64 = 50 << 20;

/// An installed plugin as read from its folder.
pub struct Installed {
    pub id: String,
    pub dir: PathBuf,
    /// None when `plugin.yaml` could not be read.
    pub manifest: Option<Manifest>,
    pub problems: Vec<Problem>,
    /// sha256 of the package: every file's path and contents.
    pub sig: String,
    /// The same without what machines do not use (`page:` and `api:`, the build file, README.md):
    /// deployments compare this one, so an edit of the page or of the description does not ask for
    /// a redeploy.
    pub machine_sig: String,
    /// The machine signature as panels computed it while README.md still counted: a deployment
    /// they recorded carries that one, and is compared with this.
    pub machine_sig_before: String,
}

impl Installed {
    pub fn name(&self) -> String {
        self.manifest.as_ref().map(|m| m.name.clone()).unwrap_or_else(|| self.id.clone())
    }

    pub fn version(&self) -> String {
        self.manifest.as_ref().map(|m| m.version.clone()).unwrap_or_default()
    }

    /// The description, when the files have no problems.
    pub fn valid(&self) -> Option<&Manifest> {
        self.manifest.as_ref().filter(|_| self.problems.is_empty())
    }
}

pub fn plugins_root(data_dir: &Path) -> PathBuf {
    data_dir.join("plugins")
}

/// Files of a `shared` sync.
pub fn shared_dir(data_dir: &Path, plugin: &str, sync: &str) -> PathBuf {
    data_dir.join("plugin-data").join(plugin).join(sync)
}

fn walk_files(base: &Path, dir: &Path, out: &mut Vec<(String, u64)>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        // not followed: links are not part of a package
        let Ok(meta) = e.metadata() else { continue };
        let path = e.path();
        if meta.is_dir() {
            walk_files(base, &path, out);
        } else if meta.is_file() {
            if let Ok(rel) = path.strip_prefix(base) {
                let rel: Vec<String> = rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect();
                out.push((rel.join("/"), meta.len()));
            }
        }
    }
}

/// The files of a plugin folder: path relative to it and size, sorted by path.
pub(super) fn plugin_files(dir: &Path) -> Vec<(String, u64)> {
    let mut out = Vec::new();
    walk_files(dir, dir, &mut out);
    out.sort();
    out
}

/// One file in a package signature: its path, a NUL, its length (u64, big endian), its bytes.
/// Never change this: config.json keeps the signatures of installed built-in packages (`builtin_sig`).
fn add_file(h: &mut Sha256, rel: &str, data: &[u8]) {
    h.update(rel.as_bytes());
    h.update([0u8]);
    h.update((data.len() as u64).to_be_bytes());
    h.update(data);
}

fn hex_digest(h: Sha256) -> String {
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn signature(dir: &Path, files: &[(String, u64)]) -> String {
    let mut h = Sha256::new();
    for (rel, _) in files {
        add_file(&mut h, rel, &std::fs::read(dir.join(rel)).unwrap_or_default());
    }
    hex_digest(h)
}

/// The package signature of a plugin folder (what `Installed::sig` holds).
pub fn package_signature(dir: &Path) -> String {
    signature(dir, &plugin_files(dir))
}

/// The plugin's description for people, at the root of the package: no machine uses it.
const README: &str = "README.md";

/// The signatures of a package's files (path and contents, in the package's order): the package
/// signature, the machine signature, and the machine signature as panels computed it while
/// README.md still counted. The machine signature leaves out what machines do not use: the page's
/// build file, README.md, and of plugin.yaml everything but its values without `page:` and `api:`
/// (comments and layout do not count).
fn sign<'a>(files: impl Iterator<Item = (&'a str, Vec<u8>)>, build: Option<&str>) -> (String, String, String) {
    let mut all = Sha256::new();
    let mut machine = Sha256::new();
    let mut before = Sha256::new();
    for (rel, data) in files {
        add_file(&mut all, rel, &data);
        if rel == MANIFEST {
            let part = machine_manifest(&data);
            add_file(&mut machine, rel, &part);
            add_file(&mut before, rel, &part);
        } else if build != Some(rel) {
            add_file(&mut before, rel, &data);
            if !rel.eq_ignore_ascii_case(README) {
                add_file(&mut machine, rel, &data);
            }
        }
    }
    (hex_digest(all), hex_digest(machine), hex_digest(before))
}

/// The signatures (`sign`) of a plugin folder's files.
fn signatures_of(dir: &Path, files: &[(String, u64)], build: Option<&str>) -> (String, String, String) {
    sign(files.iter().map(|(rel, _)| (rel.as_str(), std::fs::read(dir.join(rel)).unwrap_or_default())), build)
}

/// plugin.yaml as far as machines are concerned: its values without `page:` and `api:`, as JSON. A file
/// that does not read counts as it is.
fn machine_manifest(raw: &[u8]) -> Vec<u8> {
    let parsed = std::str::from_utf8(raw).ok().and_then(|t| serde_yaml::from_str::<Value>(t).ok());
    match parsed {
        Some(Value::Object(mut o)) => {
            o.remove("page");
            o.remove("api");
            serde_json::to_vec(&o).unwrap_or_else(|_| raw.to_vec())
        }
        _ => raw.to_vec(),
    }
}

pub(super) fn load_dir(dir: &Path, id: &str) -> Installed {
    let files = plugin_files(dir);
    let mut problems = Vec::new();
    if files.len() > MAX_FILES {
        problems.push(Problem::whole(format!("文件太多：{} 个（上限 {MAX_FILES} 个）", files.len())));
    }
    let total: u64 = files.iter().map(|f| f.1).sum();
    if total > MAX_TOTAL {
        problems.push(Problem::whole(format!("文件太大：共 {} MB（上限 {} MB）", total >> 20, MAX_TOTAL >> 20)));
    }
    for (rel, _) in &files {
        if let Err(e) = check_rel_path(rel) {
            problems.push(Problem::whole(e));
        }
    }
    let text = std::fs::read_to_string(dir.join(MANIFEST)).ok();
    let (manifest, mut found) = match &text {
        Some(t) => check_manifest(t, Some(id)),
        None => (None, vec![Problem::whole("缺少 plugin.yaml，或它不是 UTF-8 文本".into())]),
    };
    problems.append(&mut found);
    let build = manifest.as_ref().and_then(|m| m.spec.as_ref()).and_then(page::build_file);
    if let (Some(t), Some(b)) = (text.as_deref(), build) {
        problems.extend(build_problem(t, b, &files));
    }
    let (sig, machine_sig, machine_sig_before) = signatures_of(dir, &files, build);
    Installed { id: id.to_string(), dir: dir.to_path_buf(), manifest, problems, sig, machine_sig, machine_sig_before }
}

/// Copy the package files of `src` into a new folder `dst`.
pub(super) fn copy_dir(src: &Path, dst: &Path) -> Result<(), String> {
    for (rel, _) in plugin_files(src) {
        check_rel_path(&rel)?;
        let to = dst.join(&rel);
        if let Some(parent) = to.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::copy(src.join(&rel), &to).map_err(|e| format!("复制 {rel} 失败：{e}"))?;
    }
    Ok(())
}

/// Put the folder `tmp` (inside the plugins folder) in place as plugin `id`: the old folder is
/// renamed aside, the new one renamed in, the old one deleted.
pub(super) fn swap_in(root: &Path, id: &str, tmp: &Path) -> Result<(), String> {
    let target = root.join(id);
    let old = root.join(format!(".old-{id}-{}", auth::random_token(8)));
    let had = target.exists();
    if had {
        if let Err(e) = std::fs::rename(&target, &old) {
            let _ = std::fs::remove_dir_all(tmp);
            return Err(format!("替换旧版本失败：{e}"));
        }
    }
    if let Err(e) = std::fs::rename(tmp, &target) {
        if had {
            let _ = std::fs::rename(&old, &target);
        }
        let _ = std::fs::remove_dir_all(tmp);
        return Err(format!("安装失败：{e}"));
    }
    if had {
        let _ = std::fs::remove_dir_all(&old);
    }
    Ok(())
}

pub(super) fn temp_dir(data_dir: &Path) -> Result<PathBuf, String> {
    let root = plugins_root(data_dir);
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let tmp = root.join(format!(".tmp-{}", auth::random_token(10)));
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    Ok(tmp)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The per-file hashing gives what an independent implementation (Node) gives for the same
    /// two files, so recorded signatures stay valid.
    #[test]
    fn package_hashing_is_unchanged() {
        let mut h = Sha256::new();
        add_file(&mut h, "README.md", b"hello\n");
        add_file(&mut h, "plugin.yaml", b"id: x\n");
        assert_eq!(hex_digest(h), "814ceb3d288c86f0b3ab9c93bec5041557334f3c5b040bb8c9a6164e3d8f9a35");
    }

    #[test]
    fn the_machine_part_of_plugin_yaml_leaves_out_the_page_and_comments() {
        let a: &[u8] = b"id: x\nname: X # a name\npage:\n  runner: comfyui\n";
        let b: &[u8] = b"# changed\nid: x\nname: X\npage:\n  runner: http\n  title: T\n";
        let c: &[u8] = b"id: x\nname: Y\npage:\n  runner: comfyui\n";
        assert_eq!(machine_manifest(a), machine_manifest(b));
        assert_ne!(machine_manifest(a), machine_manifest(c));
        // text that does not read counts as it is
        assert_eq!(machine_manifest(b"a: [\n"), b"a: [\n".to_vec());
        // `api:` is left out too: an edit there asks for no redeploy
        let d: &[u8] = b"id: x\nname: X\napi:\n  kind: openai-chat\n";
        let e: &[u8] = b"id: x\nname: X\napi:\n  kind: openai-chat\n  image_max_px: 512\n";
        assert_eq!(machine_manifest(d), machine_manifest(e));
        assert_eq!(machine_manifest(d), machine_manifest(b"id: x\nname: X\n"));
    }

    /// What machines do not use asks for no redeploy: README.md at the package's root, the page's
    /// build file, the page part of plugin.yaml. A deployment recorded while README.md still counted
    /// carries the signature as it was computed then.
    #[test]
    fn the_machine_signature_leaves_out_what_machines_do_not_use() {
        let yaml = "id: x\nname: X\npage:\n  runner: comfyui\n";
        let files = |readme: &'static str, build: &'static str, yaml: &'static str, setup: &'static str| {
            vec![("README.md", readme), ("build.js", build), ("docs/README.md", "notes"), ("plugin.yaml", yaml), ("setup.py", setup)]
        };
        let sigs = |files: Vec<(&'static str, &'static str)>| {
            sign(files.into_iter().map(|(rel, data)| (rel, data.as_bytes().to_vec())), Some("build.js"))
        };
        let base = sigs(files("hello", "build()", yaml, "run()"));
        // the description: another package, the same one for machines
        let readme = sigs(files("hello, world", "build()", yaml, "run()"));
        assert_ne!(readme.0, base.0);
        assert_eq!(readme.1, base.1);
        assert_ne!(readme.2, base.2, "it counted before");
        // the build file and the page: the same for machines, then and now
        let page = sigs(files("hello", "build(2)", "id: x\nname: X\npage:\n  runner: http\n", "run()"));
        assert_eq!((&page.1, &page.2), (&base.1, &base.2));
        // a script: another one
        let script = sigs(files("hello", "build()", yaml, "run(2)"));
        assert_ne!(script.1, base.1);
        assert_ne!(script.2, base.2);
        // README.md at the root only, however it is spelled
        let mut spelled = files("hello again", "build()", yaml, "run()");
        spelled[0].0 = "Readme.MD";
        assert_eq!(sigs(spelled).1, base.1);
        let mut inner = files("hello", "build()", yaml, "run()");
        inner[2].1 = "other notes";
        assert_ne!(sigs(inner).1, base.1);
        // the signature from before, as a panel from before made it
        let mut h = Sha256::new();
        add_file(&mut h, "README.md", b"hello");
        add_file(&mut h, "docs/README.md", b"notes");
        add_file(&mut h, "plugin.yaml", &machine_manifest(yaml.as_bytes()));
        add_file(&mut h, "setup.py", b"run()");
        assert_eq!(base.2, hex_digest(h));
    }
}
