use std::time::Duration;

use axum::{
    extract::State,
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::json;

use crate::{auth, state::AppState};

use super::ApiError;

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/login", post(login))
        .route("/api/logout", post(logout))
        .route("/api/me", get(me))
}

#[derive(Deserialize)]
struct LoginReq {
    username: String,
    password: String,
}

async fn login(State(app): State<AppState>, Json(req): Json<LoginReq>) -> Response {
    if auth::check_credentials(&app, &req.username, &req.password) {
        let token = auth::create_session(&app);
        let cookie = auth::cookie_header(&token, auth::SESSION_TTL.as_secs());
        ([(header::SET_COOKIE, cookie)], Json(json!({ "ok": true }))).into_response()
    } else {
        tokio::time::sleep(Duration::from_secs(1)).await;
        app.log("warn", "面板登录失败：用户名或密码错误");
        ApiError(StatusCode::UNAUTHORIZED, "用户名或密码错误".into()).into_response()
    }
}

async fn logout(State(app): State<AppState>, headers: HeaderMap) -> Response {
    auth::remove_session(&app, &headers);
    ([(header::SET_COOKIE, auth::cookie_header("", 0))], Json(json!({ "ok": true }))).into_response()
}

async fn me(State(app): State<AppState>, headers: HeaderMap) -> Response {
    if auth::is_logged_in(&app, &headers) {
        Json(json!({ "user": app.admin_user })).into_response()
    } else {
        ApiError(StatusCode::UNAUTHORIZED, "未登录".into()).into_response()
    }
}
