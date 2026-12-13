//! MCP server (Streamable HTTP transport, JSON responses) so AI clients can
//! operate the panel: query status and compute units, start/stop grabbing,
//! run code on a held machine and change task settings.

use std::time::Duration;

use serde_json::{json, Value};

use crate::{
    colab::{self, usage},
    config::{Candidate, Config, McpConfig},
    exec::{self, Lang},
    grabber,
    state::{Acct, AppState},
};

const PROTOCOL_VERSIONS: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const FALLBACK_VERSION: &str = "2025-06-18";
/// Reverse proxies commonly cut requests after 60 s; return before that and let
/// the client poll `get_exec_result` for longer runs.
const RUN_CODE_WAIT_SECS: u64 = 50;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Perm {
    Query,
    Control,
    Exec,
    Config,
}

fn allowed(cfg: &McpConfig, perm: Perm) -> bool {
    match perm {
        Perm::Query => cfg.allow_query,
        Perm::Control => cfg.allow_control,
        Perm::Exec => cfg.allow_exec,
        Perm::Config => cfg.allow_config,
    }
}

fn account_prop() -> Value {
    json!({ "type": "string", "description": "账号 ID 或账号名称" })
}

fn machine_prop() -> Value {
    json!({ "type": "string", "description": "机器的会话名（见 get_status 的 machines），所有账号的机器都按会话名找；只有一台机器时可以不填" })
}

fn machine_arg(args: &Value) -> Option<&str> {
    args.get("machine").and_then(Value::as_str)
}

