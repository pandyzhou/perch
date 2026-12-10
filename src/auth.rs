//! Login protection for the web UI: one admin account, session cookies.
//!
//! Sessions survive container restarts: only SHA-256 hashes of the tokens are
//! kept, in `<data>/login_sessions.json`. The file also stores a fingerprint of
//! the admin credentials, so changing ADMIN_USER / ADMIN_PASSWORD logs everyone out.

use std::{collections::HashMap, time::Duration};

use axum::http::{header, HeaderMap};
use rand::{distributions::Alphanumeric, Rng};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::state::AppState;

pub const COOKIE_NAME: &str = "cg_session";
pub const SESSION_TTL: Duration = Duration::from_secs(30 * 24 * 3600);
const SESSIONS_FILE: &str = "login_sessions.json";

pub fn random_token(len: usize) -> String {
    rand::thread_rng()
        .sample_iter(&Alphanumeric)
        .take(len)
        .map(char::from)
        .collect()
}

pub fn sha256_hex(data: &[u8]) -> String {
    Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
}

fn now_secs() -> i64 {
    crate::state::now_ms() / 1000
}

pub fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub fn check_credentials(app: &AppState, user: &str, pass: &str) -> bool {
    let u = ct_eq(user.as_bytes(), app.admin_user.as_bytes());
    let p = ct_eq(pass.as_bytes(), app.admin_pass.as_bytes());
    u & p
}

fn credentials_fingerprint(app: &AppState) -> String {
    sha256_hex(format!("{}\0{}", app.admin_user, app.admin_pass).as_bytes())
}

#[derive(Serialize, Deserialize, Default)]
struct SessionsFile {
    fingerprint: String,
    /// token hash -> expiry (unix seconds)
    sessions: HashMap<String, i64>,
}

/// Load persisted sessions at startup (dropping expired ones, or all of them if
/// the admin credentials changed).
pub fn load_sessions(app: &AppState) {
    let path = app.data_dir.join(SESSIONS_FILE);
    let Ok(text) = std::fs::read_to_string(&path) else { return };
    let Ok(file) = serde_json::from_str::<SessionsFile>(&text) else { return };
    if file.fingerprint != credentials_fingerprint(app) {
        app.log("info", "管理员账号或密码已变更，旧的登录会话已全部失效");
        let _ = std::fs::remove_file(&path);
        return;
    }
    let now = now_secs();
    let mut sessions = app.login_sessions.lock().unwrap();
    sessions.extend(file.sessions.into_iter().filter(|(_, exp)| *exp > now));
}

fn persist(app: &AppState, sessions: &HashMap<String, i64>) {
    let file = SessionsFile { fingerprint: credentials_fingerprint(app), sessions: sessions.clone() };
    let Ok(json) = serde_json::to_string(&file) else { return };
    let path = app.data_dir.join(SESSIONS_FILE);
    let tmp = app.data_dir.join(format!("{SESSIONS_FILE}.tmp"));
    if std::fs::write(&tmp, json).is_ok() {
        crate::state::restrict_permissions(&tmp);
        let _ = std::fs::rename(&tmp, &path);
    }
}

pub fn create_session(app: &AppState) -> String {
    let token = random_token(48);
    let now = now_secs();
    let mut sessions = app.login_sessions.lock().unwrap();
    sessions.retain(|_, exp| *exp > now);
    sessions.insert(sha256_hex(token.as_bytes()), now + SESSION_TTL.as_secs() as i64);
    persist(app, &sessions);
    token
}

fn cookie_token(headers: &HeaderMap) -> Option<String> {
    for value in headers.get_all(header::COOKIE) {
        let Ok(s) = value.to_str() else { continue };
        for part in s.split(';') {
            if let Some(v) = part.trim().strip_prefix(COOKIE_NAME).and_then(|r| r.strip_prefix('=')) {
                return Some(v.to_string());
            }
        }
    }
    None
}

pub fn is_logged_in(app: &AppState, headers: &HeaderMap) -> bool {
    let Some(token) = cookie_token(headers) else { return false };
    let sessions = app.login_sessions.lock().unwrap();
    sessions
        .get(&sha256_hex(token.as_bytes()))
        .map(|exp| *exp > now_secs())
        .unwrap_or(false)
}

pub fn remove_session(app: &AppState, headers: &HeaderMap) {
    if let Some(token) = cookie_token(headers) {
        let mut sessions = app.login_sessions.lock().unwrap();
        if sessions.remove(&sha256_hex(token.as_bytes())).is_some() {
            persist(app, &sessions);
        }
    }
}

pub fn cookie_header(token: &str, max_age: u64) -> String {
    let secure = matches!(
        std::env::var("COOKIE_SECURE").unwrap_or_default().to_lowercase().as_str(),
        "1" | "true" | "yes"
    );
    format!(
        "{COOKIE_NAME}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={max_age}{}",
        if secure { "; Secure" } else { "" }
    )
}
