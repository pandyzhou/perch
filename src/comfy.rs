//! ComfyUI on the held machine, served through the panel.
//!
//! Every held machine can run its own ComfyUI. `comfy_agent.py` is started on the machine
//! (like the monitoring probe). It installs ComfyUI and the MOSS-Image weights, restores the
//! workflows, settings, uploads and custom nodes kept on the panel, starts ComfyUI on
//! 127.0.0.1 and connects back over a WebSocket. The panel serves it at
//! `/comfy/<account>/<session>/` behind its own login and forwards requests (and ComfyUI's
//! own WebSocket) through that connection, so ComfyUI is never reachable from the internet.
//! All machines share one set of files on the panel (`data/comfy/default/`): what one
//! machine saves comes back through the agent endpoints, and the agents of the others fetch
//! it within seconds.

use std::{
    collections::{HashMap, VecDeque},
    io,
    path::{Path, PathBuf},
    pin::Pin,
    sync::{
        atomic::{AtomicU32, AtomicU64, Ordering},
        Arc, LazyLock, Mutex,
    },
    task::{Context, Poll},
    time::{Duration, UNIX_EPOCH},
};

use axum::{
    body::{Body, Bytes},
    extract::ws::{Message, WebSocket},
    http::{header, HeaderMap, HeaderName, HeaderValue, Method, StatusCode},
    response::{Html, IntoResponse, Response},
    Json,
};
use futures_util::{SinkExt, Stream, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::{mpsc, oneshot};
use tokio_stream::wrappers::UnboundedReceiverStream;

use crate::{
    auth, colab,
    config::ExtraModel,
    notify,
    state::{now_ms, AccountRt, Acct, AppState},
};

const AGENT_PY: &str = include_str!("comfy_agent.py");
const TEMPLATE_BASE: &str = "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates";
const MOSS: &str = "https://huggingface.co/Comfy-Org/MOSS-Image/resolve/main";
const MOGE: &str = "https://huggingface.co/Comfy-Org/MoGe/resolve/main";
/// The revision is fixed, so that the file stays the one that was tried on a machine
/// (sha256 bdb9b9c251272b56f2701c84b6b5b64ae81796b7ce709d5d8d15c3e1d11cf6f8).
const HERETIC: &str =
    "https://huggingface.co/rzgar/Heretical-Qwen3.5-9B-int8-convrot-Comfy/resolve/0f2aaa8e2b35d55e540fdae85f8ef0c0d4636db2";
const LOG_LINES: usize = 200;
const BODY_CHUNK: usize = 256 * 1024;
/// Under the reverse proxy's 60 s read timeout.
const HEAD_TIMEOUT: Duration = Duration::from_secs(55);
const MAX_FILE: u64 = 1 << 30;
const KINDS: [&str; 3] = ["user", "input", "output"];

// tunnel frames: 1 byte type + 4 byte stream id (big endian) + payload
const T_HTTP_REQ: u8 = 0x01;
const T_HTTP_BODY: u8 = 0x02;
const T_HTTP_END: u8 = 0x03;
const T_WS_OPEN: u8 = 0x10;
const T_WS_TEXT: u8 = 0x11;
const T_WS_BIN: u8 = 0x12;
const T_WS_CLOSE: u8 = 0x13;
const T_CANCEL: u8 = 0x20;
const T_STOP: u8 = 0x21;
const R_HEAD: u8 = 0x81;
const R_BODY: u8 = 0x82;
const R_END: u8 = 0x83;
const R_ERR: u8 = 0x84;
const R_WS_OPENED: u8 = 0x90;
const R_WS_TEXT: u8 = 0x91;
const R_WS_BIN: u8 = 0x92;
const R_WS_CLOSE: u8 = 0x93;

// ---------- MOSS-Image weights ----------

struct Weight {
    base: &'static str,
    /// The repository keeps the file in a directory named like its folder under ComfyUI/models.
    in_folder: bool,
    folder: &'static str,
    file: &'static str,
    size: u64,
}

const fn moss(folder: &'static str, file: &'static str, size: u64) -> Weight {
    Weight { base: MOSS, in_folder: true, folder, file, size }
}

/// The text encoder of both weight sets: Qwen3.5 9B with its refusals removed (Heretic), int8.
/// It took the place of the official w4a8 file, which is not downloaded any more.
const TEXT_ENCODER: Weight = Weight {
    base: HERETIC,
    in_folder: false,
    folder: "text_encoders",
    file: "Heretic-Qwen3.5-9B-int8-convrot-Comfy.safetensors",
    size: 11_913_275_920,
};
/// The text encoder both sets had before: a saved workflow that names it gets the new one.
const OLD_TEXT_ENCODER: &str = "qwen3.5_9b_w4a8_gptq.safetensors";

/// The int8 DiT and the small VAE of ComfyUI's official MOSS-Image template: about 16.4 GB
/// with the text encoder.
const STANDARD: [Weight; 3] = [
    moss("diffusion_models", "moss_image_sft_int8_convrot.safetensors", 5_413_698_958),
    TEXT_ENCODER,
    moss("vae", "flux2-vae_small.safetensors", 249_521_340),
];
/// BF16 DiT and the full VAE: about 20.9 GB.
const QUALITY: [Weight; 3] = [
    moss("diffusion_models", "moss_image_sft_bf16.safetensors", 10_164_655_808),
    TEXT_ENCODER,
    moss("vae", "flux2-vae.safetensors", 336_211_292),
];

/// The DiT, text encoder and VAE the official templates are set to...
const TEMPLATE_SET: [&str; 3] =
    ["moss_image_sft_int8_convrot.safetensors", OLD_TEXT_ENCODER, "flux2-vae_small.safetensors"];
/// ...and the text encoder of the control template, a larger one.
const TEMPLATE_INT8_ENCODER: &str = "qwen3.5_9b_int8_convrot.safetensors";

/// Every official file a saved workflow may use: the Comfy-Org/MOSS-Image repository (but the
/// text encoder the sets had before) and the depth model of the color / depth control template.
const CATALOG: [Weight; 11] = [
    moss("diffusion_models", "moss_image_base_bf16.safetensors", 10_164_655_808),
    moss("diffusion_models", "moss_image_base_int8_convrot.safetensors", 5_413_698_958),
    moss("diffusion_models", "moss_image_sft_bf16.safetensors", 10_164_655_808),
    moss("diffusion_models", "moss_image_sft_int8_convrot.safetensors", 5_413_698_958),
    moss("text_encoders", "qwen3.5_9b_bf16.safetensors", 19_306_312_328),
    moss("text_encoders", "qwen3.5_9b_int8_convrot.safetensors", 9_748_121_532),
    moss("vae", "flux2-vae.safetensors", 336_211_292),
    moss("vae", "flux2-vae_small.safetensors", 249_521_340),
    moss("loras", "moss_image_color_depth_control.safetensors", 313_063_368),
    moss("loras", "moss_image_edit_lora_rank_64_bf16.safetensors", 297_382_216),
    Weight {
        base: MOGE,
        in_folder: true,
        folder: "geometry_estimation",
        file: "moge_3_vitg_fp16.safetensors",
        size: 2_501_605_198,
    },
];

/// What the image page needs besides the chosen weights (editing and redrawing from a
/// reference): downloaded in the background once ComfyUI runs, about 3 GB.
const GEN_FILES: [&str; 3] = [
    "moss_image_edit_lora_rank_64_bf16.safetensors",
    "moss_image_color_depth_control.safetensors",
    "moge_3_vitg_fp16.safetensors",
];

/// Official MOSS-Image workflows put among the saved workflows (once each):
/// (template on GitHub, saved as).
const TEMPLATES: [(&str, &str); 3] = [
    ("image_moss_image_t2i", "MOSS-Image_T2I.json"),
    ("image_moss_image_edit", "MOSS-Image_Edit.json"),
    ("image_moss_image_color_depth_control", "MOSS-Image_Control.json"),
];

/// Folders under ComfyUI/models an extra model may go to.
pub const MODEL_FOLDERS: [&str; 12] = [
    "loras",
    "checkpoints",
    "diffusion_models",
    "text_encoders",
    "vae",
    "upscale_models",
    "controlnet",
    "embeddings",
    "clip_vision",
    "style_models",
    "unet",
    "clip",
];

fn weight_json(m: &Weight) -> Value {
    let url = if m.in_folder {
        format!("{}/{}/{}", m.base, m.folder, m.file)
    } else {
        format!("{}/{}", m.base, m.file)
    };
    json!({
        "folder": m.folder,
        "file": m.file,
        "size": m.size,
        "url": url,
    })
}

fn weights(profile: &str) -> &'static [Weight; 3] {
    if profile == "quality" {
        &QUALITY
    } else {
        &STANDARD
    }
}

fn agent_config(base: &str, token: &str, session: &str, profile: &str) -> Value {
    let w = weights(profile);
    let models: Vec<Value> = w.iter().map(weight_json).collect();
    let catalog: Vec<Value> = CATALOG.iter().map(weight_json).collect();
    let background: Vec<Value> = CATALOG.iter().filter(|m| GEN_FILES.contains(&m.file)).map(weight_json).collect();
    // the official templates are set to ComfyUI's own files: point them at the chosen ones,
    // so a template brings no extra download
    let mut remap = serde_json::Map::new();
    for (official, chosen) in TEMPLATE_SET.into_iter().zip(w.iter()) {
        if official != chosen.file {
            remap.insert(official.to_string(), Value::from(chosen.file));
        }
    }
    remap.insert(TEMPLATE_INT8_ENCODER.to_string(), Value::from(w[1].file));
    // a workflow saved while the sets had the other text encoder is pointed at this one
    let mut renames = serde_json::Map::new();
    renames.insert(OLD_TEXT_ENCODER.to_string(), Value::from(w[1].file));
    let templates: Vec<Value> = TEMPLATES
        .iter()
        .map(|(src, name)| json!({ "url": format!("{TEMPLATE_BASE}/{src}.json"), "name": name, "remap": remap }))
        .collect();
    json!({
        "url": base,
        "token": token,
        "session": session,
        "models": models,
        "catalog": catalog,
        "background": background,
        "templates": templates,
        "renames": renames,
    })
}