/// (name, permission, title, description, input schema, annotations)
fn tool_defs() -> Vec<(&'static str, Perm, &'static str, &'static str, Value, Value)> {
    let ro = json!({ "readOnlyHint": true, "openWorldHint": false });
    vec![
        (
            "list_accounts", Perm::Query, "列出账号",
            "列出所有 Colab 账号，以及每个账号的阶段、持有的机器（一个账号可以持有多台）和计算单元余额。",
            json!({ "type": "object", "properties": {} }), ro.clone(),
        ),
        (
            "get_status", Perm::Query, "查看任务状态",
            "查看所有账号（或 account 指定的一个）的状态：是否正在抢机、轮次、最近错误、持有的每台机器（会话名、机型、链接、保活情况），以及共用的候选机型。",
            json!({ "type": "object", "properties": { "account": account_prop() } }), ro.clone(),
        ),
        (
            "get_usage", Perm::Query, "查看计算单元",
            "查看所有账号（或 account 指定的一个）的计算单元余额、每小时消耗和活动中的机器数。refresh=true 时立即重新查询。",
            json!({ "type": "object", "properties": {
                "account": account_prop(),
                "refresh": { "type": "boolean", "description": "是否立即重新查询，默认用最近一次的结果" }
            } }), ro.clone(),
        ),
        (
            "get_logs", Perm::Query, "查看日志",
            "查看面板最近的日志，可按账号过滤。",
            json!({ "type": "object", "properties": {
                "account": { "type": "string", "description": "只看这个账号的日志（ID 或名称）；不填返回全部" },
                "limit": { "type": "integer", "minimum": 1, "maximum": 500, "description": "最多返回多少条，默认 50" }
            } }), ro.clone(),
        ),
        (
            "list_sessions", Perm::Query, "列出会话",
            "列出所有账号（或 account 指定的一个）下的 Colab 会话（colab sessions），包括不是由面板创建的会话。",
            json!({ "type": "object", "properties": { "account": account_prop() } }), ro.clone(),
        ),
        (
            "get_config", Perm::Query, "查看任务配置",
            "查看任务配置（所有账号共用一份）：候选机型、重试间隔、保活设置等。",
            json!({ "type": "object", "properties": {} }), ro.clone(),
        ),
        (
            "get_machine_metrics", Perm::Query, "查看机器监控",
            "查看所监控机器的占用（来自机器上的监控探针，包括面板抢到的和外部的机器）：不填 range 时返回实时数值和最近 5 分钟平均值；填 range（1h/6h/24h/3d/7d/30d）时返回该时间段内各项占用率的平均值和最大值。",
            json!({ "type": "object", "properties": {
                "account": account_prop(),
                "machine": { "type": "string", "description": "机器（会话名）；不填时实时数值返回所有监控中的机器，range 统计用最近上报的那台" },
                "range": { "type": "string", "enum": ["1h", "6h", "24h", "3d", "7d", "30d"], "description": "统计的时间范围；不填返回实时数值" }
            } }), ro.clone(),
        ),
        (
            "get_exec_result", Perm::Query, "查看执行结果",
            "查看最近一次在某台机器上执行代码的状态和输出（run_code 超过等待时间后用它取结果）。",
            json!({ "type": "object", "properties": { "account": account_prop(), "machine": machine_prop() } }), ro,
        ),
        (
            "start_grab", Perm::Control, "开始抢机",
            "用 account 指定的账号开始抢机：按顺序试分给这个账号的候选机型（只有一个账号时可以不填 account）；如果这个账号已经持有机器，则只恢复已停止的保活，不会再抢。要在已有机器之外再抢一台，传 another=true。抢到的机器会持续消耗这个账号的计算单元。",
            json!({ "type": "object", "properties": {
                "account": account_prop(),
                "another": { "type": "boolean", "description": "已经持有机器时再抢一台，默认 false" }
            } }),
            json!({ "readOnlyHint": false, "destructiveHint": false, "openWorldHint": true }),
        ),
        (
            "stop_task", Perm::Control, "停止任务",
            "停止 account 指定的账号正在进行的抢机，以及它所有机器的保活（只有一个账号时可以不填 account）。已经持有的机器会保留（仍在计费），需要归还请用 release_machine。",
            json!({ "type": "object", "properties": { "account": account_prop() } }),
            json!({ "readOnlyHint": false, "destructiveHint": false, "openWorldHint": true }),
        ),
        (
            "release_machine", Perm::Control, "释放机器",
            "释放一台持有的机器（colab stop），停止计费，机器上的数据会丢失。force=true 时只从面板移除，不调用 colab stop。",
            json!({ "type": "object", "properties": {
                "account": account_prop(),
                "machine": machine_prop(),
                "force": { "type": "boolean", "description": "只从面板移除记录，不调用 colab stop，默认 false" }
            } }),
            json!({ "readOnlyHint": false, "destructiveHint": true, "openWorldHint": true }),
        ),
        (
            "run_code", Perm::Exec, "执行代码",
            "在持有的 Colab 机器上执行 Python 或 Shell 代码，返回输出。代码运行在 Colab 机器上。最多等待约 50 秒，没结束就先返回已有输出，代码继续运行，之后用 get_exec_result 查看。同一台机器同时只能执行一段代码。",
            json!({ "type": "object", "properties": {
                "account": account_prop(),
                "machine": machine_prop(),
                "code": { "type": "string", "description": "要执行的代码" },
                "language": { "type": "string", "enum": ["python", "shell"], "description": "python（默认）或 shell" },
                "timeout_secs": { "type": "integer", "minimum": 10, "maximum": 3600, "description": "代码最长运行时间，默认 300 秒" }
            }, "required": ["code"] }),
            json!({ "readOnlyHint": false, "destructiveHint": true, "openWorldHint": true }),
        ),
        (
            "restart_kernel", Perm::Exec, "重启内核",
            "重启一台持有机器的 Jupyter 内核，可以中断仍在运行的代码；内核里的变量会丢失。",
            json!({ "type": "object", "properties": { "account": account_prop(), "machine": machine_prop() } }),
            json!({ "readOnlyHint": false, "destructiveHint": true, "openWorldHint": true }),
        ),
        (
            "update_config", Perm::Config, "修改任务配置",
            "修改任务配置（所有账号共用一份），只改传入的字段。candidates 会整体替换候选机型列表（按顺序尝试；每一行用 account 分给一个账号，不填 = 默认账号）。",
            json!({ "type": "object", "properties": {
                "candidates": {
                    "type": "array",
                    "description": "候选机型，按顺序尝试",
                    "items": { "type": "object", "properties": {
                        "kind": { "type": "string", "enum": ["gpu", "tpu", "cpu"] },
                        "model": { "type": "string", "description": "GPU：T4/L4/G4/H100/A100；TPU：v5e1/v6e1；CPU 留空" },
                        "high_mem": { "type": "boolean", "description": "高内存，仅 T4、A100、CPU 支持" },
                        "enabled": { "type": "boolean" },
                        "account": { "type": "string", "description": "这一行给哪个账号用：账号 ID 或名称；不填 = 默认账号" }
                    }, "required": ["kind"] }
                },
                "interval_secs": { "type": "integer", "minimum": 30, "description": "每轮间隔（秒）" },
                "jitter_secs": { "type": "integer", "minimum": 0, "description": "随机抖动（秒）" },
                "max_rounds": { "type": "integer", "minimum": 0, "description": "最大轮数，0 为不限" },
                "attempt_timeout_secs": { "type": "integer", "minimum": 30, "maximum": 1800 },
                "session_prefix": { "type": "string" },
                "keepalive_enabled": { "type": "boolean" },
                "keepalive_interval_secs": { "type": "integer", "minimum": 60 },
                "regrab_on_lost": { "type": "boolean" }
            } }),
            json!({ "readOnlyHint": false, "destructiveHint": false, "openWorldHint": false }),
        ),
    ]
}

