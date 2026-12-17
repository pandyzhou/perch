import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import type { McpSettings } from '../../api/types';
import { errorText } from '../../lib/errors';
import { useRoute } from '../../router';
import { Card, CardTitle, Note, Snip, Sub } from '../../ui';
import { mcpSnippets } from './snippets';

// Keep the token in this tab only, and drop it when the admin leaves.
function ClientSettings() {
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void api<McpSettings>('GET', '/api/mcp').then((data) => {
      if (!data?.token) throw new Error('未能读取 MCP 访问令牌');
      if (active) setToken(data.token);
    }).catch((e: unknown) => {
      if (active) setError(errorText(e));
    });
    return () => { active = false; };
  }, []);

  if (!token) return <Note>{error || '加载中…'}</Note>;
  const snip = mcpSnippets(location.origin, token);
  return (
    <>
      <Sub>Claude Code</Sub>
      <Snip id="mcp-snip-cc" copyTarget="#mcp-snip-cc" text={snip.claude} />
      <Sub>Cursor 等（JSON）</Sub>
      <Snip id="mcp-snip-json" copyTarget="#mcp-snip-json" text={snip.json} />
      <Sub>只能填 URL 的客户端</Sub>
      <Snip id="mcp-snip-url" copyTarget="#mcp-snip-url" text={snip.url} />
    </>
  );
}

export function McpPage() {
  const active = useRoute().tab === 'mcp';
  return (
    <Card>
      <CardTitle>客户端配置</CardTitle>
      {active && <ClientSettings />}
    </Card>
  );
}
