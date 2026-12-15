import type { McpFlags, McpSettings } from '../../api/types';

/** The five switches of the tab, in the order of the page: the key in the settings, the id of the box, its words. */
export const MCP_SWITCHES: ReadonlyArray<{ key: keyof McpFlags; id: string; label: string }> = [
  { key: 'enabled', id: 'mcp-enabled', label: '启用 MCP 服务' },
  { key: 'allow_query', id: 'mcp-allow-query', label: '查询' },
  { key: 'allow_control', id: 'mcp-allow-control', label: '控制任务' },
  { key: 'allow_exec', id: 'mcp-allow-exec', label: '执行代码' },
  { key: 'allow_config', id: 'mcp-allow-config', label: '修改配置' },
];

/** The five switches of the settings, and nothing else (PUT /api/mcp is sent all five at once). */
export function mcpFlags(m: McpFlags): McpFlags {
  return {
    enabled: m.enabled,
    allow_query: m.allow_query,
    allow_control: m.allow_control,
    allow_exec: m.allow_exec,
    allow_config: m.allow_config,
  };
}

/** What is on screen: the saved switches with the changes not saved yet on top (null before the settings are known). */
export function shownFlags(mcp: McpSettings | null, edits: Partial<McpFlags>): McpFlags | null {
  return mcp ? { ...mcpFlags(mcp), ...edits } : null;
}
