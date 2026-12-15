// The words of the MCP tab that depend on the data: the three client settings and the note on the token.
// The same text as renderMcp() of static/app.js.

/** What stands where the token goes while there is no new one to show (the token is only shown once). */
export const TOKEN_PLACEHOLDER = '<令牌>';

export interface McpSnippets {
  /** The command for Claude Code. */
  claude: string;
  /** The JSON for Cursor and the like. */
  json: string;
  /** The address for a client that takes only a URL: the token is the last part of it. */
  url: string;
}

/** The settings of the three kinds of client, for the panel at `origin` and a token (the placeholder without one). */
export function mcpSnippets(origin: string, token: string | null): McpSnippets {
  const t = token || TOKEN_PLACEHOLDER;
  const url = `${origin}/mcp`;
  return {
    claude: `claude mcp add --transport http colab-grabber ${url} --header "Authorization: Bearer ${t}"`,
    json: JSON.stringify({ mcpServers: { 'colab-grabber': { url, headers: { Authorization: `Bearer ${t}` } } } }, null, 2),
    url: `${url}/${t}`,
  };
}

/** The line under 「访问令牌」: a new token is shown once, else whether there is one. */
export function mcpTokenNote(fresh: string | null, hasToken: boolean): string {
  if (fresh) return '新令牌只显示这一次，请现在复制保存：';
  return hasToken ? '已设置令牌。令牌只在生成时显示，忘记了可以重新生成（旧令牌会失效）。' : '还没有令牌，生成后即可启用。';
}
