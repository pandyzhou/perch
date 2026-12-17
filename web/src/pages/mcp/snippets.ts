export interface McpSnippets {
  /** The command for Claude Code. */
  claude: string;
  /** The JSON for Cursor and the like. */
  json: string;
  /** The address for a client that takes only a URL: the token is the last part of it. */
  url: string;
}

/** All three snippets use the same credential returned by the panel. */
export function mcpSnippets(origin: string, token: string): McpSnippets {
  const url = `${origin}/mcp`;
  return {
    claude: `claude mcp add --transport http colab-grabber ${url} --header "Authorization: Bearer ${token}"`,
    json: JSON.stringify({ mcpServers: { 'colab-grabber': { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2),
    url: `${url}/${token}`,
  };
}
