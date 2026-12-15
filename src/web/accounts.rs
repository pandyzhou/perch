use axum::{
    extract::{Path, State},
    routing::{get, patch, post, put},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::{
    colab::{self, oauth, usage},
    config::AuthMode,
    state::{Acct, AppState},
};

use super::{bad, cli_json, find, internal, ApiError, ApiResult};

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/accounts", get(list_accounts).post(create_account))
        .route("/api/accounts/:id", patch(rename_account).delete(delete_account))
        .route("/api/usage", get(get_usage))
        .route("/api/usage/settings", put(put_usage_settings))
        .route("/api/accounts/:id/usage/refresh", post(refresh_usage))
        .route("/api/accounts/:id/credentials", get(cred_info))
        .route("/api/accounts/:id/credentials/mode", post(cred_mode))
        .route("/api/accounts/:id/credentials/adc", post(adc_upload).delete(adc_delete))
        .route("/api/accounts/:id/credentials/test", post(cred_test))
        .route("/api/accounts/:id/credentials/logout", post(cred_logout))
        .route("/api/accounts/:id/oauth", get(oauth_status))
        .route("/api/accounts/:id/oauth/start", post(oauth_start))
        .route("/api/accounts/:id/oauth/code", post(oauth_code))
        .route("/api/accounts/:id/oauth/cancel", post(oauth_cancel))
}

// ---------- accounts ----------

async fn list_accounts(State(app): State<AppState>) -> Json<Value> {
    Json(app.accounts_json())
}

#[derive(Deserialize)]
struct NameReq {
    name: String,
}

async fn create_account(State(app): State<AppState>, Json(req): Json<NameReq>) -> ApiResult {
    let acct = app.create_account(&req.name).map_err(bad)?;
    Ok(Json(json!({ "id": acct.id(), "accounts": app.accounts_json() })))
}

async fn rename_account(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<NameReq>,
) -> ApiResult {
    find(&app, &id)?;
    app.rename_account(&id, &req.name).map_err(bad)?;
    Ok(Json(json!({ "accounts": app.accounts_json() })))
}

async fn delete_account(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    find(&app, &id)?;
    app.delete_account(&id).await.map_err(bad)?;
    Ok(Json(json!({ "accounts": app.accounts_json() })))
}

// ---------- compute units ----------

async fn get_usage(State(app): State<AppState>) -> Json<Value> {
    let list: Vec<Value> = app
        .all_accts()
        .iter()
        .map(|a| json!({ "account": a.id(), "usage": a.usage() }))
        .collect();
    Json(json!({ "interval_mins": app.usage_interval_mins(), "accounts": list }))
}

#[derive(Deserialize)]
struct UsageSettingsReq {
    interval_mins: u64,
}

async fn put_usage_settings(State(app): State<AppState>, Json(req): Json<UsageSettingsReq>) -> ApiResult {
    let mins = req.interval_mins;
    if mins > 240 {
        return Err(bad("刷新间隔不能超过 240 分钟"));
    }
    app.update_config(|c| {
        c.usage_interval_mins = mins;
        Ok(())
    })
    .map_err(internal)?;
    app.usage_wakeup.notify_one();
    app.log("info", if mins == 0 { "已关闭计算单元自动刷新".to_string() } else { format!("计算单元每 {mins} 分钟自动刷新") });
    Ok(Json(json!({ "interval_mins": mins })))
}

async fn refresh_usage(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    let info = usage::refresh(&acct).await;
    Ok(Json(json!({ "usage": info })))
}

// ---------- credentials ----------

async fn cred_info(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    let adc: Option<Value> = std::fs::read_to_string(acct.adc_path())
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let adc_info = adc.map(|v| {
        json!({
            "type": v.get("type").and_then(Value::as_str).unwrap_or("unknown"),
            "account": v.get("client_email")
                .or_else(|| v.get("account"))
                .and_then(Value::as_str)
                .unwrap_or(""),
        })
    });
    Ok(Json(json!({ "auth_mode": acct.auth_mode(), "adc": adc_info })))
}

