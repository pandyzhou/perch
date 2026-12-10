//! Login protection for the web UI: one admin account, in-memory session cookies.

use std::time::{Duration, Instant};

use axum::http::{header, HeaderMap};
use rand::{distributions::Alphanumeric, Rng};

use crate::state::AppState;

pub const COOKIE_NAME: &str = "cg_session";
pub const SESSION_TTL: Duration = Duration::from_secs(7 * 24 * 3600);

pub fn random_token(len: usize) -> String {
    rand::thread_rng()
        .sample_iter(&Alphanumeric)
        .take(len)
        .map(char::from)
        .collect()
}

fn ct_eq(a: &[u8], b: &[u8]) -> bool {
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

pub fn create_session(app: &AppState) -> String {
    let token = random_token(48);
    let now = Instant::now();
    let mut sessions = app.login_sessions.lock().unwrap();
    sessions.retain(|_, created| now.duration_since(*created) < SESSION_TTL);
    sessions.insert(token.clone(), now);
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
        .get(&token)
        .map(|created| created.elapsed() < SESSION_TTL)
        .unwrap_or(false)
}

pub fn remove_session(app: &AppState, headers: &HeaderMap) {
    if let Some(token) = cookie_token(headers) {
        app.login_sessions.lock().unwrap().remove(&token);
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
