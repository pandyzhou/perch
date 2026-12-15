use axum::{
    extract::{DefaultBodyLimit, Request, State},
    http::StatusCode,
    middleware::{self, Next},
    response::{IntoResponse, Response},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::{
    auth, colab,
    state::{Acct, AppState},
};

mod accounts;
mod agent_api;
mod assets;
mod library_api;
mod login;
mod machines;
mod mcp_api;
mod monitoring;
mod panel;
mod plugin_admin;
mod plugin_proxy;
mod settings;

pub struct ApiError(StatusCode, String);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}

fn bad(msg: impl Into<String>) -> ApiError {
    ApiError(StatusCode::BAD_REQUEST, msg.into())
}

fn internal(msg: impl Into<String>) -> ApiError {
    ApiError(StatusCode::INTERNAL_SERVER_ERROR, msg.into())
}

type ApiResult = Result<Json<Value>, ApiError>;

fn find(app: &AppState, id: &str) -> Result<Acct, ApiError> {
    app.acct(id).ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "账号不存在".into()))
}

/// Which of the account's machines a request is about; may be left out when it holds one.
#[derive(Deserialize, Default)]
struct MachineQuery {
    #[serde(default)]
    session: Option<String>,
}

fn cli_json(out: &colab::CliOutput) -> Value {
    json!({ "ok": out.ok(), "output": out.combined(), "summary": out.summary() })
}

pub fn router(app: AppState) -> Router {
    let protected = panel::routes()
        .merge(accounts::routes())
        .merge(machines::routes())
        .merge(monitoring::routes())
        .merge(mcp_api::admin_routes())
        .merge(settings::routes())
        .merge(plugin_admin::routes())
        .merge(library_api::routes())
        .merge(crate::chat::routes())
        .merge(crate::openai::admin_routes())
        .route_layer(middleware::from_fn_with_state(app.clone(), require_auth));

    // /v1 for outside programs: a bearer token, never the login cookie
    let openai_public = crate::openai::public_routes()
        .layer(DefaultBodyLimit::max(32 << 20))
        .layer(middleware::from_fn(crate::openai::cors));

    // Both groups check access in their handlers: a machine token for agents,
    // the panel login for plugin pages and their assets.
    let agent_routes = agent_api::routes()
        .merge(plugin_proxy::routes())
        .layer(DefaultBodyLimit::max(64 * 1024 * 1024));

    assets::routes()
        .merge(login::routes())
        .merge(monitoring::report_routes())
        .merge(mcp_api::public_routes())
        .merge(agent_routes)
        .merge(openai_public)
        .merge(protected)
        .with_state(app)
}

async fn require_auth(State(app): State<AppState>, req: Request, next: Next) -> Response {
    if auth::is_logged_in(&app, req.headers()) {
        next.run(req).await
    } else {
        ApiError(StatusCode::UNAUTHORIZED, "未登录".into()).into_response()
    }
}
