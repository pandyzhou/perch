// 对话模型：把「参数」里的值变成发给 llama-server 的请求字段（/v1/chat/completions）。
// 在面板的隔离环境里运行：不能联网，拿不到页面和登录状态。
function build(form, ctx) {
  const v = form.values;
  if (!v.custom) return { options: {} };           // 不自己设定：用模型和 llama-server 的默认值
  const o = {
    temperature: v.temperature, top_p: v.top_p, top_k: v.top_k, min_p: v.min_p,
    repeat_penalty: v.repeat_penalty, presence_penalty: v.presence_penalty,
  };
  if (v.max_tokens > 0) o.max_tokens = v.max_tokens;
  return { options: o };
}