fn tools_list(cfg: &McpConfig) -> Value {
    let tools: Vec<Value> = tool_defs()
        .into_iter()
        .filter(|(_, perm, ..)| allowed(cfg, *perm))
        .map(|(name, _, title, description, schema, annotations)| {
            json!({ "name": name, "title": title, "description": description, "inputSchema": schema, "annotations": annotations })
        })
        .collect();
    json!({ "tools": tools })
}

fn text_result(text: String, is_error: bool) -> Value {
    json!({ "content": [{ "type": "text", "text": text }], "isError": is_error })
}

fn json_result(v: &Value) -> Value {
    text_result(serde_json::to_string_pretty(v).unwrap_or_default(), false)
}

fn account_given(args: &Value) -> bool {
    args.get("account").and_then(Value::as_str).is_some_and(|s| !s.trim().is_empty())
}

/// The account that holds the machine `name`, or else monitors it (an external machine).
fn owner_of(app: &AppState, name: &str) -> Option<Acct> {
    let accts = app.all_accts();
    if let Some(a) = accts.iter().find(|a| a.status().machine(name).is_some()) {
        return Some(a.clone());
    }
    accts.into_iter().find(|a| a.rt.probe.lock().unwrap().contains_key(name))
}

/// The account a machine tool works on: the account given, else the one that holds (or
/// monitors) the machine given, else the only account that holds machines.
fn resolve_machine(app: &AppState, args: &Value) -> Result<Acct, String> {
    if account_given(args) {
        return resolve(app, args);
    }
    if let Some(name) = machine_arg(args).map(str::trim).filter(|s| !s.is_empty()) {
        return owner_of(app, name).ok_or_else(|| format!("找不到机器 {name}（会话名见 get_status）"));
    }
    let mut holders: Vec<Acct> = app.all_accts().into_iter().filter(|a| !a.status().machines.is_empty()).collect();
    match holders.len() {
        0 => Ok(app.default_acct()),
        1 => Ok(holders.remove(0)),
        _ => Err("几个账号都持有机器，请用 machine 指明是哪一台（会话名见 get_status）".into()),
    }
}

/// The account a tool that spends or reports for one account works on: the account given, or
/// the only one there is.
fn resolve_account(app: &AppState, args: &Value) -> Result<Acct, String> {
    if account_given(args) {
        return resolve(app, args);
    }
    let mut all = app.all_accts();
    if all.len() == 1 {
        return Ok(all.remove(0));
    }
    Err("有多个账号，请用 account 指明是哪一个（见 list_accounts）".into())
}

/// The accounts a report covers: the one given, or all of them.
fn report_accounts(app: &AppState, args: &Value) -> Result<Vec<Acct>, String> {
    if account_given(args) {
        Ok(vec![resolve(app, args)?])
    } else {
        Ok(app.all_accts())
    }
}

fn resolve(app: &AppState, args: &Value) -> Result<Acct, String> {
    let key = args.get("account").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty());
    let Some(key) = key else { return Ok(app.default_acct()) };
    if let Some(a) = app.acct(key) {
        return Ok(a);
    }
    app.all_accts()
        .into_iter()
        .find(|a| a.name() == key)
        .ok_or_else(|| format!("找不到账号：{key}"))
}