// ---------- state ----------

#[derive(Clone, Copy, Serialize, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    #[default]
    Idle,
    Deploying,
    Ready,
    Failed,
}

/// ComfyUI on one machine.
#[derive(Default)]
pub struct ComfyRt {
    pub token_hash: Option<String>,
    /// The weights deployed: "standard" or "quality".
    pub profile: String,
    pub phase: Phase,
    pub step: String,
    pub progress: Option<f64>,
    pub error: Option<String>,
    pub started_at: Option<i64>,
    pub ready_at: Option<i64>,
    pub log: VecDeque<(i64, String)>,
    /// The `colab exec` that starts the agent is running.
    pub installing: bool,
    /// Version of ComfyUI's frontend mirrored on the panel, served without the tunnel.
    pub static_version: Option<String>,
    /// "ready" was announced for this deployment.
    notified: bool,
    /// Generated files this deployment has sent: the machine's path -> the path kept on the panel.
    sent: HashMap<String, String>,
    tunnel: Option<Arc<Tunnel>>,
}

fn push_line(c: &mut ComfyRt, line: String) {
    c.log.push_back((now_ms(), line));
    while c.log.len() > LOG_LINES {
        c.log.pop_front();
    }
}

/// ComfyUI on one held machine, as the page shows it.
#[derive(Serialize)]
pub struct ComfyView {
    pub account: String,
    pub session: String,
    /// The machine's model, e.g. "GPU L4".
    pub label: String,
    pub phase: Phase,
    /// The weights deployed, or those a deployment would get on this machine.
    pub profile: String,
    pub step: String,
    pub progress: Option<f64>,
    pub error: Option<String>,
    pub started_at: Option<i64>,
    pub ready_at: Option<i64>,
    pub connected: bool,
    pub installing: bool,
    pub url: String,
    pub log: Vec<(i64, String)>,
}

pub fn view(acct: &Acct, session: &str) -> ComfyView {
    let label = acct.status().machine(session).map(|m| m.label.clone()).unwrap_or_default();
    let map = acct.rt.comfy.lock().unwrap();
    let blank = ComfyRt::default();
    let c = map.get(session).unwrap_or(&blank);
    let profile = if c.profile.is_empty() { profile_for(&label).to_string() } else { c.profile.clone() };
    let skip = c.log.len().saturating_sub(40);
    ComfyView {
        account: acct.id().to_string(),
        session: session.to_string(),
        label,
        phase: c.phase,
        profile,
        step: c.step.clone(),
        progress: c.progress,
        error: c.error.clone(),
        started_at: c.started_at,
        ready_at: c.ready_at,
        connected: c.tunnel.is_some(),
        installing: c.installing,
        url: comfy_url(acct.id(), session),
        log: c.log.iter().skip(skip).cloned().collect(),
    }
}

/// ComfyUI on every held machine of every account (idle where it is not deployed).
pub fn views(app: &AppState) -> Vec<ComfyView> {
    let mut out = Vec::new();
    for acct in app.all_accts() {
        for m in acct.status().machines {
            out.push(view(&acct, &m.name));
        }
    }
    out
}

/// Where the panel serves the ComfyUI of a machine.
pub fn comfy_url(account: &str, session: &str) -> String {
    format!("/comfy/{account}/{session}/")
}

/// The weights for a machine of this model: the small ones where memory is short and BF16 is
/// not supported (T4), the full ones on the others.
pub fn profile_for(label: &str) -> &'static str {
    if label.contains("T4") {
        "standard"
    } else {
        "quality"
    }
}

fn profile_name(profile: &str) -> &'static str {
    if profile == "quality" {
        "高画质"
    } else {
        "标准"
    }
}

pub fn push_state(acct: &Acct, session: &str) {
    let payload = json!({ "account": acct.id(), "session": session, "state": view(acct, session) });
    let _ = acct.app.events.send(("comfy".into(), payload.to_string()));
}

/// The shared settings changed (the extra models).
pub fn push_settings(app: &AppState) {
    let payload = json!({ "settings": app.comfy_settings() });
    let _ = app.events.send(("comfy_settings".into(), payload.to_string()));
}

/// Kept in runtime.json so a restarted panel keeps accepting the running agents.
#[derive(Serialize, Deserialize, Clone)]
pub struct ComfyPersist {
    pub session: String,
    pub token_hash: String,
    #[serde(default)]
    pub profile: String,
    #[serde(default)]
    pub ready: bool,
    #[serde(default)]
    pub started_at: Option<i64>,
    #[serde(default)]
    pub static_version: Option<String>,
}

pub fn persist_entries(rt: &AccountRt) -> Vec<ComfyPersist> {
    let map = rt.comfy.lock().unwrap();
    map.iter()
        .filter_map(|(session, c)| {
            Some(ComfyPersist {
                session: session.clone(),
                token_hash: c.token_hash.clone()?,
                profile: c.profile.clone(),
                ready: c.ready_at.is_some(),
                started_at: c.started_at,
                static_version: c.static_version.clone(),
            })
        })
        .collect()
}

pub fn restore_entry(acct: &Acct, p: ComfyPersist) {
    let mut map = acct.rt.comfy.lock().unwrap();
    let c = map.entry(p.session).or_default();
    c.token_hash = Some(p.token_hash);
    c.profile = p.profile;
    c.started_at = p.started_at;
    c.static_version = p.static_version;
    if p.ready {
        c.phase = Phase::Ready;
        c.ready_at = Some(now_ms());
        c.notified = true;
        c.step = "等待 ComfyUI 重新连上面板".into();
    } else {
        c.phase = Phase::Deploying;
        c.step = "部署中（面板重启过，等待部署程序上报）".into();
    }
}

// ---------- deployment ----------

/// Start the agent on a held machine; progress arrives through the agent endpoints. Every
/// machine can run its own ComfyUI. The weights follow the machine's model unless `profile`
/// ("standard" / "quality") says otherwise.
pub fn deploy(acct: &Acct, session: &str, profile: Option<&str>) -> Result<(), String> {
    let held = acct.status().machine(session).cloned().ok_or_else(|| format!("这个账号没有持有机器 {session}"))?;
    let base = acct.app.probe_config().public_url.trim().trim_end_matches('/').to_string();
    if base.is_empty() {
        return Err("还不知道面板的公网地址：用域名打开一次面板即可自动设置".into());
    }
    let profile = match profile.map(str::trim).filter(|p| !p.is_empty()) {
        None => profile_for(&held.label).to_string(),
        Some(p @ ("standard" | "quality")) => p.to_string(),
        Some(_) => return Err("未知的模型组合".into()),
    };
    let token = auth::random_token(40);
    let old = {
        let mut map = acct.rt.comfy.lock().unwrap();
        let c = map.entry(held.name.clone()).or_default();
        if c.installing {
            return Err("正在启动部署，请稍候".into());
        }
        let old = c.tunnel.take();
        let mut log = std::mem::take(&mut c.log);
        push_line_into(&mut log, format!("开始部署 ComfyUI（{}）", profile_name(&profile)));
        *c = ComfyRt {
            token_hash: Some(auth::sha256_hex(token.as_bytes())),
            profile: profile.clone(),
            phase: Phase::Deploying,
            step: "启动部署程序".into(),
            started_at: Some(now_ms()),
            installing: true,
            log,
            ..ComfyRt::default()
        };
        old
    };
    // deployed again: the install code stops the agent that ran before
    if let Some(old) = old {
        old.shutdown();
    }
    acct.app.persist_runtime();
    push_state(acct, &held.name);
    acct.log("info", format!("开始在 {} 上部署 ComfyUI（{}）", held.name, profile_name(&profile)));

    let cfg = agent_config(&base, &token, &held.name, &profile).to_string();
    let acct = acct.clone();
    tokio::spawn(async move {
        let code = install_code(&cfg);
        let args = vec!["exec".to_string(), "-s".to_string(), held.name.clone()];
        let outcome = match colab::run(&acct, &args, Some(code), Duration::from_secs(120), &[], None).await {
            Ok(out) if out.ok() && out.stdout.contains("COMFY_AGENT_STARTED") => Ok(()),
            Ok(out) => Err(out.summary()),
            Err(e) => Err(format!("{e:#}")),
        };
        {
            let mut map = acct.rt.comfy.lock().unwrap();
            if let Some(c) = map.get_mut(&held.name) {
                c.installing = false;
                match &outcome {
                    Err(e) => {
                        c.phase = Phase::Failed;
                        c.error = Some(format!("启动部署程序失败：{e}"));
                        c.token_hash = None;
                    }
                    Ok(()) if c.step == "启动部署程序" => c.step = "部署程序已启动".into(),
                    Ok(()) => {}
                }
            }
        }
        acct.app.persist_runtime();
        push_state(&acct, &held.name);
        if let Err(e) = outcome {
            acct.log("warn", format!("{} 上的 ComfyUI 部署程序启动失败：{e}", held.name));
        }
    });
    Ok(())
}

fn push_line_into(log: &mut VecDeque<(i64, String)>, line: String) {
    log.push_back((now_ms(), line));
    while log.len() > LOG_LINES {
        log.pop_front();
    }
}

/// Stop ComfyUI on a machine and forget the deployment.
pub fn stop(acct: &Acct, session: &str) -> bool {
    let (tunnel, had) = {
        let mut map = acct.rt.comfy.lock().unwrap();
        let Some(c) = map.get_mut(session) else { return false };
        let had = c.token_hash.is_some() || c.tunnel.is_some();
        let tunnel = c.tunnel.take();
        let mut log = std::mem::take(&mut c.log);
        if had {
            push_line_into(&mut log, "已停止 ComfyUI".into());
        }
        *c = ComfyRt { log, ..ComfyRt::default() };
        (tunnel, had)
    };
    if let Some(t) = tunnel {
        t.send(T_STOP, 0, &[]);
        t.shutdown();
    }
    if had {
        acct.log("info", format!("已停止 {session} 上的 ComfyUI"));
        acct.app.persist_runtime();
        push_state(acct, session);
    }
    had
}

