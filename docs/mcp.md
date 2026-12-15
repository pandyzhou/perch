# MCP

[← 返回 README](../README.md)

面板提供 MCP 服务（Streamable HTTP），让 Claude Code、Cursor 等 AI 客户端可以操作面板：

- 查询：账号、任务状态、计算单元、日志、会话、任务配置、执行结果
- 控制任务：开始/停止抢机、释放机器
- 执行代码：在持有的机器上运行 Python / Shell、重启内核
- 修改配置：候选机型、重试和保活设置

`run_code`、`get_exec_result`、`restart_kernel`、`release_machine`、`get_machine_metrics` 用 `machine` 参数（会话名，见 `get_status` 的 `machines`）指明是哪一台，所有账号的机器都按会话名找，不用填账号；只有一台机器时可以不填。`get_status`、`get_usage`、`list_sessions` 不填 `account` 时返回所有账号。`start_grab` 和 `stop_task` 用 `account` 指明是哪个账号（只有一个账号时可以不填）；`start_grab` 在账号已经持有机器时只恢复已停止的保活，不会再抢，要再抢一台需要传 `another=true`，以免 AI 客户端无意中多开机器。`stop_task` 会停止这个账号正在进行的抢机和它所有机器的保活。`get_config`、`update_config` 读写所有账号共用的任务配置。

在「MCP」页生成访问令牌（服务器只保存哈希，令牌只显示一次），四类权限可以单独开关。地址是 `https://<你的域名>/mcp`，令牌放在 `Authorization: Bearer <令牌>` 请求头里；只能填 URL 的客户端可以用 `https://<你的域名>/mcp/<令牌>`（这种方式下令牌会出现在反向代理的访问日志里）。每次调用都会记在面板日志中。

`run_code` 最多等待约 50 秒（反向代理一般 60 秒超时），没结束就先返回已有输出，代码继续运行，之后用 `get_exec_result` 取结果。
