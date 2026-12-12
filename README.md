# Colab Grabber

定时调用 Google 官方 [Colab CLI](https://github.com/googlecolab/google-colab-cli)（`google-colab-cli`）申请 Colab 运行时（GPU / TPU），带 Web 管理页面。后端用 Rust（axum）编写，打包成 Docker 镜像。

## 功能

- **按优先级抢机**：可以配置一个或多个候选机型（T4 / L4 / G4 / H100 / A100、TPU v5e1 / v6e1、CPU，可选高内存）。每轮从上到下依次 `colab new`，哪个先成功就用哪个。
- **重试策略**：可以设置每轮间隔（最少 30 秒）、随机抖动、最大轮数和单次超时。
- **抢到之后**：页面显示会话名和链接，同时发 Webhook。可选自动保活：定时用 `colab exec` 执行一行代码，60 秒没有结果算失败，失败后立即重试一次；重试也失败才记一次失败，连续失败 3 次后去 `colab sessions` 确认会话是否还在；机器持有满 24 小时会被 Colab 收回，面板在那前后每 30 秒确认一次，会话一消失就立刻从列表里移除，不用等保活失败；会话丢失时可以选择自动重抢。
- **一个账号多台机器**：已经持有机器时，「开始抢机」按钮变成「再抢一台」，按任务配置里启用的机型再抢一台，已有的机器照常保活。每台机器各自保活，可以单独停止 / 恢复保活、单独释放；丢失的那台按配置重抢，不影响其他机器。同一时间只进行一次抢机。能同时开几台由 Colab 对账号的限制决定，每台都会消耗计算单元。
- **账号与登录**：
  - 页面内 OAuth：点按钮拿到 Google 授权链接，把授权码粘贴回页面即可
  - 上传 ADC JSON（`gcloud auth application-default login` 生成的文件）
- **实时日志**：通过 SSE 推送每次尝试的结果。
- **计算单元**：后台定时查询每个账号的余额、每小时消耗和活动中的机器数（默认每 5 分钟，可在「状态」页调整或关闭），显示在「状态」页每个账号的那一栏里。
- **会话管理**：查看 `colab sessions`，按名称停止会话，查询 `colab usage`。
- **登录保护**：单管理员账号，Cookie 为 HttpOnly + SameSite=Strict。

## 截图

> 界面采用孟菲斯（Memphis）风格，有浅色和深色两套主题：右上角的「深色」按钮切换（登录页也有），选择记在这个浏览器里，默认浅色。截图用的是模拟数据、浅色主题。

| 状态与实时日志 | 任务配置 |
|---|---|
| ![状态](docs/screenshots/dashboard.png) | ![任务配置](docs/screenshots/config.png) |
| **账号** | **Webhook 通知** |
| ![账号](docs/screenshots/credentials.png) | ![通知](docs/screenshots/webhook.png) |
| **会话** | **登录** |
| ![会话](docs/screenshots/sessions.png) | ![登录](docs/screenshots/login.png) |

## 机器监控

抢到机器后，面板会自动在机器上装一个监控探针（「状态」页的「机器监控」卡片里可以关闭自动安装、手动安装或重装；持有多台机器时每台各装各的，「安装探针 / 重装探针」作用于卡片里当前查看的那台）。探针是一个只用 Python 标准库的小脚本，以独立进程在后台运行，不占用 Jupyter 内核，所以机器在跑训练时也能照常上报。它每隔几秒（默认 15 秒）采集 GPU 利用率、显存、温度、功耗，以及 CPU、内存、磁盘，带着这台机器专属的令牌上报到面板的 `/api/probe`。机器释放或丢失后令牌作废，探针收到拒绝后会自己退出。

不是面板抢到的机器（比如自己用 colab CLI 开的会话）也能监控：点「监控其他机器」，输入一个名称，面板会生成一段安装代码，在那台机器上运行即可（notebook 单元格或 `colab exec -s 会话名`）。一个账号可以同时监控多台机器（面板抢到的和外部的互不影响），卡片上方可以切换查看哪台，「停止监控」只作用于当前查看的机器。面板抢到的机器被释放或回收时，它的监控会自动结束；外部机器被回收时面板得不到通知，所以探针连续 5 分钟没有上报就自动停止监控（上报间隔设为 60 秒时是 10 分钟；已保存的数据还在，「历史趋势」里照样能看），之后要再监控需要重新生成安装代码。

监控数据会写到 `/data/metrics/<账号>/<日期>.jsonl`，一直保留，直到你在「历史趋势」里删除（按机器删除；删除账号时也会一起删除）。按 15 秒的间隔，每台机器每天约 1 MB。「历史趋势」可以按机器查看 1 小时到 30 天的 GPU、显存、CPU、内存、磁盘占用率曲线，每个时间桶取平均值，带数据表视图。

探针上报的地址取自你用域名打开面板时的地址（需要 HTTPS），Colab 机器要能访问到这个地址。页面上显示当前值、最近 30 分钟的趋势和数据表；MCP 也有对应的 `get_machine_metrics` 工具。

## 终端

「终端」页可以在持有的任意一台机器上执行 Python 或 Shell 代码（底层是 `colab exec`，代码在 Colab 机器上运行），输出实时显示，Ctrl+Enter 执行，最近的代码保存在浏览器的历史记录里。「停止等待」只会断开本地等待，远端已经开始的代码会继续运行；需要中断时点「重启内核」。执行代码期间，这台机器的保活会自动跳过，避免和你的代码抢同一个内核。

持有多台机器时（不管属于哪个账号），终端上方会出现一排机器按钮，用来选择在哪台上执行。每台机器各有自己的执行记录和输出，可以同时各跑一段代码；机器释放或丢失后，它的执行记录也随之清除。

## ComfyUI

面板「生图」页分三个子页：生成、画廊和 ComfyUI。「生图 › ComfyUI」里每台持有的机器占一行（不管属于哪个账号），每台都可以各自部署一个 ComfyUI，同时运行。只在点那一行的「部署」时部署，抢到机器后不会自动部署。部署时选模型组合，按机型预选：T4 显存小、不支持 BF16，用「标准」；L4、A100 等用「高画质」。机器上会运行一个部署程序：安装 ComfyUI（含 ComfyUI-Manager），下载 MOSS-Image 权重，启动 ComfyUI（只监听 127.0.0.1），然后主动连回面板。权重有两种组合：标准组合是 int8 DiT + 小号 VAE，约 16.4 GB；高画质组合是 BF16 DiT + 完整 VAE，约 20.9 GB。两种组合的文本编码器都是 Heretic 版 Qwen3.5 9B（int8，去掉了拒答，取自 Hugging Face 的 rzgar/Heretical-Qwen3.5-9B-int8-convrot-Comfy，固定在一个版本上），官方的 w4a8 文本编码器不再下载；已保存的工作流里还写着它的，部署时会自动改成新的文件名。

部署好后点那一行的「打开 ComfyUI」，地址是 `https://<面板域名>/comfy/<账号>/<会话名>/`，由面板的登录保护，不开任何公网隧道。所有机器共用一份文件：工作流、ComfyUI 设置、上传的图片和生成的文件会实时保存到面板的 `/data/comfy/default/`，在一台机器上保存或删除的工作流和上传的图片，几秒内同步到其他正在运行的机器（两台同时改同一个工作流时，以最后保存的为准）；装过的自定义节点也会记下来，其他机器重新部署后生效。新部署的机器自动恢复这些文件，生成的图片在机器释放后仍然保存在面板上。额外模型和下载令牌也是所有机器共用。

「生图 › ComfyUI」里的「额外模型」可以添加 Civitai 模型页面链接或 HuggingFace 文件链接（例如 LoRA），每次部署都会自动下载到对应的模型文件夹；机器运行期间新添加的会在 30 秒内下载。Civitai 模型会记下作者给的触发词。Civitai 和 HuggingFace 的令牌保存在面板服务器上，只发给对应的网站。

第一次部署时会把 ComfyUI 官方的三个 MOSS-Image 工作流放进已保存的工作流：文生图、改图（Image Edit）和按颜色 / 深度控制（Color/Depth Control），每个只放一次，删掉后不会再放回来。ComfyUI 启动后，部署程序会在后台下载改图和重画要用的文件（改图 LoRA、控制 LoRA、MoGe 深度模型，约 3 GB），以及已保存的工作流里用到的其他官方文件，不耽误 ComfyUI 启动。

### 生图页

面板的「生图 › 生成」不打开 ComfyUI 自己的界面，直接用选中机器上的 ComfyUI 生成图片，有四种方式：

- **文生图**：写提示词生成。可以打开「提示词增强」，先让文本模型把一句话扩写成详细的英文描述（官方模板的做法）。
- **一句话改图**：上传图片，用一句话说怎么改；还可以再加两张参考图。
- **按参考图重画**：自动估计参考图的深度，保留构图和姿态，按提示词重新画。
- **图生图重绘**：以原图为底重绘，重绘幅度可调。

常用参数（提示词、画面比例和清晰度、步数、CFG、种子、数量、LoRA 和强度）直接显示，采样器、调度器、模型、SLG、提示词增强、实时预览等放在「高级设置」里。采样器只列 5 种、调度器 3 种，每种附一句说明，并标出当前方式的默认值；其余的在 ComfyUI 自己的界面里用。扩散模型、文本编码器和 VAE 的每个选项也附一句说明。选了带触发词的 LoRA 时，点触发词就能加进提示词。图片可以直接拖进来或用 Ctrl+V 粘贴。

生成好的图片先显示在右侧等你确认：点「放入画廊」才进入「生图 › 画廊」（历史画廊），点「丢弃」就从面板上删掉。没处理的图片会一直留在右侧（关掉页面再打开也还在），有多张时可以在图片下面的小图之间切换，也可以一次全部放入画廊。

画廊里的图片保存在面板上，可以放大、下载、复用参数（参数写在 PNG 里），或者拿去改图、重画、图生图。

生图页右上角选择用哪台机器的 ComfyUI 出图，默认上次用的那台；生图页的参数、等待确认的图片和画廊所有机器共用。选中的机器停掉 ComfyUI 或被释放后，页面会提示重新选一台，不会自己换。

放大后的图片可以用滚轮或双指缩放；鼠标点一下图片（触屏上是双击）或点左下角的比例数字，在「适应大小」和「原始大小」之间切换（本来就不大的图是放大到两倍）。放大以后按住可以拖动；左右拖动、按方向键或点箭头切到上一张、下一张。

在 ComfyUI 自己的界面里生成的文件不用确认，直接保存到面板。ComfyUI 在每台机器上都从 1 开始给文件编号，新机器传来的同名文件会另起名字保存，不会覆盖以前的。

ComfyUI 的前端文件会在第一次部署某个版本时复制到面板（约 33 MB），之后由面板直接提供，只有 API 请求经过机器，打开页面大约 10 秒。

反向代理需要放行 WebSocket。

## MCP

面板提供 MCP 服务（Streamable HTTP），让 Claude Code、Cursor 等 AI 客户端可以操作面板：

- 查询：账号、任务状态、计算单元、日志、会话、任务配置、执行结果
- 控制任务：开始/停止抢机、释放机器
- 执行代码：在持有的机器上运行 Python / Shell、重启内核
- 修改配置：候选机型、重试和保活设置

`run_code`、`get_exec_result`、`restart_kernel`、`release_machine`、`get_machine_metrics` 用 `machine` 参数（会话名，见 `get_status` 的 `machines`）指明是哪一台，所有账号的机器都按会话名找，不用填账号；只有一台机器时可以不填。`get_status`、`get_usage`、`list_sessions` 不填 `account` 时返回所有账号。`start_grab` 和 `stop_task` 用 `account` 指明是哪个账号（只有一个账号时可以不填）；`start_grab` 在账号已经持有机器时只恢复已停止的保活，不会再抢，要再抢一台需要传 `another=true`，以免 AI 客户端无意中多开机器。`stop_task` 会停止这个账号正在进行的抢机和它所有机器的保活。`get_config`、`update_config` 读写所有账号共用的任务配置。

在「MCP」页生成访问令牌（服务器只保存哈希，令牌只显示一次），四类权限可以单独开关。地址是 `https://<你的域名>/mcp`，令牌放在 `Authorization: Bearer <令牌>` 请求头里；只能填 URL 的客户端可以用 `https://<你的域名>/mcp/<令牌>`（这种方式下令牌会出现在反向代理的访问日志里）。每次调用都会记在面板日志中。

`run_code` 最多等待约 50 秒（反向代理一般 60 秒超时），没结束就先返回已有输出，代码继续运行，之后用 `get_exec_result` 取结果。

## 多账号

可以添加多个 Google 账号。账号只是一份 Colab 登录，任务配置和 ComfyUI 的设置所有账号共用一份，新加的账号登录后就能用：

- 各自登录（OAuth 或 ADC），凭证互相隔离。默认账号沿用原来的数据位置，新增账号放在 `/data/accounts/<账号ID>/`，运行 `colab` 时会切换到对应目录作为 `HOME`。
- 共用同一份任务配置（候选机型、重试、保活），各自抢机、持有机器（可以多台）、保活，可以同时运行。
- 「状态」页列出所有账号：每个账号一栏，显示它在做什么、余额，以及它自己的「开始抢机（再抢一台）/ 停止抢机」。「停止抢机」只停止正在进行的抢机，已有机器的保活在「持有的机器」里每台机器下面单独控制。持有的机器、机器监控、ComfyUI、终端和生图页都同时列出所有账号的机器，机器旁标着所属账号。
- 账号的添加、登录、重命名和删除在「账号」页，页面上方选择要管理的账号。默认账号不能删除；删除其他账号前，需要先停止它的抢机并释放机器。
- Webhook 通知所有账号共用，消息前面会带上账号名，模板里也可以用 `{{account}}`。

请遵守 Colab 的条款：每个账号由它的所有者使用，不要用多个账号绕过单个账号的使用限制。

## 部署

镜像由 GitHub Actions 构建并推送到 GHCR（`ghcr.io/<owner>/colab-grabber`），只构建 amd64。

```bash
# 私有仓库的镜像需要先登录 GHCR（用有 read:packages 权限的 PAT）
echo <PAT> | docker login ghcr.io -u <github用户名> --password-stdin

docker run -d --name colab-grabber --restart unless-stopped \
  -p 8080:8080 \
  -e ADMIN_USER=admin -e ADMIN_PASSWORD='换成强密码' \
  -v $(pwd)/data:/data \
  ghcr.io/<owner>/colab-grabber:latest
```

也可以用 `docker-compose.yml`，记得改镜像名和密码。

打开 `http://服务器IP:8080`，然后：

1. 在「账号」页登录 Colab（OAuth 或上传 ADC 文件），点「测试凭证」确认可用。
2. 在「任务配置」里添加候选机型并保存。
3. 回到「状态」页点「开始抢机」。

> 首次使用的账号要先在浏览器打开一次 https://colab.research.google.com/ 接受服务条款，否则分配会失败。

### 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `ADMIN_USER` | `admin` | 面板用户名 |
| `ADMIN_PASSWORD` | 随机生成 | 未设置时生成随机密码，打印在容器日志里并保存到 `/data/admin_password.txt` |
| `BIND` | `0.0.0.0:8080` | 监听地址 |
| `DATA_DIR` | `/data` | 配置、凭证、CLI 状态都存在这里 |
| `COOKIE_SECURE` | 空 | 通过 HTTPS 访问时设为 `true` |
| `TZ_OFFSET_HOURS` | `8` | Webhook `{{time}}` 使用的时区 |
| `COLAB_BIN` | `colab` | CLI 可执行文件路径 |

构建时可以用 `--build-arg COLAB_CLI_VERSION=x.y.z` 固定 CLI 版本。

### 数据目录（/data）

- `config.json`：任务配置、账号列表和其他设置（从按账号分开的配置合并时，原文件留作 `config.json.before-shared`）
- `comfy/default/`：所有机器的 ComfyUI 共用的文件（工作流和设置、上传的文件、生成的图片、缩略图、自定义节点列表）
- `adc.json`：上传的 ADC 凭证
- `.local/share/python_keyring/`：OAuth token（keyrings.alt 明文文件后端）
- `.config/colab-cli/`：CLI 的会话状态和设置

**这个目录里有能直接访问你 Google 账号 Colab 的凭证**，不要外泄。面板也不要裸露在公网上，至少设置强密码，最好放在 HTTPS 反向代理后面，或者只在内网或 VPN 里访问。

## Webhook

支持 POST 和 GET。URL、请求头和请求体里可以用这些占位符：`{{event}}`、`{{account}}`、`{{message}}`、`{{accelerator}}`、`{{session}}`、`{{url}}`、`{{time}}`。其中 event 取值为 `success`、`lost`、`auth_error` 或 `test`。

替换请求体时会自动做 JSON 转义，替换 URL 时会自动做 URL 编码。示例：

- 企业微信 / 钉钉：POST，请求体 `{"msgtype":"text","text":{"content":"{{message}} {{url}}"}}`
- 飞书：POST，请求体 `{"msg_type":"text","content":{"text":"{{message}} {{url}}"}}`
- Bark：GET，URL `https://api.day.app/<key>/Colab/{{message}}`

## 字体

- 中文：[MiSans](https://hyperos.mi.com/font/zh/)（小米），Bold 和 Heavy 两个字重。构建镜像时从 npm 包 `misans` 下载按 Unicode 区段拆好的 woff2 分片，打包进镜像，由 `/fonts/` 路由自托管，浏览器只会加载页面用到的分片。使用时遵守《MiSans 字体知识产权许可协议》。
- 英文：[u_DIN 1451 Mittelschrift](https://fontlibrary.org/en/font/u-din-1451-mittelschrift)，基于 Peter Wiegel 的 Alte DIN 1451 Mittelschrift，SIL Open Font License 1.1。字体文件和许可证在 `fonts/` 目录，原样打包进镜像。它只有一个字重，界面中英文按原本粗细显示，不做人工加粗。

## 第三方组件

- 图片放大后的缩放、拖动和滑动切换用的是 [PhotoSwipe](https://photoswipe.com) 5.4.4（Dmytro Semenov，MIT 许可证）。只带了它的核心文件 `photoswipe.umd.min.js`，是 npm 包 `photoswipe@5.4.4` 里 `dist/umd/` 下的原样文件，没有改动（sha256 `ba86fd2dadb31acd8e488540fedb5037c598bf86c63a2a804d5025271af6a323`），放在 `static/vendor/`，由面板自托管。它的工具栏、样式表和插件没有带进来：对话框、参数侧栏和按钮都是面板自己的，PhotoSwipe 只负责图片那一块。许可证全文在 `static/vendor/photoswipe.LICENSE.txt`，面板上的地址是 `/vendor/photoswipe.LICENSE.txt`。

## 注意事项

- 持有机器期间会持续消耗 Colab 计算单元，开启自动保活就会一直占着，用完记得在面板里「释放机器」。持有多台时每台都在消耗，「再抢一台」之前请确认余额够用。
- 请合理设置重试间隔。过于频繁地请求可能违反 [Colab 服务条款](https://research.google.com/colaboratory/tos_v6.html)，或者导致账号被限制。
- 官方 CLI 还在快速迭代，命令或输出格式变了可能需要调整本项目（失败判断只依赖退出码，凭证失效的识别是基于输出关键字的启发式判断）。

## 本地开发

```bash
cargo run   # 需要本机已安装 colab CLI（仅支持 Linux / macOS），默认数据目录为 /data，可用 DATA_DIR 改
```