/// A held machine went away (released, lost or removed from the panel): its ComfyUI goes with it.
pub fn forget_machine(acct: &Acct, session: &str) {
    let Some(c) = acct.rt.comfy.lock().unwrap().remove(session) else { return };
    // the agent reconnects, gets 401 and stops ComfyUI if the machine is still up
    if let Some(t) = c.tunnel {
        t.shutdown();
    }
    acct.app.persist_runtime();
    let payload = json!({ "account": acct.id(), "session": session, "state": Value::Null });
    let _ = acct.app.events.send(("comfy".into(), payload.to_string()));
}

/// Python run in the kernel: stop an older agent, write the script, start it detached.
fn install_code(cfg: &str) -> String {
    let q = |s: &str| serde_json::to_string(s).unwrap_or_default(); // a JSON string is a valid Python literal
    format!(
        r#"def _colab_grabber_comfy_install():
    # wrapped in a function so nothing is left in the notebook's namespace
    import os, signal, subprocess, sys
    path = '/tmp/colab_grabber_comfy_agent.py'
    for d in os.listdir('/proc'):
        if d.isdigit() and int(d) != os.getpid():
            try:
                with open('/proc/%s/cmdline' % d, 'rb') as f:
                    if b'colab_grabber_comfy_agent.py' in f.read():
                        os.kill(int(d), signal.SIGTERM)
            except Exception:
                pass
    with open(path, 'w', encoding='utf-8') as f:
        f.write({script})
    env = dict(os.environ, CG_COMFY={cfg})
    log = open('/content/comfy_agent.log', 'ab')
    proc = subprocess.Popen([sys.executable, path], env=env, stdin=subprocess.DEVNULL, stdout=log,
                            stderr=subprocess.STDOUT, start_new_session=True)
    print('COMFY_AGENT_STARTED', proc.pid)
_colab_grabber_comfy_install()
del _colab_grabber_comfy_install
"#,
        script = q(AGENT_PY),
        cfg = q(cfg),
    )
}

// ---------- extra models ----------

fn sanitize_filename(name: &str) -> Result<String, String> {
    let n = name.trim();
    if n.is_empty()
        || n.len() > 200
        || n.starts_with('.')
        || n.contains('/')
        || n.contains('\\')
        || n.contains("..")
        || n.chars().any(char::is_control)
    {
        return Err(format!("文件名无效：{n}"));
    }
    Ok(n.to_string())
}

fn is_civitai(host: &str) -> bool {
    host == "civitai.com" || host.ends_with(".civitai.com")
}

async fn civitai_get(app: &AppState, token: &str, url: &str) -> Result<Value, String> {
    let mut req = app.http.get(url).timeout(Duration::from_secs(20));
    if !token.is_empty() {
        req = req.bearer_auth(token);
    }
    let r = req.send().await.map_err(|e| format!("连接 Civitai 失败：{e}"))?;
    let status = r.status();
    let text = r.text().await.map_err(|e| format!("读取 Civitai 响应失败：{e}"))?;
    let v: Value = serde_json::from_str(&text).map_err(|_| format!("Civitai 返回了无法识别的内容（HTTP {status}）"))?;
    if !status.is_success() {
        return Err(format!("Civitai 返回 HTTP {status}：{}", v["error"].as_str().unwrap_or("")));
    }
    Ok(v)
}

async fn resolve_civitai(app: &AppState, url: &reqwest::Url, hint: &str) -> Result<ExtraModel, String> {
    let token = app.comfy_tokens().civitai;
    let segs: Vec<&str> = url.path_segments().map(|s| s.filter(|x| !x.is_empty()).collect()).unwrap_or_default();
    let query_version = url.query_pairs().find(|pair| pair.0 == "modelVersionId").map(|pair| pair.1.into_owned());
    let version = match segs.as_slice() {
        ["api", "download", "models", v, ..] => v.to_string(),
        ["models", model_id, ..] => match query_version {
            Some(v) => v,
            None => {
                let m = civitai_get(app, &token, &format!("https://civitai.com/api/v1/models/{model_id}")).await?;
                m["modelVersions"][0]["id"].as_u64().map(|x| x.to_string()).ok_or("这个模型没有可下载的版本")?
            }
        },
        _ => return Err("认不出这个 Civitai 链接：请用模型页面的链接或下载链接".into()),
    };
    if version.is_empty() || !version.chars().all(|c| c.is_ascii_digit()) {
        return Err("认不出这个 Civitai 链接里的版本号".into());
    }
    let v = civitai_get(app, &token, &format!("https://civitai.com/api/v1/model-versions/{version}")).await?;
    let files = v["files"].as_array().cloned().unwrap_or_default();
    let file = files
        .iter()
        .find(|f| f["primary"].as_bool() == Some(true))
        .or_else(|| files.first())
        .ok_or("这个版本没有可下载的文件")?;
    let folder = if hint.is_empty() {
        match v["model"]["type"].as_str().unwrap_or("") {
            "Checkpoint" => "checkpoints",
            "TextualInversion" => "embeddings",
            "VAE" => "vae",
            "Controlnet" => "controlnet",
            "Upscaler" => "upscale_models",
            _ => "loras",
        }
        .to_string()
    } else {
        hint.to_string()
    };
    Ok(ExtraModel {
        url: format!("https://civitai.com/api/download/models/{version}"),
        folder,
        filename: file["name"].as_str().unwrap_or("").to_string(),
        name: format!("{} · {}", v["model"]["name"].as_str().unwrap_or("Civitai 模型"), v["name"].as_str().unwrap_or("")),
        size: (file["sizeKB"].as_f64().unwrap_or(0.0) * 1024.0) as u64,
        base_model: v["baseModel"].as_str().unwrap_or("").to_string(),
        page: format!("https://civitai.com/models/{}?modelVersionId={version}", v["modelId"]),
        trained_words: Some(civitai_triggers(&v)),
        ..ExtraModel::default()
    })
}

fn html_text(html: &str) -> String {
    static TAG: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"(?is)<[^>]*>").unwrap());
    let spaced = html.replace("<br", "\n<br").replace("</p>", "</p>\n").replace("</li>", "</li>\n");
    TAG.replace_all(&spaced, "")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
}

/// Trigger words of a Civitai model version: its trained words, and the list many authors put
/// in the version notes instead ("can be triggered by:" followed by one trigger per line).
fn civitai_triggers(v: &Value) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut add = |w: &str| {
        let w = w.trim().trim_end_matches([',', '，']).trim();
        if !w.is_empty() && w.chars().count() <= 100 && !out.iter().any(|x| x == w) && out.len() < 40 {
            out.push(w.to_string());
        }
    };
    for w in v["trainedWords"].as_array().into_iter().flatten().filter_map(Value::as_str) {
        let lower = w.to_lowercase();
        if !(lower.contains("version notes") || lower.contains("description") || lower.starts_with("see ")) {
            add(w);
        }
    }
    let text = html_text(v["description"].as_str().unwrap_or(""));
    let mut listing = false;
    for line in text.lines().map(str::trim).filter(|l| !l.is_empty()) {
        let lower = line.to_lowercase();
        if lower.contains("trigger") || line.contains("触发") {
            listing = true;
            if let Some((_, rest)) = line.split_once([':', '：']) {
                rest.split([',', '，']).for_each(&mut add);
            }
            continue;
        }
        if !listing {
            continue;
        }
        if line.chars().count() <= 80 && (line.contains("<|") || !line.contains(' ')) {
            add(line);
        } else {
            listing = false;
        }
    }
    out
}

static TRIGGER_LOOKUPS: LazyLock<Mutex<std::collections::HashSet<String>>> = LazyLock::new(Default::default);

/// Look up the trigger words of Civitai models added before they were recorded.
pub fn backfill_triggers(app: &AppState) {
    let todo: Vec<(String, String)> = app
        .comfy_settings()
        .extra_models
        .iter()
        .filter(|m| m.trained_words.is_none())
        .filter_map(|m| {
            let version = m.url.strip_prefix("https://civitai.com/api/download/models/")?;
            let version = version.split(['?', '/']).next()?;
            (!version.is_empty() && version.chars().all(|c| c.is_ascii_digit())).then(|| (m.id.clone(), version.to_string()))
        })
        .filter(|(id, _)| TRIGGER_LOOKUPS.lock().unwrap().insert(id.clone()))
        .collect();
    if todo.is_empty() {
        return;
    }
    let app = app.clone();
    tokio::spawn(async move {
        let token = app.comfy_tokens().civitai;
        let mut found = Vec::new();
        for (id, version) in &todo {
            let url = format!("https://civitai.com/api/v1/model-versions/{version}");
            if let Ok(v) = civitai_get(&app, &token, &url).await {
                found.push((id.clone(), civitai_triggers(&v)));
            }
        }
        let changed = !found.is_empty()
            && app
                .update_config(move |c| {
                    for (id, words) in found {
                        if let Some(m) = c.comfy.extra_models.iter_mut().find(|m| m.id == id) {
                            m.trained_words = Some(words);
                        }
                    }
                    Ok(())
                })
                .is_ok();
        let mut lookups = TRIGGER_LOOKUPS.lock().unwrap();
        for (id, _) in &todo {
            lookups.remove(id);
        }
        drop(lookups);
        if changed {
            push_settings(&app);
        }
    });
}

