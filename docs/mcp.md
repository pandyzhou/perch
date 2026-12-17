# MCP

[← 返回 README](../README.md)

面板默认启用 MCP 服务（Streamable HTTP）。登录面板后，打开「MCP」页的「客户端配置」，按客户端复制 Claude Code 命令、Cursor 等客户端的 JSON 或完整 URL。三种配置都带有同一个访问令牌。刷新页面、重新登录或使用原数据目录重启面板，令牌都保持不变。

优先使用地址 `https://<你的域名>/mcp` 和请求头 `Authorization: Bearer <令牌>`。只能填 URL 的客户端可以用 `https://<你的域名>/mcp/<令牌>`，这种方式可能把令牌留在反向代理的访问日志里。

## 令牌和权限

访问令牌拥有以下全部权限，请只把配置交给可信的客户端。面板日志会记录工具调用。

- 查询账号、任务状态、计算单元、机器监控、日志、会话、任务配置和执行结果
- 开始或停止抢机、释放机器
- 在持有的机器上运行 Python 或 Shell 代码、重启内核
- 修改候选机型、重试和保活设置

面板在首次启动时自动生成令牌，把原文保存在数据目录的 `config.json` 中。请保护好这个文件及其备份，避免分享包含令牌的截图。

从只保存令牌哈希的旧版升级时，面板会生成一个可随时查看的新令牌。原先已启用并拥有全部权限的令牌仍可使用。原先停用或受限的令牌会失效。

如需更换令牌，管理员可用登录面板的会话向 `/api/mcp/token` 发送 `POST` 请求。所有旧令牌会立即失效，请刷新「MCP」页并更新各客户端的配置。

## 调用工具

`run_code`、`get_exec_result`、`restart_kernel`、`release_machine`、`get_machine_metrics` 用 `machine` 参数（会话名，见 `get_status` 的 `machines`）指明是哪一台，所有账号的机器都按会话名找，不用填账号；只有一台机器时可以不填。`get_status`、`get_usage`、`list_sessions` 不填 `account` 时返回所有账号。`start_grab` 和 `stop_task` 用 `account` 指明是哪个账号（只有一个账号时可以不填）；`start_grab` 在账号已经持有机器时只恢复已停止的保活，不会再抢，要再抢一台需要传 `another=true`，以免 AI 客户端无意中多开机器。`stop_task` 会停止这个账号正在进行的抢机和它所有机器的保活。`get_config`、`update_config` 读写所有账号共用的任务配置。

`run_code` 最多等待约 50 秒（反向代理一般 60 秒超时），没结束就先返回已有输出，代码继续运行，之后用 `get_exec_result` 取结果。
