use axum::{
    extract::State,
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::{expand, state::AppState};

use super::{bad, ApiResult};

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/settings", get(settings_get).put(settings_put))
        .route("/api/expand", post(expand_post))
        .route("/api/expand/models", post(expand_models))
}

/// The 设置 tab's panel-wide preferences (the outside model's key only as set or not).
async fn settings_get(State(app): State<AppState>) -> Json<Value> {
    Json(expand::settings_view(&app.settings()))
}

/// Keys left out keep their value. Every open page hears of the change (`settings` event).
#[derive(Deserialize)]
struct PanelSettingsReq {
    auto_keep: Option<bool>,
    expand: Option<expand::Change>,
}

async fn settings_put(State(app): State<AppState>, Json(req): Json<PanelSettingsReq>) -> ApiResult {
    let keep = req.auto_keep;
    let expand_changed = req.expand.is_some();
    let s = app
        .update_config(|c| {
            if let Some(v) = req.auto_keep {
                c.settings.auto_keep = v;
            }
            if let Some(e) = req.expand {
                expand::apply(&mut c.settings.expand, e)?;
            }
            Ok(c.settings.clone())
        })
        .map_err(bad)?;
    let view = expand::settings_view(&s);
    let _ = app.events.send(("settings".into(), view.to_string()));
    if let Some(v) = keep {
        app.log("info", if v { "设置：生成结果直接放入素材库" } else { "设置：生成结果先等确认再放入素材库" });
    }
    if expand_changed {
        app.log("info", "设置：扩写的外部模型和要求已保存");
    }
    Ok(Json(view))
}

#[derive(Deserialize)]
struct ExpandReq {
    prompt: String,
}

/// 扩写 with the outside model of the 设置 tab.
async fn expand_post(State(app): State<AppState>, Json(req): Json<ExpandReq>) -> ApiResult {
    let prompt = req.prompt.trim();
    if prompt.is_empty() {
        return Err(bad("先写提示词"));
    }
    if prompt.chars().count() > expand::MAX_PROMPT_CHARS {
        return Err(bad("提示词太长了"));
    }
    let text = expand::expand(&app, prompt).await.map_err(bad)?;
    Ok(Json(json!({ "text": text })))
}

/// 获取模型 of the 设置 tab: the models the outside model's service lists, fetched with the card's
/// interface, address and key as they are (not saved); a key left out is the saved one.
async fn expand_models(State(app): State<AppState>, Json(req): Json<expand::Change>) -> ApiResult {
    let s = expand::for_listing(&app.settings().expand, req).map_err(bad)?;
    let models = expand::models(&app, &s).await.map_err(bad)?;
    Ok(Json(json!({ "models": models })))
}