async fn resolve_hf(app: &AppState, url: &reqwest::Url, hint: &str) -> Result<ExtraModel, String> {
    let segs: Vec<&str> = url.path_segments().map(|s| s.filter(|x| !x.is_empty()).collect()).unwrap_or_default();
    // /<owner>/<repo>/(resolve|blob)/<revision>/<path...>
    if segs.len() < 5 || !(segs[2] == "resolve" || segs[2] == "blob") {
        return Err("HuggingFace 链接要指向具体文件，例如 …/resolve/main/xxx.safetensors".into());
    }
    let link = format!("https://huggingface.co/{}/{}/resolve/{}/{}", segs[0], segs[1], segs[3], segs[4..].join("/"));
    // the size, without following the redirect to the storage link
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let token = app.comfy_tokens().huggingface;
    let mut req = client.head(&link);
    if !token.is_empty() {
        req = req.bearer_auth(&token);
    }
    let r = req.send().await.map_err(|e| format!("连接 HuggingFace 失败：{e}"))?;
    if r.status() == 401 || r.status() == 403 {
        return Err("没有权限访问这个文件：可能需要先设置 HuggingFace 令牌".into());
    }
    if r.status() == 404 {
        return Err("HuggingFace 上找不到这个文件".into());
    }
    let size = r
        .headers()
        .get("x-linked-size")
        .or_else(|| r.headers().get("content-length"))
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let filename = segs[segs.len() - 1].to_string();
    Ok(ExtraModel {
        url: link.clone(),
        folder: if hint.is_empty() { "loras".into() } else { hint.to_string() },
        name: format!("{}/{} · {}", segs[0], segs[1], filename),
        filename,
        size,
        page: link.replacen("/resolve/", "/blob/", 1),
        ..ExtraModel::default()
    })
}

/// Turn a pasted link into an extra-model entry (name, file name, folder, size).
pub async fn resolve_model(app: &AppState, raw: &str, folder_hint: &str) -> Result<ExtraModel, String> {
    let url = reqwest::Url::parse(raw.trim()).map_err(|_| "链接格式不对".to_string())?;
    if url.scheme() != "https" {
        return Err("只支持 https 链接".into());
    }
    let hint = folder_hint.trim();
    if !hint.is_empty() && !MODEL_FOLDERS.contains(&hint) {
        return Err("不支持的模型文件夹".into());
    }
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    let mut m = if is_civitai(&host) {
        resolve_civitai(app, &url, hint).await?
    } else if host == "huggingface.co" {
        resolve_hf(app, &url, hint).await?
    } else {
        let filename = url.path_segments().and_then(|mut s| s.next_back()).unwrap_or("").to_string();
        ExtraModel {
            url: url.to_string(),
            folder: if hint.is_empty() { "loras".into() } else { hint.to_string() },
            name: filename.clone(),
            filename,
            page: url.to_string(),
            ..ExtraModel::default()
        }
    };
    m.filename = sanitize_filename(&m.filename)?;
    m.id = auth::random_token(8);
    Ok(m)
}

/// The extra models for the agent, each with the credentials of its own site only.
pub fn agent_models(app: &AppState) -> Value {
    let tokens = app.comfy_tokens();
    let models: Vec<Value> = app
        .comfy_settings()
        .extra_models
        .iter()
        .map(|m| {
            let host = reqwest::Url::parse(&m.url)
                .ok()
                .and_then(|u| u.host_str().map(str::to_ascii_lowercase))
                .unwrap_or_default();
            let token = if is_civitai(&host) {
                tokens.civitai.as_str()
            } else if host == "huggingface.co" {
                tokens.huggingface.as_str()
            } else {
                ""
            };
            let mut headers = serde_json::Map::new();
            if !token.is_empty() {
                headers.insert("Authorization".into(), Value::from(format!("Bearer {token}")));
            }
            json!({
                "id": m.id,
                "url": m.url,
                "folder": m.folder,
                "filename": m.filename,
                "name": m.name,
                "size": m.size,
                "headers": headers,
            })
        })
        .collect();
    json!({ "models": models })
}

// ---------- agent endpoints ----------

fn bearer(headers: &HeaderMap) -> Option<String> {
    let v = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    v.strip_prefix("Bearer ").or_else(|| v.strip_prefix("bearer ")).map(|s| s.trim().to_string())
}

/// The machine (and its account) whose agent holds this bearer token.
pub fn agent_instance(app: &AppState, headers: &HeaderMap) -> Option<(Acct, String)> {
    let hash = auth::sha256_hex(bearer(headers)?.as_bytes());
    for acct in app.all_accts() {
        let found = acct.rt.comfy.lock().unwrap().iter().find_map(|(session, c)| {
            let ok = c.token_hash.as_deref().map(|h| auth::ct_eq(h.as_bytes(), hash.as_bytes())).unwrap_or(false);
            ok.then(|| session.clone())
        });
        if let Some(session) = found {
            return Some((acct, session));
        }
    }
    None
}

#[derive(Deserialize)]
pub struct AgentStatus {
    step: Option<String>,
    progress: Option<f64>,
    line: Option<String>,
    phase: Option<String>,
    error: Option<String>,
}

pub fn agent_status(acct: &Acct, session: &str, s: AgentStatus) {
    let failed = s.phase.as_deref() == Some("failed");
    let error_text = {
        let mut map = acct.rt.comfy.lock().unwrap();
        let Some(c) = map.get_mut(session) else { return };
        if let Some(step) = s.step {
            c.step = step.chars().take(200).collect();
            c.progress = None;
            let line = format!("▶ {}", c.step);
            push_line(c, line);
        }
        if let Some(p) = s.progress {
            c.progress = Some(p.clamp(0.0, 100.0));
        }
        if let Some(line) = s.line {
            push_line(c, line.chars().take(500).collect());
        }
        if failed {
            c.phase = Phase::Failed;
            c.error = Some(s.error.unwrap_or_default().chars().take(3000).collect());
        } else if s.phase.as_deref() == Some("deploying") && c.phase != Phase::Ready {
            c.phase = Phase::Deploying;
        }
        c.error.clone()
    };
    push_state(acct, session);
    if failed {
        let tail: String = error_text.unwrap_or_default().lines().next_back().unwrap_or("").chars().take(200).collect();
        let msg = format!("{session} 上的 ComfyUI 部署失败：{tail}");
        acct.log("error", &msg);
        notify::fire(acct, "comfy_failed", &msg, acct.status().machine(session).cloned());
    }
}

// ---------- tunnel ----------

static GENERATION: AtomicU64 = AtomicU64::new(1);

pub struct Tunnel {
    generation: u64,
    tx: mpsc::UnboundedSender<Message>,
    streams: Mutex<HashMap<u32, StreamTx>>,
    next: AtomicU32,
}

enum StreamTx {
    Http {
        head: Option<oneshot::Sender<Result<RespHead, String>>>,
        body: mpsc::UnboundedSender<Result<Bytes, io::Error>>,
    },
    Ws(mpsc::UnboundedSender<WsEvt>),
}

struct RespHead {
    status: u16,
    headers: Vec<[String; 2]>,
}

#[derive(Deserialize)]
struct HeadMsg {
    s: u16,
    h: Vec<[String; 2]>,
}

enum WsEvt {
    Opened(Result<(), String>),
    Text(String),
    Binary(Vec<u8>),
    Close,
}

impl Tunnel {
    fn send(&self, kind: u8, id: u32, payload: &[u8]) -> bool {
        let mut v = Vec::with_capacity(5 + payload.len());
        v.push(kind);
        v.extend_from_slice(&id.to_be_bytes());
        v.extend_from_slice(payload);
        self.tx.send(Message::Binary(v)).is_ok()
    }

    fn open(&self, s: StreamTx) -> u32 {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        self.streams.lock().unwrap().insert(id, s);
        id
    }

    /// Abandon a stream (the browser went away); tells the agent if it was still open.
    fn cancel(&self, id: u32) {
        if self.streams.lock().unwrap().remove(&id).is_some() {
            self.send(T_CANCEL, id, &[]);
        }
    }

    /// Dropping the senders ends every waiting request and socket.
    fn close_all(&self) {
        self.streams.lock().unwrap().clear();
    }

    fn shutdown(&self) {
        self.close_all();
        let _ = self.tx.send(Message::Close(None));
    }

    fn dispatch(&self, b: &[u8]) {
        if b.len() < 5 {
            return;
        }
        let (kind, id, p) = (b[0], u32::from_be_bytes([b[1], b[2], b[3], b[4]]), &b[5..]);
        let mut streams = self.streams.lock().unwrap();
        match kind {
            R_HEAD => {
                if let Some(StreamTx::Http { head, .. }) = streams.get_mut(&id) {
                    if let Some(h) = head.take() {
                        let parsed = serde_json::from_slice::<HeadMsg>(p)
                            .map(|m| RespHead { status: m.s, headers: m.h })
                            .map_err(|e| e.to_string());
                        let _ = h.send(parsed);
                    }
                }
            }
            R_BODY => {
                let gone = match streams.get(&id) {
                    Some(StreamTx::Http { body, .. }) => body.send(Ok(Bytes::copy_from_slice(p))).is_err(),
                    _ => false,
                };
                if gone {
                    streams.remove(&id);
                    self.send(T_CANCEL, id, &[]);
                }
            }
            R_END => {
                streams.remove(&id);
            }
            R_ERR => {
                let msg = serde_json::from_slice::<Value>(p)
                    .ok()
                    .and_then(|v| v["e"].as_str().map(str::to_string))
                    .unwrap_or_else(|| "请求失败".into());
                if let Some(StreamTx::Http { head, body }) = streams.remove(&id) {
                    match head {
                        Some(h) => {
                            let _ = h.send(Err(msg));
                        }
                        None => {
                            let _ = body.send(Err(io::Error::other(msg)));
                        }
                    }
                }
            }
            R_WS_OPENED => {
                if let Some(StreamTx::Ws(tx)) = streams.get(&id) {
                    let v: Value = serde_json::from_slice(p).unwrap_or_default();
                    let r = if v["ok"].as_bool().unwrap_or(false) {
                        Ok(())
                    } else {
                        Err(v["e"].as_str().unwrap_or("连接 ComfyUI 失败").to_string())
                    };
                    let _ = tx.send(WsEvt::Opened(r));
                }
            }
            R_WS_TEXT => {
                if let Some(StreamTx::Ws(tx)) = streams.get(&id) {
                    let _ = tx.send(WsEvt::Text(String::from_utf8_lossy(p).into_owned()));
                }
            }
            R_WS_BIN => {
                if let Some(StreamTx::Ws(tx)) = streams.get(&id) {
                    let _ = tx.send(WsEvt::Binary(p.to_vec()));
                }
            }
            R_WS_CLOSE => {
                if let Some(StreamTx::Ws(tx)) = streams.remove(&id) {
                    let _ = tx.send(WsEvt::Close);
                }
            }
            _ => {}
        }
    }
}

