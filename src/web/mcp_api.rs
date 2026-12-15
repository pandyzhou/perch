use std::time::Duration;

use axum::{
    body::Bytes,
    extract::{Path, State},
    http::{header, HeaderMap, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::{any, get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::{auth, mcp, state::AppState};

use super::{bad, internal, ApiError, ApiResult};

pub(super) fn admin_routes() -> Router<AppState> {
    Router::new()
        .route("/api/mcp", get(mcp_get).put(mcp_put))
        .route("/api/mcp/token", post(mcp_new_token))
}

/// AI clients authenticate by token in the header or URL, not the panel cookie.
pub(super) fn public_routes() -> Router<AppState> {
    Router::new()
        .route("/mcp", any(mcp_endpoint))
        .route("/mcp/:token", any(mcp_endpoint_token))
}

// ---------- MCP settings (panel) ----------

fn mcp_settings_json(app: &AppState) -> Value {
    let c = app.mcp_config();
    json!({
        "enabled": c.enabled,
        "has_token": !c.token_hash.is_empty(),
        "allow_query": c.allow_query,
        "allow_control": c.allow_control,
        "allow_exec": c.allow_exec,
        "allow_config": c.allow_config,
    })
}

async fn mcp_get(State(app): State<AppState>) -> Json<Value> {
    Json(mcp_settings_json(&app))
}

#[derive(Deserialize)]
struct McpSettingsReq {
    enabled: bool,
    allow_query: bool,
    allow_control: bool,
    allow_exec: bool,
    allow_config: bool,
}

async fn mcp_put(State(app): State<AppState>, Json(req): Json<McpSettingsReq>) -> ApiResult {
    let was_enabled = app.mcp_config().enabled;
    app.update_config(|c| {
        if req.enabled && c.mcp.token_hash.is_empty() {
            return Err("请先生成访问令牌".into());
        }
        c.mcp.enabled = req.enabled;
        c.mcp.allow_query = req.allow_query;
        c.mcp.allow_control = req.allow_control;
        c.mcp.allow_exec = req.allow_exec;
        c.mcp.allow_config = req.allow_config;
        Ok(())
    })
    .map_err(bad)?;
    if was_enabled != req.enabled {
        app.log("info", if req.enabled { "MCP 服务已启用" } else { "MCP 服务已关闭" });
    } else {
        app.log("info", "MCP 权限已更新");
    }
    Ok(Json(mcp_settings_json(&app)))
}

async fn mcp_new_token(State(app): State<AppState>) -> ApiResult {
    let token = format!("cgm_{}", auth::random_token(40));
    let hash = auth::sha256_hex(token.as_bytes());
    app.update_config(move |c| {
        c.mcp.token_hash = hash;
        c.mcp.enabled = true;
        Ok(())
    })
    .map_err(internal)?;
    app.log("info", "已生成新的 MCP 访问令牌，旧令牌已失效");
    Ok(Json(json!({ "token": token, "settings": mcp_settings_json(&app) })))
}

// ---------- MCP endpoint (AI clients) ----------

async fn mcp_endpoint(State(app): State<AppState>, method: Method, headers: HeaderMap, body: Bytes) -> Response {
    mcp_serve(&app, method, &headers, None, &body).await
}

async fn mcp_endpoint_token(
    State(app): State<AppState>,
    Path(token): Path<String>,
    method: Method,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    mcp_serve(&app, method, &headers, Some(token), &body).await
}

async fn mcp_serve(
    app: &AppState,
    method: Method,
    headers: &HeaderMap,
    path_token: Option<String>,
    body: &[u8],
) -> Response {
    let cfg = app.mcp_config();
    if !cfg.enabled || cfg.token_hash.is_empty() {
        return ApiError(StatusCode::NOT_FOUND, "MCP 服务未启用".into()).into_response();
    }
    // browsers on other sites must not drive the endpoint (DNS-rebinding protection)
    let origin = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok());
    let host = headers.get(header::HOST).and_then(|v| v.to_str().ok());
    if let (Some(origin), Some(host)) = (origin, host) {
        let origin_host = origin.split("://").nth(1).unwrap_or(origin);
        if origin_host != host {
            return ApiError(StatusCode::FORBIDDEN, "不允许的 Origin".into()).into_response();
        }
    }
    let token = path_token.or_else(|| {
        headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.strip_prefix("Bearer ").or_else(|| s.strip_prefix("bearer ")))
            .map(|s| s.trim().to_string())
    });
    let authorized = token
        .map(|t| auth::ct_eq(auth::sha256_hex(t.as_bytes()).as_bytes(), cfg.token_hash.as_bytes()))
        .unwrap_or(false);
    if !authorized {
        tokio::time::sleep(Duration::from_secs(1)).await;
        return (
            [(header::WWW_AUTHENTICATE, "Bearer")],
            ApiError(StatusCode::UNAUTHORIZED, "MCP 令牌无效".into()),
        )
            .into_response();
    }
    if method != Method::POST {
        // no server-initiated stream and no sessions: JSON responses to POST only
        return ([(header::ALLOW, "POST")], StatusCode::METHOD_NOT_ALLOWED).into_response();
    }
    match mcp::handle_body(app, body).await {
        Some(v) => ([(header::CONTENT_TYPE, "application/json")], v.to_string()).into_response(),
        None => StatusCode::ACCEPTED.into_response(),
    }
}
