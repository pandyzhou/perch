# Colab Grabber

Colab Grabber 是一个自己部署的 Web 面板：它定时调用 Google 官方的 [Colab CLI](https://github.com/googlecolab/google-colab-cli)（`google-colab-cli`）申请 Colab 运行时（GPU / TPU），抢到后保活，并在机器上部署插件：用 ComfyUI 生图，用 llama.cpp 运行对话模型。后端用 Rust（axum）编写，打包成 Docker 镜像。

![状态页](docs/screenshots/overview.png)

## 能做什么

- **抢机**：按优先级配置候选机型（T4 / L4 / G4 / H100 / A100、TPU、CPU），定时重试；可以把机型分给不同的 Google 账号，几个账号同时抢。
- **保活和多台机器**：抢到后可以自动保活，会话丢失时可以自动重抢；一个账号可以持有多台机器，每台单独保活、单独释放。
- **机器监控和终端**：自动装探针，显示 GPU、显存、CPU、内存、磁盘的当前值和历史趋势；可以在持有的任意一台机器上执行 Python 或 Shell 代码。
- **创作**：在机器上部署插件。内置的「MOSS 生图」用 ComfyUI 运行 MOSS-Image，有文生图、一句话改图、按参考图重画、图生图重绘四种方式；生成的文件进「素材库」，存在面板上，机器释放后还在。
- **对话**：内置的「对话模型」插件用 llama.cpp 运行 GGUF 格式的语言模型，面板里有对话页，同时提供 OpenAI 和 Anthropic 格式的对话接口，可以接 Cherry Studio、Claude Code、Codex 等客户端。
- **MCP**：让 Claude Code、Cursor 等 AI 客户端查询状态、开始和停止抢机、在机器上执行代码。
- **插件可以自己写**：一个插件是一个文件夹，决定机器上装什么、服务怎么启动、它在「创作」里的页面长什么样；面板自带插件编写说明（`/guide.html`）。

每一项的详细说明见下面的[文档](#文档)。

## 截图

> 界面采用孟菲斯（Memphis）风格，有浅色和深色两套主题：右上角的「深色」按钮切换（登录页也有），选择记在这个浏览器里，默认浅色。截图用的是模拟数据、浅色主题，由 `e2e/readme_shots.sh` 生成；里面的图片是用面板的「MOSS 生图」生成的。

| 创作：MOSS 生图 | 放大看图 |
|---|---|
| ![MOSS 生图](docs/screenshots/create.png) | ![放大看图](docs/screenshots/lightbox.png) |
| **素材库** | **对话** |
| ![素材库](docs/screenshots/library.png) | ![对话](docs/screenshots/chat.png) |
| **抢机** | **插件** |
| ![抢机](docs/screenshots/grab.png) | ![插件](docs/screenshots/plugins.png) |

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
2. 在「抢机」页添加候选机型（自动保存），每一行选给哪个账号。然后点「开始抢机」：分到机型的账号同时开始抢。抢机的过程在同一页最下面的「实时日志」里。

> 首次使用的账号要先在浏览器打开一次 https://colab.research.google.com/ 接受服务条款，否则分配会失败。

### 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `ADMIN_USER` | `admin` | 面板用户名 |
| `ADMIN_PASSWORD` | 随机生成 | 未设置时生成随机密码，打印在容器日志里并保存到 `/data/admin_password.txt` |
| `BIND` | `0.0.0.0:8080` | 监听地址 |
| `DATA_DIR` | `/data` | 配置、凭证、CLI 状态都存在这里 |
| `COOKIE_SECURE` | 空 | 通过 HTTPS 访问时设为 `true` |
| `TZ_OFFSET_HOURS` | `8` | 面板的时区：「API」页按天统计用量、新机器的会话名（`l4-1213-1911`）、ComfyUI 标签页标题里的时间都按它 |
| `COLAB_BIN` | `colab` | CLI 可执行文件路径 |
| `COLAB_PYTHON` | `python3` | 装着 Colab CLI 的那个 Python：CLI 丢了会话记录时，面板用它把记录补回去（镜像里不用改） |

镜像里的 Colab CLI 固定在 `Dockerfile` 里写的版本（`COLAB_CLI_VERSION`，现在是 0.8.1），要换版本就改那一行；自己构建时也可以用 `--build-arg COLAB_CLI_VERSION=x.y.z` 指定，留空是最新版。

### 数据目录（/data）

- `config.json`：任务配置、账号列表和其他设置（从按账号分开的配置合并时，原文件留作 `config.json.before-shared`）
- `plugins/<插件 id>/`：已安装的插件文件（在面板里编辑的就是它们）
- `plugin-data/<插件 id>/`：插件在所有机器间共用的文件（比如 MOSS 生图的工作流和 ComfyUI 设置、自定义节点列表）
- `library/`：素材库，`generated/<插件 id>/` 是插件生成的文件，`uploads/` 是上传的图片，`.thumbs/` 是缩略图
- `adc.json`：上传的 ADC 凭证
- `.local/share/python_keyring/`：OAuth token（keyrings.alt 明文文件后端）
- `.config/colab-cli/`：CLI 的会话状态和设置

**这个目录里有能直接访问你 Google 账号 Colab 的凭证**，不要外泄。面板也不要裸露在公网上，至少设置强密码，最好放在 HTTPS 反向代理后面，或者只在内网或 VPN 里访问。

## 文档

- [抢机、保活和机器](docs/machines.md)：候选机型和重试、抢到之后的确认和保活、会话丢失、一个账号多台机器、多账号、计算单元、机器监控、终端。
- [创作](docs/create.md)：「创作」页、MOSS 生图的四种方式、素材库和放大看图、对话页、语音合成页。
- [插件](docs/plugins.md)：安装、编辑和部署插件，MOSS 生图插件，对话模型插件的部署，语音合成插件。
- [对话接口（API）](docs/api.md)：三种格式的地址、令牌、客户端设置（Cherry Studio、Claude Code、Codex）、限制。
- [MCP](docs/mcp.md)：让 AI 客户端操作面板。
- 插件编写说明：面板自带，地址是 `/guide.html`，讲 `plugin.yaml`、`page:` 和 `build.js` 怎么写。
- [docs/architecture.md](docs/architecture.md)：代码结构（英文），给要改代码的人。

## 注意事项

- 持有机器期间会持续消耗 Colab 计算单元，开启自动保活就会一直占着，用完记得在面板里「释放机器」。持有多台时每台都在消耗，「再抢一台」之前请确认余额够用。
- 请合理设置重试间隔。过于频繁地请求可能违反 [Colab 服务条款](https://research.google.com/colaboratory/tos_v6.html)，或者导致账号被限制。
- 官方 CLI 还在快速迭代，命令或输出格式变了可能需要调整本项目（失败判断只依赖退出码，凭证失效的识别是基于输出关键字的启发式判断）。

## 字体和第三方组件

- 中文：[MiSans](https://hyperos.mi.com/font/zh/)（小米），Bold 和 Heavy 两个字重。构建镜像时从 npm 包 `misans` 下载按 Unicode 区段拆好的 woff2 分片，打包进镜像，由 `/fonts/` 路由自托管，浏览器只会加载页面用到的分片。使用时遵守《MiSans 字体知识产权许可协议》。
- 英文：[u_DIN 1451 Mittelschrift](https://fontlibrary.org/en/font/u-din-1451-mittelschrift)，基于 Peter Wiegel 的 Alte DIN 1451 Mittelschrift，SIL Open Font License 1.1。字体文件和许可证在 `fonts/` 目录，原样打包进镜像。它只有一个字重，界面中英文按原本粗细显示，不做人工加粗。
- 图片放大后的缩放、拖动和滑动切换用的是 [PhotoSwipe](https://photoswipe.com) 5.4.4（Dmytro Semenov，MIT 许可证）。只带了它的核心文件 `photoswipe.umd.min.js`，是 npm 包 `photoswipe@5.4.4` 里 `dist/umd/` 下的原样文件，没有改动（sha256 `ba86fd2dadb31acd8e488540fedb5037c598bf86c63a2a804d5025271af6a323`），放在 `static/vendor/`，由面板自托管。它的工具栏、样式表和插件没有带进来：对话框、参数侧栏和按钮都是面板自己的，PhotoSwipe 只负责图片那一块。许可证全文在 `static/vendor/photoswipe.LICENSE.txt`，面板上的地址是 `/vendor/photoswipe.LICENSE.txt`。

## 本地开发

```bash
(cd web && npm ci && npm run build)   # 页面是 web/ 里的 React 应用，先构建出 web/dist，二进制会把它编译进去
REQUIRE_WEB_DIST=1 cargo run          # 需要本机已安装 colab CLI（仅支持 Linux / macOS），默认数据目录为 /data，可用 DATA_DIR 改
```

不设 `REQUIRE_WEB_DIST` 时，没有 `web/dist` 也能编译，但这样的二进制没有页面（打开 `/` 返回 503）；设了就会在缺少 `web/dist/index.html` 时直接报错。

代码结构见 [docs/architecture.md](docs/architecture.md)；页面的浏览器检查见 [e2e/README.md](e2e/README.md)。
