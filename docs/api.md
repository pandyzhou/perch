# 对话接口（API）

[← 返回 README](../README.md)

「Qwen4 对话」和「对话模型」部署就绪后，其他程序可以通过以下接口使用它们。

| 格式 | 地址 | 谁在用 |
| --- | --- | --- |
| OpenAI Chat Completions | `https://<面板域名>/v1/chat/completions` | Cherry Studio、ChatBox、沉浸式翻译等大多数客户端，openai 库 |
| OpenAI Responses | `https://<面板域名>/v1/responses` | Codex |
| Anthropic Messages | `https://<面板域名>/v1/messages` | Claude Code，anthropic 库 |

模型列表在 `/v1/models`。**只提供对话**，没有图片生成、语音和向量。机器上的 Basalt 或 llama-server 处理推理，面板负责认证、转发和记录用量。请每次发送完整对话，避免依赖 `previous_response_id`。Basalt v0.7.2 不提供 `/v1/responses/input_tokens`，需要该计数接口的客户端请注意。

接口地址是 `https://<面板域名>/v1`（Anthropic 格式的客户端填 `https://<面板域名>`，它们自己会加 `/v1/messages`）。

## 令牌

到「API」页：

- **新建令牌**：起一个名字（例如 Cherry Studio），创建后令牌（`cgk-` 开头）**只显示这一次**，马上复制；丢了就再建一个。每个程序各建一个，方便分开看用量和单独吊销。服务器只保存它的哈希。
- **吊销**：吊销后用这个令牌的程序马上不能再用；吊销过的令牌可以再「删除记录」。
- **用量**：每个令牌显示今天和 30 天的请求数、输入和输出的 token 数，点一行看每天的用量。

令牌放在 `Authorization: Bearer <令牌>` 或 `x-api-key: <令牌>` 里都行。它只对 `/v1` 有用，不能用来登录面板，也不能用在 MCP 上。

## 客户端设置

Cherry Studio、ChatBox、沉浸式翻译、NextChat 等客户端，选「OpenAI 兼容」（或自定义 OpenAI）：

| 项目 | 填什么 |
| --- | --- |
| API 地址 | `https://<面板域名>/v1` |
| API 密钥 | 令牌（`cgk-…`） |
| 模型 | 「API」页「现在可用的模型」里列的名字（客户端固定了别的名字，且只有一个模型在跑时，也会用这一个） |

没有机器在运行对话模型时，接口返回 503；先到「创作 › 插件」部署。

curl 的例子：

```bash
curl https://<面板域名>/v1/chat/completions \
  -H "Authorization: Bearer cgk-你的令牌" \
  -H "Content-Type: application/json" \
  -d '{"model": "qwen3-8b", "stream": true, "messages": [{"role": "user", "content": "你好"}]}'
```

回答较长时请用流式（`"stream": true`）：不开流式的请求要等整个回答写完，中间的反向代理可能先超时。

## Claude Code

设好这些环境变量再启动 `claude`（地址不带 `/v1`）：

```bash
export ANTHROPIC_BASE_URL="https://<面板域名>"
export ANTHROPIC_AUTH_TOKEN="cgk-你的令牌"
export ANTHROPIC_MODEL="qwen3-8b"
export ANTHROPIC_DEFAULT_OPUS_MODEL="qwen3-8b"
export ANTHROPIC_DEFAULT_SONNET_MODEL="qwen3-8b"
export ANTHROPIC_DEFAULT_HAIKU_MODEL="qwen3-8b"
claude
```

只有一个模型在运行时，模型名填什么都会用它；有几个时，几个变量要填「API」页列出的名字。

## Codex

写进 `~/.codex/config.toml`，再 `export COLAB_API_KEY="cgk-你的令牌"`，然后启动 `codex`：

```toml
model = "qwen3-8b"
model_provider = "colab"

[model_providers.colab]
name = "Perch"
base_url = "https://<面板域名>/v1"
env_key = "COLAB_API_KEY"
wire_api = "responses"
```

Claude Code 和 Codex 每次都带着很长的提示词和工具说明（常常上万 token），部署对话模型时上下文要设得够大。它们很依赖模型调用工具：Colab 上跑得动的模型接得上，但写代码这类复杂任务的效果会明显不如它们原本对接的大模型。

## 限制

- 每个令牌同时最多 4 个请求，每分钟最多 120 个；超过返回 429（带 `Retry-After`）。所有令牌合起来同时最多 16 个。
- 请求体最多 32 MB，消息（Responses 格式是 `input`）最多 2000 条。
- 数 token 的接口（`/v1/messages/count_tokens`、`/v1/responses/input_tokens`）不算进用量，但算进上面的次数限制。
- 有几台机器在运行同一个模型时，请求发给最不忙的那台。
