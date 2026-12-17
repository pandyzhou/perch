use std::time::Duration;

use axum::{
    body::Bytes,
    extract::{Path, State},
    http::{header, HeaderMap, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::{any, get, post},
    Json, Router,
};
use serde_json::json;

use crate::{config::McpConfig, mcp, state::AppState};

use super::{internal, ApiError};

pub(super) fn admin_routes() -> Router<AppState> {
    Router::new()
        .route("/api/mcp", get(mcp_get))
        .route("/api/mcp/token", post(mcp_new_token))
}

/// AI clients authenticate by token in the header or URL, not the panel cookie.
pub(super) fn public_routes() -> Router<AppState> {
    Router::new()
        .route("/mcp", any(mcp_endpoint))
        .route("/mcp/:token", any(mcp_endpoint_token))
}

// ---------- MCP settings (panel) ----------

fn token_response(token: String) -> Response {
    ([(header::CACHE_CONTROL, "no-store")], Json(json!({ "token": token }))).into_response()
}

async fn mcp_get(State(app): State<AppState>) -> Response {
    token_response(app.mcp_config().token)
}

/// Explicit rotation also revokes any pre-upgrade credential.
async fn mcp_new_token(State(app): State<AppState>) -> Result<Response, ApiError> {
    let token = app.update_config(|c| {
        c.mcp = McpConfig { token: McpConfig::new_token(), ..Default::default() };
        Ok(c.mcp.token.clone())
    })
    .map_err(internal)?;
    app.log("info", "已生成新的 MCP 访问令牌，旧令牌已失效");
    Ok(token_response(token))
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
    let authorized = token.is_some_and(|t| app.mcp_config().accepts(&t));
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