/// The agent's WebSocket: every request to the ComfyUI of its machine goes through it.
pub async fn serve_agent(acct: Acct, session: String, socket: WebSocket) {
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<Message>();
    let tunnel = Arc::new(Tunnel {
        generation: GENERATION.fetch_add(1, Ordering::Relaxed),
        tx,
        streams: Mutex::new(HashMap::new()),
        next: AtomicU32::new(1),
    });
    let (old, first) = {
        let mut map = acct.rt.comfy.lock().unwrap();
        let Some(c) = map.get_mut(&session) else { return };
        let old = c.tunnel.replace(tunnel.clone());
        let first = !c.notified;
        c.notified = true;
        c.phase = Phase::Ready;
        c.step = "运行中".into();
        c.progress = None;
        c.error = None;
        if c.ready_at.is_none() {
            c.ready_at = Some(now_ms());
        }
        push_line(c, if first { "ComfyUI 已就绪".into() } else { "ComfyUI 已重新连上面板".into() });
        (old, first)
    };
    if let Some(old) = old {
        old.shutdown();
    }
    acct.app.persist_runtime();
    push_state(&acct, &session);
    if first {
        let msg = format!(
            "{session} 上的 ComfyUI 已就绪：{}{}",
            acct.app.probe_config().public_url.trim_end_matches('/'),
            comfy_url(acct.id(), &session)
        );
        acct.log("info", &msg);
        notify::fire(&acct, "comfy_ready", &msg, acct.status().machine(&session).cloned());
    } else {
        acct.log("info", format!("{session} 上的 ComfyUI 已重新连上面板"));
    }

    let writer = tokio::spawn(async move {
        // keep the connection alive through the reverse proxy's idle timeout
        let mut ping = tokio::time::interval(Duration::from_secs(20));
        ping.tick().await;
        loop {
            tokio::select! {
                m = rx.recv() => match m {
                    Some(m) => {
                        let closing = matches!(m, Message::Close(_));
                        if sink.send(m).await.is_err() || closing {
                            break;
                        }
                    }
                    None => break,
                },
                _ = ping.tick() => {
                    if sink.send(Message::Ping(Vec::new())).await.is_err() {
                        break;
                    }
                }
            }
        }
        let _ = sink.close().await;
    });
    while let Some(Ok(msg)) = stream.next().await {
        match msg {
            Message::Binary(b) => tunnel.dispatch(&b),
            Message::Close(_) => break,
            _ => {}
        }
    }
    writer.abort();
    tunnel.close_all();
    let current = {
        let mut map = acct.rt.comfy.lock().unwrap();
        match map.get_mut(&session) {
            Some(c) if c.tunnel.as_ref().is_some_and(|t| t.generation == tunnel.generation) => {
                c.tunnel = None;
                push_line(c, "与 ComfyUI 的连接断开，等待重连".into());
                true
            }
            _ => false,
        }
    };
    if current {
        acct.log("warn", format!("{session} 上的 ComfyUI 与面板的连接断开，等待重连"));
        push_state(&acct, &session);
    }
}

// ---------- reverse proxy ----------

fn hop_by_hop(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "connection" | "keep-alive" | "proxy-authenticate" | "proxy-authorization" | "te" | "trailer" | "trailers"
            | "transfer-encoding" | "upgrade"
    )
}

/// Request headers passed to ComfyUI. Origin and the Sec-Fetch headers go: ComfyUI
/// rejects a loopback Host with a foreign Origin, and the panel checked them already.
fn forward_headers(h: &HeaderMap) -> Vec<[String; 2]> {
    h.iter()
        .filter(|(k, _)| {
            let k = k.as_str();
            !(hop_by_hop(k)
                || matches!(
                    k,
                    "host" | "cookie" | "authorization" | "origin" | "referer" | "content-length" | "x-forwarded-for"
                        | "x-forwarded-proto" | "x-forwarded-port" | "x-real-ip" | "remote-host"
                )
                || k.starts_with("sec-fetch-")
                || k.starts_with("sec-websocket-"))
        })
        .map(|(k, v)| [k.as_str().to_string(), v.as_bytes().iter().map(|&b| b as char).collect()])
        .collect()
}

/// Latin-1 text back to the original header bytes.
fn latin1(s: &str) -> Option<Vec<u8>> {
    s.chars().map(|c| u8::try_from(u32::from(c)).ok()).collect()
}

/// Build chunks of ComfyUI's frontend: the name carries a content hash, so they never change.
static HASHED_ASSET: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(r"^/assets/[^/?]+-[A-Za-z0-9_-]{8,}\.(?:js|mjs|css|woff2?|ttf|wasm)(?:\?.*)?$").unwrap()
});

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

fn not_ready(acct: &Acct, session: &str, path: &str) -> Response {
    let text = {
        let map = acct.rt.comfy.lock().unwrap();
        let blank = ComfyRt::default();
        let c = map.get(session).unwrap_or(&blank);
        match c.phase {
            Phase::Idle => "这台机器上还没有部署 ComfyUI：在面板「状态」页这台机器的 ComfyUI 一栏点「部署」".to_string(),
            Phase::Deploying => format!("ComfyUI 正在部署：{}", c.step),
            Phase::Ready => "ComfyUI 与面板的连接断开了，正在等待重连".to_string(),
            Phase::Failed => format!(
                "ComfyUI 部署失败：{}",
                c.error.as_deref().unwrap_or("").lines().next_back().unwrap_or("")
            ),
        }
    };
    if path == "/" || path.starts_with("/?") {
        let page = format!(
            "<!DOCTYPE html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><meta http-equiv=\"refresh\" content=\"5\">\
             <title>ComfyUI</title>\
             <script>try{{if(localStorage.getItem('cg-theme')==='dark')document.documentElement.setAttribute('data-theme','dark')}}catch(e){{}}</script>\
             <style>body{{font:16px/1.6 system-ui,sans-serif;max-width:640px;margin:15vh auto;padding:0 24px}}\
             a{{color:#5f27cd}}[data-theme=dark]{{color-scheme:dark;background:#16141c;color:#f1e9d6}}[data-theme=dark] a{{color:#b9a3ff}}\
             </style></head><body><h1>ComfyUI</h1><p>{}</p><p>这个页面每 5 秒自动刷新一次。<a href=\"/\">回到面板</a></p></body></html>",
            html_escape(&text)
        );
        return (StatusCode::SERVICE_UNAVAILABLE, [(header::CACHE_CONTROL, "no-store")], Html(page)).into_response();
    }
    (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "error": text }))).into_response()
}

/// Ends a proxied response; tells the agent to stop sending if the browser left early.
struct BodyStream {
    rx: UnboundedReceiverStream<Result<Bytes, io::Error>>,
    tunnel: Arc<Tunnel>,
    id: u32,
    finished: bool,
}

impl Stream for BodyStream {
    type Item = Result<Bytes, io::Error>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let r = Pin::new(&mut self.rx).poll_next(cx);
        if let Poll::Ready(None) = r {
            self.finished = true;
        }
        r
    }
}

impl Drop for BodyStream {
    fn drop(&mut self) {
        if !self.finished {
            self.tunnel.cancel(self.id);
        }
    }
}

pub async fn proxy_http(acct: &Acct, session: &str, method: Method, path: &str, headers: &HeaderMap, body: Bytes) -> Response {
    if let Some(r) = serve_static(acct, session, &method, path).await {
        return r;
    }
    let tunnel = acct.rt.comfy.lock().unwrap().get(session).and_then(|c| c.tunnel.clone());
    let Some(t) = tunnel else { return not_ready(acct, session, path) };
    let (head_tx, head_rx) = oneshot::channel();
    let (body_tx, body_rx) = mpsc::unbounded_channel();
    let id = t.open(StreamTx::Http { head: Some(head_tx), body: body_tx });
    let head = json!({ "m": method.as_str(), "p": path, "h": forward_headers(headers) });
    t.send(T_HTTP_REQ, id, head.to_string().as_bytes());
    for chunk in body.chunks(BODY_CHUNK) {
        t.send(T_HTTP_BODY, id, chunk);
    }
    t.send(T_HTTP_END, id, &[]);
    let head = match tokio::time::timeout(HEAD_TIMEOUT, head_rx).await {
        Ok(Ok(Ok(h))) => h,
        Ok(Ok(Err(e))) => {
            return (StatusCode::BAD_GATEWAY, Json(json!({ "error": format!("ComfyUI 请求失败：{e}") }))).into_response()
        }
        Ok(Err(_)) => {
            return (StatusCode::BAD_GATEWAY, Json(json!({ "error": "与 ComfyUI 的连接断开了" }))).into_response()
        }
        Err(_) => {
            t.cancel(id);
            return (StatusCode::GATEWAY_TIMEOUT, Json(json!({ "error": "ComfyUI 没有及时响应" }))).into_response();
        }
    };
    let mut builder = Response::builder().status(StatusCode::from_u16(head.status).unwrap_or(StatusCode::BAD_GATEWAY));
    // ComfyUI sends even its hashed build chunks as no-store, so every page load would fetch
    // hundreds of files through the tunnel again; let the browser keep those
    let immutable = method == Method::GET && head.status == 200 && HASHED_ASSET.is_match(path);
    if immutable {
        builder = builder.header(header::CACHE_CONTROL, "private, max-age=31536000, immutable");
    }
    for [k, v] in &head.headers {
        if hop_by_hop(k) || (immutable && k.eq_ignore_ascii_case("cache-control")) {
            continue;
        }
        let value = latin1(v).and_then(|b| HeaderValue::from_bytes(&b).ok());
        if let (Ok(name), Some(value)) = (HeaderName::from_bytes(k.as_bytes()), value) {
            builder = builder.header(name, value);
        }
    }
    let stream = BodyStream { rx: UnboundedReceiverStream::new(body_rx), tunnel: t.clone(), id, finished: false };
    builder
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response())
}

