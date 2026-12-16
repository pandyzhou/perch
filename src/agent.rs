//! Machine agents: one generic agent per held machine runs the plugins deployed there.
//!
//! The panel starts `agent.py` on the machine through `colab exec`; it connects back over a
//! WebSocket that carries the tunnel (requests to the plugins' services and their own
//! WebSockets) and control messages. The panel says which deployments the machine should run
//! (`want`), the agent reports their progress (`/api/agent/status`) and keeps the plugins'
//! sync folders in step with the panel. Each plugin's service is served at
//! `/p/<account>/<session>/<plugin>/` behind the panel login, never reachable from the
//! internet.

use std::sync::LazyLock;

use axum::http::{header, HeaderMap};

use crate::{auth, state::{Acct, AppState}};

pub(crate) mod deployment;
mod instances;
mod mirror;
mod sync;
mod transport;
mod views;

pub(crate) use deployment::forget_machine;
pub(crate) use instances::{agent_status, persist_entries, restore_entry, AgentPersist, AgentStatus, MachineAgent};
pub(crate) use mirror::{activate_static, has_static, mirror_allowed, put_static_chunk};
pub(crate) use sync::{package_for, sync_delete, sync_files, sync_put, sync_read, sync_target};
pub(crate) use transport::{
    machine_logs, not_ready_text, proxy_http, proxy_ws, serve, service_request, BodyStream, ServiceError, ServiceResponse,
};
pub(crate) use views::{machines, panel_log, ready_instances, ReadyInstance};

const AGENT_PY: &str = include_str!("agent.py");
const CG_PY: &str = include_str!("cg.py");
pub(crate) const COMFY_SETUP_PY: &str = include_str!("comfy_setup.py");

/// The first 12 hex digits of sha256(agent.py + cg.py + comfy_setup.py): an agent
/// that says another version in its `hello` is outdated.
pub static AGENT_VERSION: LazyLock<String> = LazyLock::new(|| {
    let scripts = [AGENT_PY, CG_PY, COMFY_SETUP_PY].concat();
    auth::sha256_hex(scripts.as_bytes())[..12].to_string()
});

fn bearer(headers: &HeaderMap) -> Option<String> {
    let v = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    v.strip_prefix("Bearer ").or_else(|| v.strip_prefix("bearer ")).map(|s| s.trim().to_string())
}

/// The machine whose agent holds this bearer token: its account, its session, and the hash of
/// the token used.
pub fn by_token(app: &AppState, headers: &HeaderMap) -> Option<(Acct, String, String)> {
    let token = bearer(headers).filter(|t| !t.is_empty())?;
    let hash = auth::sha256_hex(token.as_bytes());
    for acct in app.all_accts() {
        let found = {
            let map = acct.rt.agents.lock().unwrap();
            map.iter().find_map(|(session, m)| {
                let hit = [m.token_hash.as_deref(), m.old_hash.as_deref()]
                    .into_iter()
                    .flatten()
                    .any(|h| auth::ct_eq(h.as_bytes(), hash.as_bytes()));
                hit.then(|| session.clone())
            })
        };
        if let Some(session) = found {
            return Some((acct, session, hash));
        }
    }
    None
}
