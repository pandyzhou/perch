// The MCP tab: GET/PUT /api/mcp and POST /api/mcp/token (static/app.js loadMcp, renderMcp).

/** The five switches of the MCP service, as PUT /api/mcp takes them and GET /api/mcp answers. */
export interface McpFlags {
  /** The MCP service is on. */
  enabled: boolean;
  /** An AI may ask about accounts, status, usage, logs. */
  allow_query: boolean;
  /** ... start and stop grabbing, release machines. */
  allow_control: boolean;
  /** ... run code on a held machine. */
  allow_exec: boolean;
  /** ... change the grabbing settings. */
  allow_config: boolean;
}

/** GET /api/mcp: the switches, and whether a token has been made (the token itself is never sent again). */
export interface McpSettings extends McpFlags {
  has_token: boolean;
}

/** POST /api/mcp/token: the new token (shown once) and the settings, which now say there is a token. */
export interface McpTokenResult {
  token: string;
  settings: McpSettings;
}