/// ComfyUI's own WebSocket (progress, previews), bridged through the tunnel.
pub async fn proxy_ws(acct: Acct, session: String, path: String, socket: WebSocket) {
    let tunnel = acct.rt.comfy.lock().unwrap().get(&session).and_then(|c| c.tunnel.clone());
    let Some(t) = tunnel else { return };
    let (ev_tx, mut ev_rx) = mpsc::unbounded_channel();
    let id = t.open(StreamTx::Ws(ev_tx));
    t.send(T_WS_OPEN, id, json!({ "p": path }).to_string().as_bytes());
    match tokio::time::timeout(Duration::from_secs(15), ev_rx.recv()).await {
        Ok(Some(WsEvt::Opened(Ok(())))) => {}
        _ => {
            t.cancel(id);
            return;
        }
    }
    let (mut sink, mut stream) = socket.split();
    let mut ping = tokio::time::interval(Duration::from_secs(25));
    ping.tick().await;
    loop {
        tokio::select! {
            m = stream.next() => match m {
                Some(Ok(Message::Text(s))) => {
                    t.send(T_WS_TEXT, id, s.as_bytes());
                }
                Some(Ok(Message::Binary(b))) => {
                    t.send(T_WS_BIN, id, &b);
                }
                Some(Ok(Message::Ping(_))) | Some(Ok(Message::Pong(_))) => {}
                _ => break,
            },
            e = ev_rx.recv() => match e {
                Some(WsEvt::Text(s)) => {
                    if sink.send(Message::Text(s)).await.is_err() {
                        break;
                    }
                }
                Some(WsEvt::Binary(b)) => {
                    if sink.send(Message::Binary(b)).await.is_err() {
                        break;
                    }
                }
                Some(WsEvt::Opened(_)) => {}
                Some(WsEvt::Close) | None => break,
            },
            _ = ping.tick() => {
                if sink.send(Message::Ping(Vec::new())).await.is_err() {
                    break;
                }
            }
        }
    }
    if t.streams.lock().unwrap().remove(&id).is_some() {
        t.send(T_WS_CLOSE, id, &[]);
    }
    let _ = sink.close().await;
}

// ---------- ComfyUI's frontend, mirrored on the panel ----------

fn static_root(data_dir: &Path) -> PathBuf {
    data_dir.join("comfy-static")
}

fn valid_version(v: &str) -> bool {
    !v.is_empty() && v.len() <= 40 && v.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

pub fn has_static(app: &AppState, version: &str) -> bool {
    valid_version(version) && static_root(&app.data_dir).join(version).join("index.html").is_file()
}

/// Receive the frontend as a .tgz in chunks; unpack it once complete.
pub fn put_static_chunk(app: &AppState, uploader: &str, version: &str, offset: u64, total: u64, data: &[u8]) -> Result<bool, String> {
    use std::io::Write;
    if !valid_version(version) || total > 512 << 20 || offset + data.len() as u64 > total {
        return Err("版本号无效或文件太大".into());
    }
    let root = static_root(&app.data_dir);
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let upload = root.join(format!(".upload-{version}-{uploader}.tgz"));
    let opened = if offset == 0 {
        std::fs::File::create(&upload)
    } else {
        let len = std::fs::metadata(&upload).map(|m| m.len()).unwrap_or(u64::MAX);
        if len != offset {
            return Err("分块顺序不对，请从头重传".into());
        }
        std::fs::OpenOptions::new().append(true).open(&upload)
    };
    let mut f = opened.map_err(|e| e.to_string())?;
    f.write_all(data).map_err(|e| e.to_string())?;
    drop(f);
    if offset + (data.len() as u64) < total {
        return Ok(false);
    }
    let result = unpack_static(&root, version, &upload);
    let _ = std::fs::remove_file(&upload);
    result.map(|()| true)
}

fn unpack_static(root: &Path, version: &str, tgz: &Path) -> Result<(), String> {
    let tmp = root.join(format!(".tmp-{version}-{}", auth::random_token(8)));
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let unpacked = (|| -> io::Result<()> {
        let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(std::fs::File::open(tgz)?));
        for entry in archive.entries()? {
            let mut entry = entry?;
            // plain files and directories only: no links that could point outside the mirror
            let kind = entry.header().entry_type();
            if kind.is_file() || kind.is_dir() {
                // false = skipped because the path would leave the target directory
                let _ = entry.unpack_in(&tmp)?;
            }
        }
        Ok(())
    })();
    if let Err(e) = unpacked {
        let _ = std::fs::remove_dir_all(&tmp);
        return Err(format!("解压前端失败：{e}"));
    }
    if !tmp.join("index.html").is_file() {
        let _ = std::fs::remove_dir_all(&tmp);
        return Err("前端压缩包里没有 index.html".into());
    }
    let dst = root.join(version);
    let _ = std::fs::remove_dir_all(&dst);
    std::fs::rename(&tmp, &dst).map_err(|e| e.to_string())?;
    // keep the three most recent versions
    if let Ok(entries) = std::fs::read_dir(root) {
        let mut dirs: Vec<(std::time::SystemTime, PathBuf)> = entries
            .flatten()
            .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false) && !e.file_name().to_string_lossy().starts_with('.'))
            .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
            .collect();
        dirs.sort_by_key(|a| std::cmp::Reverse(a.0));
        for (_, old) in dirs.into_iter().skip(3) {
            let _ = std::fs::remove_dir_all(old);
        }
    }
    Ok(())
}

/// The agent says the ComfyUI of its machine runs this (mirrored) frontend version.
pub fn activate_static(acct: &Acct, session: &str, version: &str) -> Result<(), String> {
    if !has_static(&acct.app, version) {
        return Err("面板上没有这个版本的前端".into());
    }
    if let Some(c) = acct.rt.comfy.lock().unwrap().get_mut(session) {
        c.static_version = Some(version.to_string());
    }
    acct.app.persist_runtime();
    Ok(())
}

fn static_mime(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json",
        "svg" => "image/svg+xml",
        "wasm" => "application/wasm",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "ico" => "image/x-icon",
        "txt" => "text/plain; charset=utf-8",
        _ => content_type(path),
    }
}

/// Files of ComfyUI's frontend come from the panel's mirror when it has them.
async fn serve_static(acct: &Acct, session: &str, method: &Method, path: &str) -> Option<Response> {
    if *method != Method::GET && *method != Method::HEAD {
        return None;
    }
    let clean = path.split('?').next().unwrap_or("/");
    if clean.starts_with("/api/") || clean.starts_with("/internal/") || clean.contains('%') {
        return None;
    }
    let version = acct.rt.comfy.lock().unwrap().get(session).and_then(|c| c.static_version.clone())?;
    let rel = if clean == "/" { "index.html" } else { clean.trim_start_matches('/') };
    let file = safe_join(&static_root(&acct.app.data_dir).join(version), rel)?;
    let bytes = tokio::fs::read(&file).await.ok()?;
    let cache = if HASHED_ASSET.is_match(path) { "private, max-age=31536000, immutable" } else { "no-cache" };
    Some(([(header::CONTENT_TYPE, static_mime(rel)), (header::CACHE_CONTROL, cache)], bytes).into_response())
}

// ---------- files kept on the panel ----------

/// The files every machine's ComfyUI shares. They were the default account's before ComfyUI
/// was shared, so they stay where its files were.
pub fn store_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("comfy").join(crate::config::DEFAULT_ACCOUNT_ID)
}

fn kind_dir(app: &AppState, kind: &str) -> Result<PathBuf, String> {
    if !KINDS.contains(&kind) {
        return Err("未知的文件类型".into());
    }
    Ok(store_dir(&app.data_dir).join(kind))
}

fn safe_join(base: &Path, rel: &str) -> Option<PathBuf> {
    if rel.is_empty() || rel.len() > 1024 {
        return None;
    }
    let mut p = base.to_path_buf();
    for part in rel.split('/') {
        if part.is_empty() || part == "." || part == ".." || part.contains('\\') || part.contains('\0') || part.ends_with(".cgpart") {
            return None;
        }
        p.push(part);
    }
    Some(p)
}

#[derive(Serialize, Clone)]
pub struct FileInfo {
    pub path: String,
    pub size: u64,
    pub mtime: i64,
}

fn mtime_of(meta: &std::fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn walk(base: &Path, dir: &Path, out: &mut Vec<FileInfo>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let path = e.path();
        let Ok(meta) = e.metadata() else { continue };
        if meta.is_dir() {
            walk(base, &path, out);
            continue;
        }
        if !meta.is_file() || e.file_name().to_string_lossy().ends_with(".cgpart") {
            continue;
        }
        let Ok(rel) = path.strip_prefix(base) else { continue };
        let rel: Vec<String> = rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect();
        out.push(FileInfo { path: rel.join("/"), size: meta.len(), mtime: mtime_of(&meta) });
    }
}

pub fn list_files(app: &AppState, kind: &str) -> Result<Vec<FileInfo>, String> {
    let base = kind_dir(app, kind)?;
    let mut out = Vec::new();
    walk(&base, &base, &mut out);
    Ok(out)
}