fn account_summary(acct: &Acct) -> Value {
    let s = acct.status();
    json!({
        "id": acct.id(),
        "name": acct.name(),
        "phase": s.phase,
        "grabbing": s.grabbing > 0,
        "machines": s.machines,
        "usage": acct.usage(),
    })
}

fn exec_text(snap: &exec::ExecSnapshot) -> String {
    const TAIL: usize = 20_000;
    let out = &snap.output;
    let start = out.len().saturating_sub(TAIL);
    let start = (start..=out.len()).find(|&i| out.is_char_boundary(i)).unwrap_or(out.len());
    let mut text = String::new();
    match &snap.result {
        None => text.push_str(&format!(
            "仍在运行（run_id {}，已运行 {} 秒）。稍后调用 get_exec_result 查看结果。\n",
            snap.run_id,
            (crate::state::now_ms() - snap.started_at) / 1000
        )),
        Some(r) if r.ok => text.push_str(&format!("执行完成，用时 {:.1} 秒。\n", r.duration_ms as f64 / 1000.0)),
        Some(r) if r.timed_out => text.push_str("执行超时，远端代码可能仍在运行（可用 restart_kernel 中断）。\n"),
        Some(r) if r.cancelled => text.push_str("已停止等待，远端代码可能仍在运行。\n"),
        Some(r) => text.push_str(&format!("执行失败，退出码 {:?}。\n", r.exit_code)),
    }
    if start > 0 {
        text.push_str(&format!("（输出较长，只显示最后 {TAIL} 个字节）\n"));
    }
    text.push_str("----- 输出 -----\n");
    text.push_str(&out[start..]);
    text
}

fn apply_config_patch(cfg: &mut Config, args: &Value) -> Result<(), String> {
    if let Some(c) = args.get("candidates") {
        let list: Vec<Candidate> =
            serde_json::from_value(c.clone()).map_err(|e| format!("candidates 格式不对：{e}"))?;
        cfg.candidates = list;
    }
    let u64_field = |name: &str| args.get(name).and_then(Value::as_u64);
    if let Some(v) = u64_field("interval_secs") {
        cfg.interval_secs = v;
    }
    if let Some(v) = u64_field("jitter_secs") {
        cfg.jitter_secs = v;
    }
    if let Some(v) = u64_field("max_rounds") {
        cfg.max_rounds = v;
    }
    if let Some(v) = u64_field("attempt_timeout_secs") {
        cfg.attempt_timeout_secs = v;
    }
    if let Some(v) = u64_field("keepalive_interval_secs") {
        cfg.keepalive_interval_secs = v;
    }
    if let Some(v) = args.get("session_prefix").and_then(Value::as_str) {
        cfg.session_prefix = v.trim().to_string();
    }
    if let Some(v) = args.get("keepalive_enabled").and_then(Value::as_bool) {
        cfg.keepalive_enabled = v;
    }
    if let Some(v) = args.get("regrab_on_lost").and_then(Value::as_bool) {
        cfg.regrab_on_lost = v;
    }
    cfg.validate()
}

