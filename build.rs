// Packs the React front end (web/dist, as Vite builds it) into the binary: writes
// $OUT_DIR/web_dist.rs, a static table of (relative path, bytes) that src/web/assets.rs includes.
// Without web/dist/index.html the table is empty (enough for clippy and the unit tests), unless
// REQUIRE_WEB_DIST is set, which the release build of CI does.

use std::fs;
use std::path::{Path, PathBuf};

fn collect(dir: &Path, prefix: &str, out: &mut Vec<(String, PathBuf)>) {
    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) => panic!("cannot read {}: {e}", dir.display()),
    };
    for entry in entries {
        let entry = match entry {
            Ok(e) => e,
            Err(e) => panic!("cannot list {}: {e}", dir.display()),
        };
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        let rel = if prefix.is_empty() { name } else { format!("{prefix}/{name}") };
        if path.is_dir() {
            collect(&path, &rel, out);
        } else {
            out.push((rel, path));
        }
    }
}

fn main() {
    println!("cargo:rerun-if-changed=web/dist");
    println!("cargo:rerun-if-env-changed=REQUIRE_WEB_DIST");

    let manifest = std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR is set by cargo");
    let out_dir = std::env::var("OUT_DIR").expect("OUT_DIR is set by cargo");
    let dist = Path::new(&manifest).join("web").join("dist");

    let mut files: Vec<(String, PathBuf)> = Vec::new();
    if dist.join("index.html").is_file() {
        collect(&dist, "", &mut files);
        files.sort();
    } else if std::env::var("REQUIRE_WEB_DIST").is_ok_and(|v| !v.is_empty()) {
        panic!("web/dist/index.html is missing: build the front end first (cd web && npm ci && npm run build)");
    }

    let mut src = String::from("static WEB_DIST: &[(&str, &[u8])] = &[\n");
    for (rel, abs) in &files {
        let abs = abs.to_string_lossy();
        src.push_str(&format!("    ({:?}, include_bytes!({:?}) as &[u8]),\n", rel.as_str(), abs.as_ref()));
    }
    src.push_str("];\n");

    let target = Path::new(&out_dir).join("web_dist.rs");
    if let Err(e) = fs::write(&target, src) {
        panic!("cannot write {}: {e}", target.display());
    }
}
