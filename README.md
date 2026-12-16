<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="web/src/assets/logo/perch-gpu-dark.svg">
  <img src="web/src/assets/logo/perch-gpu.svg" width="140" alt="Perch logo">
</picture>
</p>

<div align="center">

<h1>Perch</h1>
<h4>Perch 是一个自己部署的 Web 面板，给几个人共用 Colab 账号和机器：它通过 Google 官方的 Colab CLI 抢占 GPU / TPU 机器并保活，再用插件在机器上部署 ComfyUI（MOSS 生图）和 llama.cpp（对话模型）。</h4>

[![镜像构建](https://github.com/pandyzhou/perch/actions/workflows/docker.yml/badge.svg)](https://github.com/pandyzhou/perch/actions/workflows/docker.yml)
[![前端检查](https://github.com/pandyzhou/perch/actions/workflows/web.yml/badge.svg)](https://github.com/pandyzhou/perch/actions/workflows/web.yml)
[![License](https://img.shields.io/badge/License-GPL--3.0-blue)](LICENSE)
![Rust](https://img.shields.io/badge/Rust-1.100.1%20%C2%B7%20axum%200.7-b7410e?logo=rust&logoColor=white)
![React](https://img.shields.io/badge/React-19-149eca?logo=react&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646cff?logo=vite&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-GHCR-2496ed?logo=docker&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.12%20~%203.14-3776ab?logo=python&logoColor=white)

<a href="#快速开始">快速开始</a> ｜
<a href="#插件">插件</a> ｜
<a href="docs/architecture.md">架构说明</a> ｜
<a href="#让-ai-帮你用">对话接口与 MCP</a> ｜
<a href="#参与开发">参与开发</a>

</div>

---

<p align="center">
<img src="docs/screenshots/overview.png" alt="Perch 状态页：账号和余额、持有的机器和上面的插件、GPU 显存 CPU 内存磁盘的监控" width="720"/>
</p>

## 能帮你做什么

- **抢机器，并守住它**：按优先级列出想要的机型（T4 / L4 / G4 / H100 / A100、TPU、CPU），面板定时重试，抢到后自动保活；会话丢了可以自动重抢。几个 Google 账号可以同时抢，一个账号也可以持有多台机器。
- **在机器上生图**：在「创作」页用内置的「MOSS 生图」出图，有文生图、一句话改图、按参考图重画、图生图重绘四种方式；也可以直接打开机器上的 ComfyUI。
- **跑一个对话模型**：内置的「对话模型」插件用 llama.cpp 运行 GGUF 格式的语言模型，面板里有对话页；Cherry Studio、Claude Code、Codex 等客户端也可以通过 OpenAI / Anthropic 兼容接口用它。
- **把作品留下来**：生成的文件进「素材库」，存在面板上，机器释放后还在。
- **让 AI 助手替你操作面板**：通过 MCP，Claude Code、Cursor 等客户端可以查询状态、开始和停止抢机、在机器上执行代码。

---

## 快速开始

只要三步：用 Docker 把面板跑起来，登录一个 Colab 账号，加一行候选机型再点「开始抢机」。

镜像由 GitHub Actions 构建，发布在 GHCR 的 `ghcr.io/pandyzhou/perch`，只有 amd64。

```bash
docker run -d --name perch --restart unless-stopped \
  -p 8080:8080 \
  -e ADMIN_USER=admin -e ADMIN_PASSWORD='换成强密码' \
  -v $(pwd)/data:/data \
  ghcr.io/pandyzhou/perch:latest
```

也可以用仓库里的 `docker-compose.yml`：把 `ADMIN_PASSWORD` 那一行的注释去掉、换成强密码，再 `docker compose up -d`。不设置密码时，面板会生成一个随机密码，写在容器日志里，也保存在 `data/admin_password.txt`。

打开 `http://服务器IP:8080`，然后：

1. 在「账号」页登录 Colab（OAuth 或上传 ADC 文件），点「测试凭证」确认可用。
2. 在「抢机」页添加候选机型（自动保存），每一行选给哪个账号。然后点「开始抢机」：分到机型的账号同时开始抢。抢机的过程在同一页最下面的「实时日志」里。

> 首次使用的账号要先在浏览器打开一次 https://colab.research.google.com/ 接受服务条款，否则分配会失败。

> 项目原名 Colab Grabber，旧镜像 `ghcr.io/pandyzhou/colab-grabber` 已经不再更新。从旧版本升级时，把镜像地址换成 `ghcr.io/pandyzhou/perch` 即可，数据目录不用动。

---

## 截图

> 界面采用孟菲斯（Memphis）风格，有浅色和深色两套主题：右上角的「深色」按钮切换（登录页也有），选择记在这个浏览器里，默认浅色。截图用的是模拟数据、浅色主题，由 `e2e/readme_shots.sh` 生成，里面的图片是用面板的「MOSS 生图」生成的。截图拍于项目改名之前，顶栏里还是旧名字。

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/create.png" alt="创作：MOSS 生图"><br><sub>创作：MOSS 生图</sub></td>
    <td align="center"><img src="docs/screenshots/lightbox.png" alt="放大看图"><br><sub>放大看图</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/library.png" alt="素材库"><br><sub>素材库</sub></td>
    <td align="center"><img src="docs/screenshots/chat.png" alt="对话"><br><sub>对话</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/grab.png" alt="抢机"><br><sub>抢机</sub></td>
    <td align="center"><img src="docs/screenshots/plugins.png" alt="插件"><br><sub>插件</sub></td>
  </tr>
</table>

---

## 能力一览

**抢机和机器**

- **抢机**：按优先级配置候选机型（T4 / L4 / G4 / H100 / A100、TPU、CPU），定时重试；可以把机型分给不同的 Google 账号，几个账号同时抢。
- **保活和多台机器**：抢到后可以自动保活，会话丢失时可以自动重抢；一个账号可以持有多台机器，每台单独保活、单独释放。
- **机器监控和终端**：自动装探针，显示 GPU、显存、CPU、内存、磁盘的当前值和历史趋势；可以在持有的任意一台机器上执行 Python 或 Shell 代码。

**插件和页面**

- **创作**：在机器上部署插件。内置的「MOSS 生图」用 ComfyUI 运行 MOSS-Image，有文生图、一句话改图、按参考图重画、图生图重绘四种方式。
- **共享 ComfyUI**：一台机器只运行一个 ComfyUI，由机器上的代理程序安装、启动和看护，用到 ComfyUI 的插件都共用它。抢到 GPU 机器后会在后台先装好，部署插件时直接复用。
- **对话**：内置的「对话模型」插件用 llama.cpp 运行 GGUF 格式的语言模型，面板里有对话页。
- **插件可以自己写**：一个插件是一个文件夹，决定机器上装什么、服务怎么启动、它在「创作」里的页面长什么样；面板自带插件编写说明（`/guide.html`）。

**素材库**

- **素材库**：生成的文件存在面板上，机器释放后还在；图片可以放大查看。

**接口、MCP 和账号**

- **OpenAI / Anthropic 兼容接口**：同时提供 OpenAI 和 Anthropic 格式的对话接口，可以接 Cherry Studio、Claude Code、Codex 等客户端。
- **MCP**：让 Claude Code、Cursor 等 AI 客户端查询状态、开始和停止抢机、在机器上执行代码。
- **多账号**：几个 Google 账号可以一起用，各自抢机，消耗各自的计算单元。

每一项的详细说明见[文档](#文档)。

### 自己部署时要知道的

- **数据目录里有凭证。** `/data` 里有能直接访问你 Google 账号 Colab 的凭证，不要外泄；面板也不要裸露在公网上，至少设置强密码，最好放在 HTTPS 反向代理后面，或者只在内网或 VPN 里访问。见[数据目录](#数据目录)。
- **持有机器会消耗计算单元。** 开启自动保活就会一直占着，用完记得在面板里「释放机器」；持有多台时每台都在消耗。
- **Colab 会收回机器。** 机器持有满 24 小时会被 Colab 收回（见 [docs/machines.md](docs/machines.md)），面板会在那前后确认会话还在，会话一消失就从列表里移除；会话丢失时可以选择自动重抢。
- **官方 CLI 还在快速迭代。** 镜像里的 Colab CLI 固定在 `Dockerfile` 里写的版本；命令或输出格式变了可能需要调整本项目。
- 更多见[注意事项](#注意事项)。

---

## 让 AI 帮你用

面板自带两个入口，AI 助手和别的程序都可以接：

- **MCP 服务**：地址是 `https://<你的域名>/mcp`（Streamable HTTP）。在面板的「MCP」页生成访问令牌，令牌放在 `Authorization: Bearer <令牌>` 请求头里；四类权限（查询、控制任务、执行代码、修改配置）可以单独开关。详见 [MCP](docs/mcp.md)。
- **对话接口 `/v1`**：把「对话模型」同时作为 OpenAI Chat Completions（`/v1/chat/completions`）、OpenAI Responses（`/v1/responses`）和 Anthropic Messages（`/v1/messages`）接口提供，模型列表在 `/v1/models`；只提供对话。令牌在面板的「API」页创建，只对 `/v1` 有用，不能用在 MCP 上。详见[对话接口（API）](docs/api.md)。

如果你用 Claude Code、Codex、Cursor 这类 AI 编程助手，可以把下面这段提示词发给它，让它帮你接上：

```text
请阅读这个仓库的 docs/mcp.md 和 docs/api.md，帮我把我部署的 Perch 面板接到你这里：
1. 用 MCP 连接 https://<你的域名>/mcp，令牌放在 Authorization: Bearer <令牌> 请求头里（令牌我在面板的「MCP」页生成）。
2. 连上后先查看账号、任务状态和计算单元，告诉我现在有没有持有机器。
3. 不要擅自开始抢机或释放机器，要做这些之前先问我。
请用中文与我沟通。
```

要改代码的 AI 助手，先读 [AGENTS.md](AGENTS.md)：怎么构建、CI 检查什么、项目约定都在里面。代码结构见 [docs/architecture.md](docs/architecture.md)。这两份都是英文。

---

## 配置

环境变量：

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

---

## 数据目录

挂载到 `/data`（由 `DATA_DIR` 决定）：

| 路径 | 内容 |
|---|---|
| `config.json` | 任务配置、账号列表和其他设置（从按账号分开的配置合并时，原文件留作 `config.json.before-shared`） |
| `plugins/<插件 id>/` | 已安装的插件文件（在面板里编辑的就是它们） |
| `plugin-data/<插件 id>/` | 插件在所有机器间共用的文件（比如 MOSS 生图的工作流和 ComfyUI 设置、自定义节点列表） |
| `library/` | 素材库：`generated/<插件 id>/` 是插件生成的文件，`uploads/` 是上传的图片，`.thumbs/` 是缩略图 |
| `adc.json` | 上传的 ADC 凭证 |
| `.local/share/python_keyring/` | OAuth token（keyrings.alt 明文文件后端） |
| `.config/colab-cli/` | CLI 的会话状态和设置 |

> **这个目录里有能直接访问你 Google 账号 Colab 的凭证**，不要外泄。面板也不要裸露在公网上，至少设置强密码，最好放在 HTTPS 反向代理后面，或者只在内网或 VPN 里访问。

---

## 插件

「创作」里的一切都由插件提供：一个插件是一个文件夹，决定机器上装什么、服务怎么启动、它在「创作」里的页面长什么样。

- 内置「MOSS 生图」：用 ComfyUI 运行 MOSS-Image，四种出图方式见[创作](docs/create.md)。
- 内置「对话模型」：用 llama.cpp 运行 GGUF 格式的语言模型。
- 内置「语音合成」：现在是占位，还没有接语音模型，不能部署；页面已经做好，接模型的做法见[插件](docs/plugins.md)。
- 安装、编辑和部署插件见[插件](docs/plugins.md)。
- 自己写插件：面板自带插件编写说明，部署后打开 `/guide.html` 阅读，讲 `plugin.yaml`、`page:` 和 `build.js` 怎么写。它的源文件是 [static/guide.html](static/guide.html)，在 GitHub 上只能看到 HTML 源码。

---

## 注意事项

- 本项目与 Google 无关，不是 Colab 的官方产品，只是调用 Google 发布的 Colab CLI。
- 使用 Colab 要遵守 [Colab 服务条款](https://research.google.com/colaboratory/tos_v6.html)。自动抢机和长时间占用机器可能违反条款或导致账号受限，请合理设置重试间隔，风险由使用者自己承担。
- 持有机器期间会持续消耗 Colab 计算单元，开启自动保活就会一直占着，用完记得在面板里「释放机器」。持有多台时每台都在消耗，「再抢一台」之前请确认余额够用。
- 官方 CLI 还在快速迭代，命令或输出格式变了可能需要调整本项目（失败判断只依赖退出码，凭证失效的识别是基于输出关键字的启发式判断）。

---

## 参与开发

欢迎提 Issue 和 Pull Request。改代码之前请先读 [AGENTS.md](AGENTS.md)：怎么构建、CI 跑哪些检查、提交说明的写法和项目约定都在里面。代码结构见 [docs/architecture.md](docs/architecture.md)，页面的浏览器检查见 [e2e/README.md](e2e/README.md)。

在本机运行：

```bash
(cd web && npm ci && npm run build)   # 页面是 web/ 里的 React 应用，先构建出 web/dist，二进制会把它编译进去
REQUIRE_WEB_DIST=1 cargo run          # 需要本机已安装 colab CLI（仅支持 Linux / macOS），默认数据目录为 /data，可用 DATA_DIR 改
```

不设 `REQUIRE_WEB_DIST` 时，没有 `web/dist` 也能编译，但这样的二进制没有页面（打开 `/` 返回 503）；设了就会在缺少 `web/dist/index.html` 时直接报错。每次推送，CI 都会跑代码检查、单元测试、构建、程序的启动检查和页面的浏览器检查，以 CI 的结果为准。

---

## 字体和第三方组件

- 中文：[MiSans](https://hyperos.mi.com/font/zh/)（小米），Bold 和 Heavy 两个字重。构建镜像时从 npm 包 `misans` 下载按 Unicode 区段拆好的 woff2 分片，打包进镜像，由 `/fonts/` 路由自托管，浏览器只会加载页面用到的分片。使用时遵守《MiSans 字体知识产权许可协议》。
- 英文：[u_DIN 1451 Mittelschrift](https://fontlibrary.org/en/font/u-din-1451-mittelschrift)，基于 Peter Wiegel 的 Alte DIN 1451 Mittelschrift，SIL Open Font License 1.1。字体文件和许可证在 `fonts/` 目录，原样打包进镜像。它只有一个字重，界面中英文按原本粗细显示，不做人工加粗。
- 图片放大后的缩放、拖动和滑动切换用的是 [PhotoSwipe](https://photoswipe.com) 5.4.4（Dmytro Semenov，MIT 许可证）。只带了它的核心文件 `photoswipe.umd.min.js`，是 npm 包 `photoswipe@5.4.4` 里 `dist/umd/` 下的原样文件，没有改动（sha256 `ba86fd2dadb31acd8e488540fedb5037c598bf86c63a2a804d5025271af6a323`），放在 `static/vendor/`，由面板自托管。它的工具栏、样式表和插件没有带进来：对话框、参数侧栏和按钮都是面板自己的，PhotoSwipe 只负责图片那一块。许可证全文在 `static/vendor/photoswipe.LICENSE.txt`，面板上的地址是 `/vendor/photoswipe.LICENSE.txt`。

---

## 文档

- [抢机、保活和机器](docs/machines.md)：候选机型和重试、抢到之后的确认和保活、会话丢失、一个账号多台机器、多账号、计算单元、机器监控、终端。
- [创作](docs/create.md)：「创作」页、MOSS 生图的四种方式、素材库和放大看图、对话页、语音合成页。
- [插件](docs/plugins.md)：安装、编辑和部署插件，MOSS 生图插件，对话模型插件的部署，语音合成插件。
- [对话接口（API）](docs/api.md)：三种格式的地址、令牌、客户端设置（Cherry Studio、Claude Code、Codex）、限制。
- [MCP](docs/mcp.md)：让 AI 客户端操作面板。
- 插件编写说明：面板自带，部署后打开 `/guide.html`，讲 `plugin.yaml`、`page:` 和 `build.js` 怎么写（源文件 [static/guide.html](static/guide.html)）。
- [AGENTS.md](AGENTS.md)：构建、检查和项目约定（英文），给要改代码的人和 AI 编程助手。
- [docs/architecture.md](docs/architecture.md)：代码结构（英文），给要改代码的人。
- [e2e/README.md](e2e/README.md)：页面的浏览器检查。

---

## 开源协议

Perch 以 [GPL-3.0](LICENSE) 协议开源。随项目一起分发的第三方组件保留各自的许可证：u_DIN 1451 Mittelschrift 字体是 SIL OFL 1.1（`fonts/`），PhotoSwipe 是 MIT（`static/vendor/`）；镜像里的 MiSans 字体在构建时下载，遵守小米的《MiSans 字体知识产权许可协议》。

---

## 致谢

感谢 [LINUX DO](https://linux.do) 社区的支持。