async fn call_tool(app: &AppState, name: &str, args: &Value) -> Result<Value, String> {
    match name {
        "list_accounts" => {
            let list: Vec<Value> = app.all_accts().iter().map(account_summary).collect();
            Ok(json_result(&json!(list)))
        }
        "get_status" => {
            let cfg = app.task();
            let name_of = |id: &str| app.acct(id).map(|a| a.name()).unwrap_or_else(|| "已删除的账号".into());
            let candidates: Vec<String> = cfg
                .candidates
                .iter()
                .filter(|c| c.enabled)
                .map(|c| {
                    let id = if c.account.is_empty() { crate::config::DEFAULT_ACCOUNT_ID } else { c.account.as_str() };
                    format!("{}（给「{}」）", c.label(), name_of(id))
                })
                .collect();
            let accounts: Vec<Value> = report_accounts(app, args)?
                .iter()
                .map(|a| json!({ "account": { "id": a.id(), "name": a.name() }, "status": a.status() }))
                .collect();
            let v = json!({
                "accounts": accounts,
                "enabled_candidates": candidates,
                "keepalive_enabled": cfg.keepalive_enabled,
            });
            Ok(json_result(&v))
        }
        "get_usage" => {
            let refresh = args.get("refresh").and_then(Value::as_bool).unwrap_or(false);
            let mut out = Vec::new();
            for acct in report_accounts(app, args)? {
                let info = match acct.usage() {
                    Some(u) if !refresh => u,
                    _ => usage::refresh(&acct).await,
                };
                out.push(json!({ "account": acct.name(), "usage": info }));
            }
            Ok(json_result(&if out.len() == 1 { out.remove(0) } else { json!(out) }))
        }
        "get_logs" => {
            let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(50).clamp(1, 500) as usize;
            let filter = match args.get("account").and_then(Value::as_str).filter(|s| !s.trim().is_empty()) {
                Some(_) => Some(resolve(app, args)?.id().to_string()),
                None => None,
            };
            let logs: Vec<_> = app
                .logs()
                .into_iter()
                .filter(|e| filter.as_ref().map(|f| e.account.as_deref() == Some(f.as_str())).unwrap_or(true))
                .collect();
            let names: std::collections::HashMap<String, String> =
                app.all_accts().iter().map(|a| (a.id().to_string(), a.name())).collect();
            let lines: Vec<String> = logs[logs.len().saturating_sub(limit)..]
                .iter()
                .map(|e| {
                    let t = chrono::DateTime::<chrono::Utc>::from_timestamp_millis(e.ts)
                        .map(|d| d.format("%Y-%m-%d %H:%M:%S UTC").to_string())
                        .unwrap_or_default();
                    let acc = e.account.as_ref().map(|a| format!(" [{}]", names.get(a).cloned().unwrap_or_else(|| a.clone()))).unwrap_or_default();
                    format!("{t}{acc} {}: {}", e.level, e.msg)
                })
                .collect();
            Ok(text_result(if lines.is_empty() { "（没有日志）".into() } else { lines.join("\n") }, false))
        }
        "list_sessions" => {
            let accts = report_accounts(app, args)?;
            let (mut parts, mut failed) = (Vec::new(), false);
            for acct in &accts {
                let out = colab::simple(acct, &["sessions"], 90).await.map_err(|e| format!("{e:#}"))?;
                let text = out.combined();
                failed |= !out.ok();
                let text = if text.trim().is_empty() { "（没有会话）".to_string() } else { text };
                parts.push(if accts.len() > 1 { format!("== {} ==\n{text}", acct.name()) } else { text });
            }
            Ok(text_result(parts.join("\n\n"), failed))
        }
        "get_config" => Ok(json_result(&json!(app.task()))),
        "get_machine_metrics" => {
            let acct = resolve_machine(app, args)?;
            let machine = args.get("machine").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
            if let Some(range) = args.get("range").and_then(Value::as_str) {
                let (data_dir, account, range) = (app.data_dir.clone(), acct.id().to_string(), range.to_string());
                let machine2 = machine.clone();
                let series = tokio::task::spawn_blocking(move || {
                    crate::probe::metrics::series(&data_dir, &account, &range, machine2.as_deref())
                })
                .await
                .map_err(|e| e.to_string())?
                .ok_or("range 只支持 1h/6h/24h/3d/7d/30d")?;
                let stat = |f: fn(&crate::probe::metrics::Point) -> Option<f64>| {
                    let vals: Vec<f64> = series.points.iter().filter_map(f).collect();
                    if vals.is_empty() {
                        return json!(null);
                    }
                    let avg = vals.iter().sum::<f64>() / vals.len() as f64;
                    let max = vals.iter().cloned().fold(f64::MIN, f64::max);
                    json!({ "avg_percent": (avg * 10.0).round() / 10.0, "max_percent": max })
                };
                return Ok(json_result(&json!({
                    "account": acct.name(),
                    "range": series.range,
                    "machine": series.selected,
                    "machines_in_range": series.sessions,
                    "bucket_seconds": series.bucket_ms / 1000,
                    "buckets_with_data": series.points.len(),
                    "gpu_util": stat(|p| p.gpu),
                    "vram_used": stat(|p| p.vram),
                    "cpu": stat(|p| p.cpu),
                    "memory_used": stat(|p| p.mem),
                    "disk_used": stat(|p| p.disk),
                })));
            }
            let v = crate::probe::summaries(&acct, machine.as_deref());
            if v["machines"].as_array().map(|a| a.is_empty()).unwrap_or(true) {
                return Ok(text_result(
                    match &machine {
                        Some(m) => format!("「{}」没有在监控机器 {m}", acct.name()),
                        None => format!("「{}」没有正在监控的机器", acct.name()),
                    },
                    false,
                ));
            }
            Ok(json_result(&v))
        }
        "get_exec_result" => {
            let acct = resolve_machine(app, args)?;
            // the named machine, the only one held, or else the machine of the latest run
            let snap = match acct.pick_machine(machine_arg(args)) {
                Ok(m) => exec::snapshot(&acct, &m.name),
                Err(e) if machine_arg(args).is_some() => return Err(e),
                Err(_) => exec::snapshots(&acct).pop(),
            };
            Ok(match snap {
                Some(snap) => text_result(exec_text(&snap), snap.result.as_ref().map(|r| !r.ok).unwrap_or(false)),
                None => text_result("还没有执行记录".into(), false),
            })
        }
        "start_grab" => {
            let acct = resolve_account(app, args)?;
            let another = args.get("another").and_then(Value::as_bool).unwrap_or(false);
            let machines = acct.status().machines;
            if machines.is_empty() || another {
                grabber::start(&acct, another).await?;
                let text = if machines.is_empty() {
                    format!("「{}」已开始抢机", acct.name())
                } else {
                    format!("「{}」已持有 {} 台机器，开始再抢一台", acct.name(), machines.len())
                };
                return Ok(text_result(text, false));
            }
            // an account that holds a machine gets no second one unless asked for
            if !acct.config().keepalive_enabled {
                return Err("已持有机器，但未开启自动保活。要再抢一台，请传 another=true".into());
            }
            let mut resumed = 0;
            for m in machines.iter().filter(|m| !m.keepalive_active) {
                if grabber::keepalive_start(&acct, &m.name).is_ok() {
                    resumed += 1;
                }
            }
            Ok(text_result(
                format!(
                    "「{}」已持有 {} 台机器，恢复了 {resumed} 台的保活；要再抢一台，请传 another=true",
                    acct.name(),
                    machines.len()
                ),
                false,
            ))
        }
        "stop_task" => {
            let acct = resolve_account(app, args)?;
            let stopped = grabber::stop_all(&acct).await;
            Ok(text_result(
                if stopped { format!("「{}」的抢机和保活已停止", acct.name()) } else { format!("「{}」没有正在运行的抢机或保活", acct.name()) },
                false,
            ))
        }
        "release_machine" => {
            let acct = resolve_machine(app, args)?;
            let force = args.get("force").and_then(Value::as_bool).unwrap_or(false);
            let msg = grabber::release(&acct, machine_arg(args), force).await?;
            Ok(text_result(msg, false))
        }
        "run_code" => {
            let acct = resolve_machine(app, args)?;
            let code = args.get("code").and_then(Value::as_str).ok_or("缺少 code 参数")?;
            let lang = match args.get("language").and_then(Value::as_str).unwrap_or("python") {
                "shell" | "bash" | "sh" => Lang::Shell,
                _ => Lang::Python,
            };
            let timeout = args.get("timeout_secs").and_then(Value::as_u64).unwrap_or(300);
            let (_run_id, session, done) = exec::start(&acct, machine_arg(args), code, lang, timeout, "mcp")?;
            let _ = tokio::time::timeout(Duration::from_secs(RUN_CODE_WAIT_SECS.min(timeout + 5)), done).await;
            // the record goes with the machine when it is released or lost meanwhile
            let snap = exec::snapshot(&acct, &session).ok_or("机器已经不在面板上，执行记录没有保留")?;
            let failed = snap.result.as_ref().map(|r| !r.ok).unwrap_or(false);
            Ok(text_result(exec_text(&snap), failed))
        }
        "restart_kernel" => {
            let acct = resolve_machine(app, args)?;
            let held = acct.pick_machine(machine_arg(args))?;
            let out = colab::simple(&acct, &["restart-kernel", "-s", held.name.as_str()], 120)
                .await
                .map_err(|e| format!("{e:#}"))?;
            if out.ok() {
                acct.log("info", format!("MCP 重启了 {} 的内核", held.name));
            }
            Ok(text_result(if out.ok() { "内核已重启".into() } else { out.summary() }, !out.ok()))
        }
        "update_config" => {
            let mut cfg = app.task();
            apply_config_patch(&mut cfg, args)?;
            // a new candidate list may name its accounts by name (none given: the default account, see validate)
            if args.get("candidates").is_some() {
                for c in &mut cfg.candidates {
                    if app.acct(&c.account).is_some() {
                        continue;
                    }
                    let found = app.all_accts().into_iter().find(|a| a.name() == c.account).map(|a| a.id().to_string());
                    match found {
                        Some(id) => c.account = id,
                        None => return Err(format!("找不到账号：{}", c.account)),
                    }
                }
            }
            app.update_task(move |c| {
                *c = cfg;
                Ok(())
            })?;
            app.log("info", "MCP 修改了任务配置");
            Ok(json_result(&json!(app.task())))
        }
        _ => Err(format!("未知工具：{name}")),
    }
}