fn set_auth_mode(acct: &Acct, mode: AuthMode) -> Result<(), ApiError> {
    acct.set_auth_mode(mode).map_err(internal)?;
    acct.app.broadcast_accounts();
    Ok(())
}

#[derive(Deserialize)]
struct ModeReq {
    mode: AuthMode,
}

async fn cred_mode(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<ModeReq>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    if req.mode == AuthMode::Adc && !acct.adc_path().exists() {
        return Err(bad("还没有上传 ADC 凭证文件"));
    }
    set_auth_mode(&acct, req.mode)?;
    acct.log("info", format!("认证方式已切换为 {:?}", req.mode));
    usage::refresh_soon(&acct);
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct AdcReq {
    content: String,
}

async fn adc_upload(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<AdcReq>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    if req.content.len() > 64 * 1024 {
        return Err(bad("文件过大"));
    }
    let v: Value = serde_json::from_str(&req.content).map_err(|e| bad(format!("不是合法的 JSON：{e}")))?;
    let kind = v.get("type").and_then(Value::as_str).unwrap_or("");
    if !matches!(kind, "authorized_user" | "service_account" | "external_account" | "impersonated_service_account") {
        return Err(bad("看起来不是 ADC 凭证文件（缺少 type 字段或类型不支持）"));
    }
    let _ = std::fs::create_dir_all(acct.home());
    let path = acct.adc_path();
    std::fs::write(&path, &req.content).map_err(|e| internal(format!("写入失败：{e}")))?;
    crate::state::restrict_permissions(&path);
    set_auth_mode(&acct, AuthMode::Adc)?;
    acct.log("info", format!("已上传 ADC 凭证（{kind}），认证方式切换为 ADC"));
    usage::refresh_soon(&acct);
    Ok(Json(json!({ "ok": true, "type": kind })))
}

async fn adc_delete(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    let path = acct.adc_path();
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| internal(format!("删除失败：{e}")))?;
    }
    if acct.auth_mode() == AuthMode::Adc {
        set_auth_mode(&acct, AuthMode::Oauth2)?;
    }
    acct.log("info", "已删除 ADC 凭证");
    usage::refresh_soon(&acct);
    Ok(Json(json!({ "ok": true })))
}

async fn cred_test(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    let out = colab::simple(&acct, &["usage"], 60).await.map_err(|e| internal(format!("{e:#}")))?;
    usage::store(&acct, usage::from_output(&out));
    let mut v = cli_json(&out);
    v["auth_required"] = json!(out.auth_required());
    Ok(Json(v))
}

async fn cred_logout(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    oauth::cancel(&acct).await;
    let out = colab::simple(&acct, &["logout"], 60).await.map_err(|e| internal(format!("{e:#}")))?;
    acct.log("info", "已执行 colab logout");
    usage::refresh_soon(&acct);
    Ok(Json(cli_json(&out)))
}

// ---------- oauth ----------

async fn oauth_status(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    let flow = oauth::status(&acct).await;
    Ok(Json(json!({ "flow": flow })))
}

async fn oauth_start(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    let snap = oauth::start(&acct).await.map_err(bad)?;
    Ok(Json(json!({ "flow": snap })))
}

#[derive(Deserialize)]
struct CodeReq {
    code: String,
}

async fn oauth_code(
    State(app): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<CodeReq>,
) -> ApiResult {
    let acct = find(&app, &id)?;
    let snap = oauth::submit_code(&acct, &req.code).await.map_err(bad)?;
    if snap.success == Some(true) {
        if acct.auth_mode() != AuthMode::Oauth2 {
            set_auth_mode(&acct, AuthMode::Oauth2)?;
            acct.log("info", "认证方式已切换为 OAuth2");
        }
        usage::refresh_soon(&acct);
    }
    Ok(Json(json!({ "flow": snap })))
}

async fn oauth_cancel(State(app): State<AppState>, Path(id): Path<String>) -> ApiResult {
    let acct = find(&app, &id)?;
    oauth::cancel(&acct).await;
    Ok(Json(json!({ "ok": true })))
}