pub fn read_file(app: &AppState, kind: &str, rel: &str) -> Result<Option<Vec<u8>>, String> {
    let path = safe_join(&kind_dir(app, kind)?, rel).ok_or("非法路径")?;
    match std::fs::read(path) {
        Ok(b) => Ok(Some(b)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Append one chunk of an upload from the agent of `session`; the file appears (with its
/// mtime) once complete, and the path it is kept under is returned.
#[allow(clippy::too_many_arguments)]
pub fn put_chunk(
    acct: &Acct,
    session: &str,
    kind: &str,
    rel: &str,
    offset: u64,
    total: u64,
    mtime: i64,
    data: &[u8],
) -> Result<Option<String>, String> {
    use std::io::Write;
    let base = kind_dir(&acct.app, kind)?;
    let target = safe_join(&base, rel).ok_or("非法路径")?;
    if total > MAX_FILE || offset + data.len() as u64 > total {
        return Err("文件太大或分块越界".into());
    }
    let name = target.file_name().and_then(|n| n.to_str()).ok_or("非法路径")?.to_string();
    let tmp = target.with_file_name(format!(".{name}.cgpart"));
    if let Some(dir) = target.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let opened = if offset == 0 {
        std::fs::File::create(&tmp)
    } else {
        let len = std::fs::metadata(&tmp).map(|m| m.len()).unwrap_or(u64::MAX);
        if len != offset {
            return Err("分块顺序不对，请从头重传".into());
        }
        std::fs::OpenOptions::new().append(true).open(&tmp)
    };
    let mut f = opened.map_err(|e| e.to_string())?;
    f.write_all(data).map_err(|e| e.to_string())?;
    if offset + data.len() as u64 >= total {
        let mtime = mtime.max(0);
        let _ = f.set_modified(UNIX_EPOCH + Duration::from_secs(mtime as u64));
        drop(f);
        if kind == "output" {
            return place_output(acct, session, &base, rel, &tmp, total, mtime).map(Some);
        }
        std::fs::rename(&tmp, &target).map_err(|e| e.to_string())?;
        return Ok(Some(rel.to_string()));
    }
    Ok(None)
}

/// Put a complete generated file in its place. ComfyUI numbers its files from 1 on every
/// machine, so the next machine sends other files under names the panel already has:
/// those stay, and the new file gets a free name. Only a file this deployment sent itself
/// is replaced (it changed on the machine). Several machines can send files at the same
/// time: each one's names are its own.
fn place_output(acct: &Acct, session: &str, base: &Path, rel: &str, tmp: &Path, size: u64, mtime: i64) -> Result<String, String> {
    let mut map = acct.rt.comfy.lock().unwrap();
    let c = map.entry(session.to_string()).or_default();
    let stored = match c.sent.get(rel) {
        Some(prev) => prev.clone(),
        None => {
            let target = safe_join(base, rel).ok_or("非法路径")?;
            match std::fs::metadata(&target) {
                // the same file again (sent before the panel restarted) just takes its place
                Ok(m) if m.len() != size || mtime_of(&m) != mtime => free_name(base, rel).ok_or("给文件起名失败")?,
                _ => rel.to_string(),
            }
        }
    };
    let target = safe_join(base, &stored).ok_or("非法路径")?;
    std::fs::rename(tmp, &target).map_err(|e| e.to_string())?;
    if c.sent.len() >= 50_000 {
        c.sent.clear();
    }
    c.sent.insert(rel.to_string(), stored.clone());
    Ok(stored)
}

/// A path next to `rel` that no file has yet: "name-2.png", "name-3.png", ...
fn free_name(base: &Path, rel: &str) -> Option<String> {
    let (dir, file) = match rel.rsplit_once('/') {
        Some((dir, file)) => (format!("{dir}/"), file),
        None => (String::new(), rel),
    };
    let (stem, ext) = match file.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => (stem, format!(".{ext}")),
        _ => (file, String::new()),
    };
    (2..10_000)
        .map(|n| format!("{dir}{stem}-{n}{ext}"))
        .find(|r| safe_join(base, r).is_some_and(|p| !p.exists()))
}

pub fn delete_file(app: &AppState, kind: &str, rel: &str) -> Result<(), String> {
    let path = safe_join(&kind_dir(app, kind)?, rel).ok_or("非法路径")?;
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[derive(Serialize, Deserialize, Clone)]
pub struct NodeInfo {
    pub name: String,
    pub url: String,
    #[serde(default)]
    pub commit: String,
}

fn nodes_path(app: &AppState) -> PathBuf {
    store_dir(&app.data_dir).join("custom_nodes.json")
}

pub fn load_nodes(app: &AppState) -> Vec<NodeInfo> {
    std::fs::read_to_string(nodes_path(app))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

/// The machine reports which custom nodes are installed; they are reinstalled on the next machine.
pub fn save_nodes(app: &AppState, nodes: Vec<NodeInfo>) -> Result<(), String> {
    let nodes: Vec<NodeInfo> = nodes
        .into_iter()
        .filter(|n| {
            !n.name.is_empty()
                && !n.name.contains('/')
                && n.name != "."
                && n.name != ".."
                && !n.name.eq_ignore_ascii_case("comfyui-manager")
                && (n.url.starts_with("https://") || n.url.starts_with("http://") || n.url.starts_with("git@"))
        })
        .take(300)
        .collect();
    let path = nodes_path(app);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(&nodes).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

#[derive(Serialize, Default)]
pub struct Stored {
    pub workflows: usize,
    pub user_files: usize,
    pub inputs: usize,
    pub outputs: usize,
    pub output_bytes: u64,
}

pub fn stored(app: &AppState) -> Stored {
    let user = list_files(app, "user").unwrap_or_default();
    let outputs = list_files(app, "output").unwrap_or_default();
    Stored {
        workflows: user.iter().filter(|f| f.path.starts_with("workflows/") && f.path.ends_with(".json")).count(),
        user_files: user.len(),
        inputs: list_files(app, "input").map(|v| v.len()).unwrap_or(0),
        outputs: outputs.len(),
        output_bytes: outputs.iter().map(|f| f.size).sum(),
    }
}

pub fn recent_outputs(app: &AppState, limit: usize) -> Vec<FileInfo> {
    let mut v = list_files(app, "output").unwrap_or_default();
    v.retain(|f| !f.path.starts_with(PENDING_DIR));
    v.sort_by(|a, b| b.mtime.cmp(&a.mtime).then_with(|| b.path.cmp(&a.path)));
    v.truncate(limit);
    v
}

pub fn content_type(path: &str) -> &'static str {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "json" => "application/json",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

// ---------- image page: gallery of generated images ----------

/// PNG text chunk in which the image page stores the settings that made an image.
const PARAMS_KEY: &str = "colab_grabber";
/// Output folder of the image page's images: the ones the user kept, its gallery.
const GEN_DIR: &str = "gen/";
/// New images of the image page wait here for the user's verdict (its SaveImage prefix is
/// "gen/new/<mode>_<stamp>"): kept ones move up into GEN_DIR, the others are deleted.
const PENDING_DIR: &str = "gen/new/";
/// How long a verdict is remembered: the image may still be on its way from the machine.
const VERDICT_TTL_MS: i64 = 24 * 3600 * 1000;
const THUMB_MAX: u32 = 480;

#[derive(Serialize)]
pub struct GalleryItem {
    pub path: String,
    pub size: u64,
    pub mtime: i64,
    /// Pixel size, if the file's header could be read: the enlarged view lays the image
    /// out with it before the image itself has arrived.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    /// The image page's settings that made this image, if it made it.
    pub params: Option<Value>,
}

impl GalleryItem {
    fn of(base: &Path, f: FileInfo) -> Self {
        let (params, pixels) = safe_join(base, &f.path).map(|p| image_facts(&p, f.mtime, f.size)).unwrap_or_default();
        let (width, height) = pixels.unzip();
        GalleryItem { path: f.path, size: f.size, mtime: f.mtime, width, height, params }
    }
}

#[derive(Serialize)]
pub struct Gallery {
    pub total: usize,
    pub items: Vec<GalleryItem>,
}

fn is_image(path: &str) -> bool {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp")
}

/// A text chunk of a PNG file; they come before the image data, so only the start is read.
fn png_text(path: &Path, key: &str) -> Option<String> {
    use std::io::{Read, Seek, SeekFrom};
    let mut f = std::fs::File::open(path).ok()?;
    let mut sig = [0u8; 8];
    f.read_exact(&mut sig).ok()?;
    if sig != *b"\x89PNG\r\n\x1a\n" {
        return None;
    }
    for _ in 0..64 {
        let mut head = [0u8; 8];
        f.read_exact(&mut head).ok()?;
        let len = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as usize;
        let kind = &head[4..8];
        if kind == b"IDAT" || kind == b"IEND" {
            return None;
        }
        if (kind == b"tEXt" || kind == b"iTXt") && len <= 8 << 20 {
            let mut data = vec![0u8; len];
            f.read_exact(&mut data).ok()?;
            f.seek(SeekFrom::Current(4)).ok()?;
            let nul = data.iter().position(|&b| b == 0)?;
            if data[..nul] != *key.as_bytes() {
                continue;
            }
            let rest = &data[nul + 1..];
            if kind == b"tEXt" {
                return Some(rest.iter().map(|&b| b as char).collect()); // Latin-1
            }
            // iTXt: compression flag, compression method, language\0, translated keyword\0, text
            if rest.len() < 2 || rest[0] != 0 {
                return None;
            }
            let mut parts = rest[2..].splitn(3, |&b| b == 0);
            let (_, _, text) = (parts.next()?, parts.next()?, parts.next()?);
            return String::from_utf8(text.to_vec()).ok();
        }
        f.seek(SeekFrom::Current(len as i64 + 4)).ok()?;
    }
    None
}

/// Pixel size of an image file, from its header.
fn image_pixels(path: &Path) -> Option<(u32, u32)> {
    image::ImageReader::open(path).and_then(|r| r.with_guessed_format()).ok()?.into_dimensions().ok()
}

/// What the gallery tells about an image besides its file: the settings that made it, its pixel size.
type ImageFacts = (Option<Value>, Option<(u32, u32)>);
type FactsCache = HashMap<PathBuf, (i64, u64, ImageFacts)>;
static FACTS: LazyLock<Mutex<FactsCache>> = LazyLock::new(Default::default);

/// Read from the file once per version of it (its time and size).
fn image_facts(path: &Path, mtime: i64, size: u64) -> ImageFacts {
    if let Some((m, s, facts)) = FACTS.lock().unwrap().get(path) {
        if *m == mtime && *s == size {
            return facts.clone();
        }
    }
    let png = path.extension().is_some_and(|e| e.eq_ignore_ascii_case("png"));
    let params = if png {
        png_text(path, PARAMS_KEY).and_then(|t| serde_json::from_str::<Value>(&t).ok()).filter(Value::is_object)
    } else {
        None
    };
    let facts = (params, image_pixels(path));
    let mut cache = FACTS.lock().unwrap();
    if cache.len() > 20_000 {
        cache.clear();
    }
    cache.insert(path.to_path_buf(), (mtime, size, facts.clone()));
    facts
}

/// Images among the outputs kept on the panel, newest first; `mine` = only those
/// the image page made. Its images still waiting for the user's verdict are not among them.
pub fn gallery(app: &AppState, offset: usize, limit: usize, mine: bool) -> Result<Gallery, String> {
    let base = kind_dir(app, "output")?;
    let mut files: Vec<FileInfo> = list_files(app, "output")?
        .into_iter()
        .filter(|f| is_image(&f.path) && !f.path.starts_with(PENDING_DIR) && (!mine || f.path.starts_with(GEN_DIR)))
        .collect();
    files.sort_by(|a, b| b.mtime.cmp(&a.mtime).then_with(|| b.path.cmp(&a.path)));
    let total = files.len();
    let items = files.into_iter().skip(offset).take(limit).map(|f| GalleryItem::of(&base, f)).collect();
    Ok(Gallery { total, items })
}

fn thumbs_dir(app: &AppState) -> PathBuf {
    store_dir(&app.data_dir).join("thumbs")
}

fn thumb_prefix(kind: &str, rel: &str) -> String {
    format!("{}-", &auth::sha256_hex(format!("{kind}/{rel}").as_bytes())[..20])
}

fn remove_prefixed(dir: &Path, prefix: &str) {
    if let Ok(entries) = std::fs::read_dir(dir) {
        for e in entries.flatten() {
            if e.file_name().to_string_lossy().starts_with(prefix) {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
}

static THUMB_SLOTS: LazyLock<tokio::sync::Semaphore> = LazyLock::new(|| tokio::sync::Semaphore::new(2));

fn make_thumb(src: &Path) -> Result<Vec<u8>, String> {
    let mut reader = image::ImageReader::open(src)
        .and_then(|r| r.with_guessed_format())
        .map_err(|e| format!("无法读取图片：{e}"))?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(16_384);
    limits.max_image_height = Some(16_384);
    limits.max_alloc = Some(1 << 30);
    reader.limits(limits);
    let img = reader.decode().map_err(|e| format!("无法解码图片：{e}"))?;
    let small = img.thumbnail(THUMB_MAX, THUMB_MAX);
    let rgb = if small.color().has_alpha() {
        // transparent parts on white
        let rgba = small.to_rgba8();
        let mut out = image::RgbImage::new(rgba.width(), rgba.height());
        for (o, p) in out.pixels_mut().zip(rgba.pixels()) {
            let a = u32::from(p[3]);
            let mix = |c: u8| ((u32::from(c) * a + 255 * (255 - a)) / 255) as u8;
            *o = image::Rgb([mix(p[0]), mix(p[1]), mix(p[2])]);
        }
        out
    } else {
        small.to_rgb8()
    };
    let mut out = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 82)
        .encode_image(&rgb)
        .map_err(|e| format!("生成缩略图失败：{e}"))?;
    Ok(out)
}

/// A small JPEG of a generated or uploaded image, made on first request and kept.
pub async fn thumbnail(app: &AppState, kind: &str, rel: &str) -> Result<Option<Vec<u8>>, String> {
    if kind != "output" && kind != "input" {
        return Err("未知的文件类型".into());
    }
    if !is_image(rel) {
        return Err("不是图片".into());
    }
    let src = safe_join(&kind_dir(app, kind)?, rel).ok_or("非法路径")?;
    let meta = match tokio::fs::metadata(&src).await {
        Ok(m) if m.is_file() => m,
        _ => return Ok(None),
    };
    let mtime = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
    let dir = thumbs_dir(app);
    let prefix = thumb_prefix(kind, rel);
    let cached = dir.join(format!("{prefix}{mtime}-{}.jpg", meta.len()));
    if let Ok(b) = tokio::fs::read(&cached).await {
        return Ok(Some(b));
    }
    let _slot = THUMB_SLOTS.acquire().await.map_err(|e| e.to_string())?;
    if let Ok(b) = tokio::fs::read(&cached).await {
        return Ok(Some(b)); // made by another request while this one waited
    }
    let bytes = tokio::task::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let b = make_thumb(&src)?;
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        remove_prefixed(&dir, &prefix); // thumbnails of an earlier version of the file
        let tmp = cached.with_extension("jpg.tmp");
        std::fs::write(&tmp, &b).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, &cached).map_err(|e| e.to_string())?;
        Ok(b)
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(Some(bytes))
}

/// Delete an image of the gallery: the copy kept on the panel (the machine is not touched;
/// its file is not sent again, the agent remembers what it sent).
pub fn delete_output(app: &AppState, rel: &str) -> Result<(), String> {
    if !is_image(rel) {
        return Err("不是图片".into());
    }
    delete_file(app, "output", rel)?;
    remove_prefixed(&thumbs_dir(app), &thumb_prefix("output", rel));
    Ok(())
}

// ---------- image page: new images wait for the user's verdict ----------

/// File name -> (keep it?, when the user said so).
type Verdicts = HashMap<String, (bool, i64)>;
static VERDICTS: LazyLock<Mutex<Verdicts>> = LazyLock::new(Default::default);

#[derive(Serialize)]
pub struct Pending {
    /// Waiting images the panel has, oldest first.
    pub items: Vec<GalleryItem>,
    /// File names the user gave a verdict on lately: a page may still show one of them
    /// from the machine.
    pub decided: Vec<String>,
}

#[derive(Serialize, Default)]
pub struct Decided {
    /// The images kept right away: file name -> its path in the gallery.
    pub kept: HashMap<String, String>,
    pub discarded: usize,
    /// Images still on their way from the machine: the verdict is carried out when they arrive.
    pub waiting: usize,
}

enum Outcome {
    Kept(String),
    Discarded,
    /// The panel does not have the image (yet).
    Absent,
}

/// The image page's images the user has neither kept nor discarded yet.
pub fn pending(app: &AppState) -> Result<Pending, String> {
    let base = kind_dir(app, "output")?;
    let mut files = Vec::new();
    if let Some(dir) = safe_join(&base, PENDING_DIR.trim_end_matches('/')) {
        walk(&base, &dir, &mut files);
    }
    files.retain(|f| is_image(&f.path) && f.path.strip_prefix(PENDING_DIR).is_some_and(|name| !name.contains('/')));
    files.sort_by(|a, b| a.mtime.cmp(&b.mtime).then_with(|| a.path.cmp(&b.path)));
    let items = files.into_iter().map(|f| GalleryItem::of(&base, f)).collect();
    let decided = VERDICTS
        .lock()
        .unwrap()
        .keys()
        .cloned()
        .collect();
    Ok(Pending { items, decided })
}

/// The user's verdict on waiting images: keep them (they move into the gallery) or discard them.
pub fn decide(app: &AppState, names: &[String], keep: bool) -> Result<Decided, String> {
    let base = kind_dir(app, "output")?;
    if names.iter().any(|n| n.contains('/') || !is_image(n) || safe_join(&base, n).is_none()) {
        return Err("不是等待确认的图片".into());
    }
    let now = now_ms();
    let mut out = Decided::default();
    // held until the verdicts are carried out: an image arriving meanwhile sees them (output_arrived)
    let mut verdicts = VERDICTS.lock().unwrap();
    verdicts.retain(|_, v| now - v.1 < VERDICT_TTL_MS);
    for name in names {
        verdicts.insert(name.clone(), (keep, now));
        match carry_out(app, &base, name, keep)? {
            Outcome::Kept(path) => {
                out.kept.insert(name.clone(), path);
            }
            Outcome::Discarded => out.discarded += 1,
            Outcome::Absent => out.waiting += 1,
        }
    }
    Ok(out)
}

/// Carry out a verdict on a waiting image, if the panel has it.
fn carry_out(app: &AppState, base: &Path, name: &str, keep: bool) -> Result<Outcome, String> {
    let rel = format!("{PENDING_DIR}{name}");
    let from = safe_join(base, &rel).ok_or("非法路径")?;
    if !from.is_file() {
        return Ok(Outcome::Absent);
    }
    if !keep {
        delete_output(app, &rel)?;
        return Ok(Outcome::Discarded);
    }
    let mut kept = format!("{GEN_DIR}{name}");
    let mut to = safe_join(base, &kept).ok_or("非法路径")?;
    if same_file(&from, &to) {
        // the machine sent an image a second time that is in the gallery already: one copy is enough
        delete_output(app, &rel)?;
        return Ok(Outcome::Kept(kept));
    }
    if to.exists() {
        kept = free_name(base, &kept).ok_or("给文件起名失败")?;
        to = safe_join(base, &kept).ok_or("非法路径")?;
    }
    std::fs::rename(&from, &to).map_err(|e| e.to_string())?;
    remove_prefixed(&thumbs_dir(app), &thumb_prefix("output", &rel));
    Ok(Outcome::Kept(kept))
}

/// Two files of the same size and time: the same image, as far as the panel can tell.
fn same_file(a: &Path, b: &Path) -> bool {
    match (std::fs::metadata(a), std::fs::metadata(b)) {
        (Ok(a), Ok(b)) => a.is_file() && b.is_file() && a.len() == b.len() && mtime_of(&a) == mtime_of(&b),
        _ => false,
    }
}

/// A generated file arrived from the machine: carry out the verdict the user gave meanwhile.
pub fn output_arrived(app: &AppState, rel: &str) {
    let Some(name) = rel.strip_prefix(PENDING_DIR) else { return };
    let verdicts = VERDICTS.lock().unwrap();
    let Some(&(keep, _)) = verdicts.get(name) else { return };
    let Ok(base) = kind_dir(app, "output") else { return };
    if let Err(e) = carry_out(app, &base, name, keep) {
        app.log("warn", format!("处理刚传回面板的图片 {name} 失败：{e}"));
    }
}
