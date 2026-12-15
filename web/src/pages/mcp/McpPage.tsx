import { useRef, useState } from 'react';
import { api } from '../../api/client';
import type { McpFlags, McpSettings, McpTokenResult } from '../../api/types';
import { useBusy } from '../../lib/busy';
import { errorText } from '../../lib/errors';
import { confirmDialog } from '../../store/dialogs';
import { toast, usePanel } from '../../store/panel';
import { Button, Card, CardHead, CardTitle, Checkbox, CopyButton, InlineLabel, Input, Note, Row, Snip, Sub } from '../../ui';
import { MCP_SWITCHES, mcpFlags, shownFlags } from './flags';
import { mcpSnippets, mcpTokenNote } from './snippets';

/** The five switches: each one that is changed is saved at once (all five are sent), the page then shows what the panel answered. */
function Switches({ mcp }: { mcp: McpSettings | null }) {
  // the changes not answered yet: shown at once, dropped when the answer (or the refusal) is in
  const [edits, setEdits] = useState<Partial<McpFlags>>({});
  const seq = useRef(0);
  const shown = shownFlags(mcp, edits);

  const change = async (key: keyof McpFlags, checked: boolean): Promise<void> => {
    if (!mcp) return;
    const next = { ...edits, [key]: checked };
    setEdits(next);
    seq.current += 1;
    const mine = seq.current;
    try {
      const saved = await api<McpSettings>('PUT', '/api/mcp', { ...mcpFlags(mcp), ...next });
      usePanel.setState({ mcp: saved });
      toast('已保存', 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    }
    // a later change has its own answer to wait for
    if (seq.current === mine) setEdits({});
  };

  const box = (key: keyof McpFlags, id: string, label: string) => (
    <InlineLabel key={id}>
      <Checkbox id={id} checked={shown?.[key] ?? false} onChange={(e) => { void change(key, e.currentTarget.checked); }} />
      {label}
    </InlineLabel>
  );
  const [enabled, ...allow] = MCP_SWITCHES;
  return (
    <>
      <Row>{enabled && box(enabled.key, enabled.id, enabled.label)}</Row>
      <Row>
        <span data-part="mcp-perm-label" className="mcp-perm-label px-2 py-[3px] text-[12px] tracking-[.06em] bg-ink text-card">允许 AI</span>
        {allow.map((s) => box(s.key, s.id, s.label))}
      </Row>
    </>
  );
}

/** The MCP tab: the switches, the access token (made here, shown once) and the settings for three kinds of client. */
export function McpPage() {
  const mcp = usePanel((s) => s.mcp);
  const fresh = usePanel((s) => s.mcpToken);
  const { busy, run } = useBusy();

  const makeToken = (): Promise<void | undefined> => run(async () => {
    if (mcp?.has_token && !(await confirmDialog('生成新令牌后旧令牌立即失效，已配置的 AI 客户端需要换成新令牌。确定？'))) return;
    const r = await api<McpTokenResult>('POST', '/api/mcp/token');
    usePanel.setState({ mcp: r.settings, mcpToken: r.token });
    toast('已生成新令牌，MCP 已启用', 'success');
  });

  // as before, nothing is written into the snippets until the settings are known
  const snip = mcp ? mcpSnippets(location.origin, fresh) : null;
  return (
    <>
      <Card>
        <CardTitle>MCP 接入</CardTitle>
        <Switches mcp={mcp} />
      </Card>

      <Card>
        <CardHead title="访问令牌">
          <Button id="btn-mcp-token" variant="primary" small disabled={busy} onClick={() => { void makeToken(); }}>生成新令牌</Button>
        </CardHead>
        <Note id="mcp-token-state">{mcp ? mcpTokenNote(fresh, mcp.has_token) : '-'}</Note>
        <Row id="mcp-token-box" hidden={!fresh}>
          <Input id="mcp-token" className="font-mono" readOnly value={fresh ?? ''} />
          <CopyButton data-copy="#mcp-token" text={fresh ?? ''} />
        </Row>
      </Card>

      <Card>
        <CardTitle>客户端配置</CardTitle>
        <Sub>Claude Code</Sub>
        <Snip id="mcp-snip-cc" copyTarget="#mcp-snip-cc" text={snip?.claude ?? ''} />
        <Sub>Cursor 等（JSON）</Sub>
        <Snip id="mcp-snip-json" copyTarget="#mcp-snip-json" text={snip?.json ?? ''} />
        <Sub>只能填 URL 的客户端</Sub>
        <Snip id="mcp-snip-url" copyTarget="#mcp-snip-url" text={snip?.url ?? ''} />
      </Card>
    </>
  );
}