/// Handle one JSON-RPC message; `None` for notifications and client responses.
async fn handle_message(app: &AppState, msg: &Value) -> Option<Value> {
    let method = msg.get("method").and_then(Value::as_str)?;
    let id = msg.get("id").filter(|v| !v.is_null()).cloned();
    let params = msg.get("params").cloned().unwrap_or_else(|| json!({}));
    let cfg = app.mcp_config();

    let result: Result<Value, (i64, String)> = match method {
        "initialize" => {
            let requested = params.get("protocolVersion").and_then(Value::as_str).unwrap_or(FALLBACK_VERSION);
            let version = if PROTOCOL_VERSIONS.contains(&requested) { requested } else { FALLBACK_VERSION };
            if id.is_some() {
                app.log("info", "MCP 客户端已连接");
            }
            Ok(json!({
                "protocolVersion": version,
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": { "name": "colab-grabber", "title": "Colab Grabber", "version": env!("CARGO_PKG_VERSION") },
                "instructions": "Colab 抢机面板。可以查询账号、任务状态和计算单元，开始/停止抢机，释放机器，在持有的机器上执行代码，修改任务配置。账号只是 Colab 登录，任务配置所有账号共用一份。机器按会话名找（所有账号的机器都可以），不用填账号；开始/停止抢机要用 account（账号 ID 或名称）指明是哪个账号。持有机器会持续消耗计算单元，用完请释放。"
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(tools_list(&cfg)),
        "tools/call" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            match tool_defs().iter().find(|(n, ..)| *n == name).map(|t| t.1) {
                None => Err((-32602, format!("未知工具：{name}"))),
                Some(perm) if !allowed(&cfg, perm) => Ok(text_result("这项操作未在面板的 MCP 设置中授权".into(), true)),
                Some(_) => {
                    match args.get("account").and_then(Value::as_str).filter(|s| !s.trim().is_empty()) {
                        Some(target) => app.log("info", format!("MCP 调用 {name}（{target}）")),
                        None => app.log("info", format!("MCP 调用 {name}")),
                    }
                    Ok(match call_tool(app, name, &args).await {
                        Ok(v) => v,
                        Err(e) => text_result(e, true),
                    })
                }
            }
        }
        m if m.starts_with("notifications/") => return None,
        _ => Err((-32601, format!("Method not found: {method}"))),
    };

    let id = id?; // notifications get no response
    Some(match result {
        Ok(r) => json!({ "jsonrpc": "2.0", "id": id, "result": r }),
        Err((code, message)) => json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }),
    })
}

/// Process a POSTed body (a single message or a batch). `None` = nothing to send (202).
pub async fn handle_body(app: &AppState, body: &[u8]) -> Option<Value> {
    let parsed: Value = match serde_json::from_slice(body) {
        Ok(v) => v,
        Err(e) => {
            return Some(json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32700, "message": format!("Parse error: {e}") } }))
        }
    };
    match parsed {
        Value::Array(items) => {
            let mut out = Vec::new();
            for item in &items {
                if let Some(r) = handle_message(app, item).await {
                    out.push(r);
                }
            }
            if out.is_empty() {
                None
            } else {
                Some(Value::Array(out))
            }
        }
        msg => handle_message(app, &msg).await,
    }
}
