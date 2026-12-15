import { expect, test } from 'vitest';
import type { McpSettings } from '../../api/types';
import { MCP_SWITCHES, mcpFlags, shownFlags } from './flags';

const saved: McpSettings = { enabled: false, has_token: true, allow_query: true, allow_control: true, allow_exec: false, allow_config: true };

test('the five switches are the five keys, in the order of the page', () => {
  expect(MCP_SWITCHES.map((s) => s.key)).toEqual(['enabled', 'allow_query', 'allow_control', 'allow_exec', 'allow_config']);
  expect(MCP_SWITCHES.map((s) => s.id)).toEqual(['mcp-enabled', 'mcp-allow-query', 'mcp-allow-control', 'mcp-allow-exec', 'mcp-allow-config']);
});

test('mcpFlags leaves has_token out: the body of the PUT is the five switches', () => {
  expect(mcpFlags(saved)).toEqual({ enabled: false, allow_query: true, allow_control: true, allow_exec: false, allow_config: true });
});

test('shownFlags puts the unsaved changes over the saved settings', () => {
  expect(shownFlags(saved, { allow_exec: true })).toEqual({ enabled: false, allow_query: true, allow_control: true, allow_exec: true, allow_config: true });
  expect(shownFlags(saved, {})).toEqual(mcpFlags(saved));
  expect(shownFlags(null, { enabled: true })).toBeNull();
});
