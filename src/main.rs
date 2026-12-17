mod agent;
mod auth;
mod chat;
mod colab;
mod config;
mod exec;
mod expand;
mod grabber;
mod inference;
mod library;
mod mcp;
mod openai;
mod page;
mod plugins;
mod probe;
mod state;
mod warm;
mod web;

use std::path::PathBuf;

use anyhow::Context;

use crate::state::AppState;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let data_dir = PathBuf::from(std::env::var("DATA_DIR").unwrap_or_else(|_| "/data".into()));
    std::fs::create_dir_all(&data_dir)
        .with_context(|| format!("无法创建数据目录 {}", data_dir.display()))?;

    let bind = std::env::var("BIND").unwrap_or_else(|_| "0.0.0.0:8080".into());
    let admin_user = std::env::var("ADMIN_USER")
        .ok()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "admin".into());
    // Validate both files before installing built-ins (which can save config) or resuming any work.
    let mut cfg = config::load(&data_dir)?;
    let runtime = state::RuntimeSnapshot::load(&data_dir, &cfg)?;
    let admin_pass = resolve_admin_password(&data_dir)?;

    // Provision once, after validating both snapshots and before accepting any client.
    if cfg.mcp.token.is_empty() {
        cfg.mcp.token = config::McpConfig::new_token();
        config::save(&data_dir, &cfg).context("无法保存 MCP 访问令牌")?;
    }

    // before anything else uses the data: unedited built-in plugins updated, missing ones installed
    let mut boot_log: Vec<(&'static str, String)> = Vec::new();
    plugins::update_unedited_builtins(&data_dir, &mut cfg, &mut boot_log);
    plugins::install_builtins(&data_dir, &mut cfg, &mut boot_log);
    let app = AppState::new(data_dir.clone(), cfg, admin_user, admin_pass);
    app.log("info", format!("Perch 启动，数据目录 {}", data_dir.display()));
    for (level, msg) in boot_log {
        app.log(level, msg);
    }
    plugins::load_all(&app);
    chat::load(&app);
    openai::load(&app);
    auth::load_sessions(&app);

    // A restart (e.g. image update) must not forget a held machine, nor stop a grab or a keep-alive.
    for acct in app.restore_runtime(runtime) {
        acct.log("info", "检测到重启前任务正在运行，正在恢复");
        grabber::resume(&acct).await;
    }

    for acct in app.all_accts() {
        probe::warm_start(&acct);
    }
    probe::spawn_sweeper(app.clone());
    colab::usage::spawn_poller(app.clone());

    let router = web::router(app.clone());
    let listener = tokio::net::TcpListener::bind(&bind)
        .await
        .with_context(|| format!("无法监听 {bind}"))?;
    println!("listening on http://{bind}");
    axum::serve(listener, router).await?;
    Ok(())
}

/// Use ADMIN_PASSWORD if set; otherwise generate one once and keep it in the data dir.
fn resolve_admin_password(data_dir: &std::path::Path) -> anyhow::Result<String> {
    if let Some(p) = std::env::var("ADMIN_PASSWORD").ok().filter(|s| !s.is_empty()) {
        return Ok(p);
    }
    let path = data_dir.join("admin_password.txt");
    if let Ok(existing) = std::fs::read_to_string(&path) {
        let existing = existing.trim().to_string();
        if !existing.is_empty() {
            println!("未设置 ADMIN_PASSWORD，使用 {} 中保存的密码", path.display());
            return Ok(existing);
        }
    }
    let generated = auth::random_token(20);
    std::fs::write(&path, &generated)
        .with_context(|| format!("无法写入 {}", path.display()))?;
    state::restrict_permissions(&path);
    println!("==================================================");
    println!(" 未设置 ADMIN_PASSWORD，已生成随机管理员密码：");
    println!("   {generated}");
    println!(" 已保存到 {}", path.display());
    println!("==================================================");
    Ok(generated)
}
