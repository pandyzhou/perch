// Let the pack choose sampling defaults unless the user enables the form.
function build(form) {
  const v = form.values;
  if (!v.custom) return { options: {} };
  const options = {
    temperature: v.temperature, top_p: v.top_p, top_k: v.top_k, min_p: v.min_p,
    repetition_penalty: v.repetition_penalty, presence_penalty: v.presence_penalty,
  };
  if (v.max_tokens > 0) options.max_tokens = v.max_tokens;
  return { options };
}
