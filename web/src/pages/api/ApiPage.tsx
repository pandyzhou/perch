import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import type { OpenaiDay, OpenaiModel, OpenaiNewToken, OpenaiToken, OpenaiUsageView, OpenaiView } from '../../api/types';
import { errorText } from '../../lib/errors';
import { getRoute, useRoute } from '../../router';
import { confirmDialog, promptDialog } from '../../store/dialogs';
import { onStreamEvent } from '../../store/events';
import { toast } from '../../store/panel';
import {
  Button, Card, CardHead, CardTitle, CopyButton, Input, Modal, ModalMessage, Note, Row, Sub,
} from '../../ui';
import { Howto } from './Howto';
import { TokenTable } from './TokenTable';
import { UsagePanel } from './UsagePanel';
import { apiBase, modelInstances, modelMeta } from './format';
import { EventThrottle } from './refresh';

const COPY = 'flex-none whitespace-nowrap min-w-[64px]';
// a read-only field that takes the rest of its line (on a narrow screen a line of its own); a click selects it all
const URL_FIELD = 'font-mono flex-auto min-w-0 m-0 max-[640px]:basis-full';
const selectAll = (e: { currentTarget: HTMLInputElement }): void => { e.currentTarget.select(); };
const tabShows = (): boolean => getRoute().tab === 'api';

function Models({ models }: { models: OpenaiModel[] }) {
  if (!models.length) {
    return <Note bare className="api-empty m-0">现在没有机器在运行对话模型：去「创作 › 插件」部署「对话模型」或「Qwen4 对话」</Note>;
  }
  return (
    <>
      {models.map((m) => (
        <div key={m.id} data-part="api-model" className="api-model py-2 border-t-2 border-dashed border-ink first:border-t-0 first:pt-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span data-part="api-model-id" className="api-model-id font-mono text-[16px] font-black [word-break:break-all]">{m.id}</span>
            <Note bare small className="api-model-meta">{modelMeta(m)}</Note>
          </div>
          <Note bare small className="api-model-inst mt-0.5 [word-break:break-word]">{modelInstances(m)}</Note>
        </div>
      ))}
    </>
  );
}

/**
 * The API tab: the address of the panel's OpenAI-compatible chat API, the models that run now, the tokens
 * (made, renamed, revoked and deleted here) with their usage, and a few examples. It asks the panel when the
 * tab is opened and, while it shows, at most once a second after an `openai` event (tokens or usage changed).
 */
export function ApiPage() {
  const active = useRoute().tab === 'api';
  const [data, setData] = useState<OpenaiView | null>(null);
  // the token whose per-day usage is open (its row is marked at once), and what the panel answered for it
  const [usageId, setUsageId] = useState<string | null>(null);
  const [usage, setUsage] = useState<{ id: string; days: OpenaiDay[] } | null>(null);
  // the new token's secret: only here, while its dialog is open
  const [secret, setSecret] = useState<{ token: string; name: string } | null>(null);
  const seq = useRef(0);
  const usageSeq = useRef(0);
  const usageIdRef = useRef<string | null>(null);
  const scrollNext = useRef(false);
  const usageBox = useRef<HTMLDivElement>(null);
  const loadRef = useRef<() => void>(() => undefined);
  const [throttle] = useState(() => new EventThrottle(() => { loadRef.current(); }, tabShows));

  const selectUsage = useCallback((id: string | null) => {
    usageIdRef.current = id;
    setUsageId(id);
  }, []);

  const closeUsage = useCallback(() => {
    selectUsage(null);
    setUsage(null);
  }, [selectUsage]);

  /** Ask for the open token's days and show them; a newer ask (or a closed view) makes an older answer void. */
  const drawUsage = useCallback(async (scroll: boolean): Promise<void> => {
    const id = usageIdRef.current;
    if (!id) return;
    usageSeq.current += 1;
    const ask = usageSeq.current;
    let r: OpenaiUsageView;
    try {
      r = await api<OpenaiUsageView>('GET', `/api/openai/tokens/${encodeURIComponent(id)}/usage?days=30`);
    } catch (e) {
      if (ask === usageSeq.current) toast(errorText(e), 'error');
      return;
    }
    if (ask !== usageSeq.current || usageIdRef.current !== id) return;
    scrollNext.current = scroll;
    setUsage({ id, days: r.days ?? [] });
  }, []);

  const load = useCallback(async (): Promise<void> => {
    seq.current += 1;
    const ask = seq.current;
    throttle.started();
    let d: OpenaiView;
    try {
      d = await api<OpenaiView>('GET', '/api/openai');
    } catch (e) {
      if (ask === seq.current && tabShows()) toast(errorText(e), 'error');
      return;
    }
    if (ask !== seq.current) return;
    setData(d);
    const open = usageIdRef.current;
    if (open) {
      if ((d.tokens ?? []).some((t) => t.id === open)) await drawUsage(false);
      else closeUsage();
    }
  }, [throttle, drawUsage, closeUsage]);
  useEffect(() => { loadRef.current = () => { void load(); }; }, [load]);

  // the tab is opened: ask again
  useEffect(() => { if (active) void load(); }, [active, load]);
  // an `openai` event
  useEffect(() => {
    const off = onStreamEvent('openai', () => { throttle.onEvent(); });
    return () => { off(); throttle.dispose(); };
  }, [throttle]);
  // a view that was opened by a click comes into sight (one that is only redrawn does not move the page)
  useEffect(() => {
    if (usage && scrollNext.current) {
      scrollNext.current = false;
      usageBox.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [usage]);

  const showUsage = (t: OpenaiToken): void => {
    selectUsage(t.id);
    void drawUsage(true);
  };

  const newToken = async (): Promise<void> => {
    const name = await promptDialog('新建令牌', { placeholder: '令牌名称，例如 Cherry Studio', maxLength: 40, okText: '创建' });
    if (!name) return;
    let r: OpenaiNewToken;
    try {
      r = await api<OpenaiNewToken>('POST', '/api/openai/tokens', { name });
    } catch (e) {
      toast(errorText(e), 'error');
      return;
    }
    setSecret({ token: r.token, name: r.item.name });
    void load();
  };

  const renameToken = async (t: OpenaiToken): Promise<void> => {
    const name = await promptDialog('改名', { value: t.name, maxLength: 40 });
    if (!name || name === t.name) return;
    try {
      await api('PATCH', `/api/openai/tokens/${encodeURIComponent(t.id)}`, { name });
    } catch (e) {
      toast(errorText(e), 'error');
      return;
    }
    toast('已改名', 'success');
    void load();
  };

  const revokeToken = async (t: OpenaiToken): Promise<void> => {
    if (!(await confirmDialog('吊销后用这个令牌的程序马上不能再用。确定？', { okText: '吊销' }))) return;
    try {
      await api('POST', `/api/openai/tokens/${encodeURIComponent(t.id)}/revoke`);
    } catch (e) {
      toast(errorText(e), 'error');
      return;
    }
    toast(`已吊销「${t.name}」`, 'success');
    void load();
  };

  const deleteToken = async (t: OpenaiToken): Promise<void> => {
    if (!(await confirmDialog(`删除令牌「${t.name}」的记录？它的用量也会一起删掉。`, { okText: '删除' }))) return;
    try {
      await api('DELETE', `/api/openai/tokens/${encodeURIComponent(t.id)}`);
    } catch (e) {
      toast(errorText(e), 'error');
      return;
    }
    if (usageIdRef.current === t.id) closeUsage();
    toast('已删除', 'success');
    void load();
  };

  const url = data ? apiBase(location.origin, data.base_path) : null;
  const tokens = data?.tokens ?? [];
  const openName = usage ? (tokens.find((t) => t.id === usage.id)?.name ?? usage.id) : '';
  return (
    <>
      <Card>
        <CardTitle>对话接口</CardTitle>
        <Note>其他程序（Cherry Studio、ChatBox、沉浸式翻译、Claude Code、Codex、脚本……）可以用这个地址和令牌调用下方列出的模型。OpenAI Chat Completions、OpenAI Responses、Anthropic Messages 三种格式都能用，只提供对话。</Note>
        <Sub>接口地址</Sub>
        <div id="api-base" className="api-base flex items-center gap-2.5 max-[640px]:flex-wrap">
          {url && (
            <>
              <Input readOnly aria-label="接口地址" data-part="api-url" className={`api-url ${URL_FIELD}`} value={url} onFocus={selectAll} />
              <CopyButton text={url} data-part="api-copy" className={COPY} />
            </>
          )}
        </div>
        <Sub>现在可用的模型</Sub>
        <div id="api-models" className="api-models">{data && <Models models={data.models ?? []} />}</div>
      </Card>

      <Card>
        <CardHead title="令牌">
          <Button id="api-new" variant="primary" small onClick={() => { void newToken(); }}>新建令牌</Button>
        </CardHead>
        <div id="api-tokens" className="api-tokens">
          {data && (
            <TokenTable
              tokens={tokens}
              usageId={usageId}
              onUsage={showUsage}
              onRename={(t) => { void renameToken(t); }}
              onRevoke={(t) => { void revokeToken(t); }}
              onDelete={(t) => { void deleteToken(t); }}
            />
          )}
        </div>
        <div id="api-usage" ref={usageBox} className="api-usage mt-[18px]" hidden={!(usage && usageId)}>
          {usage && <UsagePanel name={openName} days={usage.days} onClose={closeUsage} />}
        </div>
      </Card>

      <Card>
        <Howto url={url} />
      </Card>

      {secret && (
        <Modal title={`令牌「${secret.name}」`} className="api-secret-modal" onClose={() => setSecret(null)}>
          <form onSubmit={(e) => { e.preventDefault(); setSecret(null); }}>
            <ModalMessage data-part="api-warn" className="api-warn px-3 py-2 bg-honey text-on-accent border-3 border-ink">这个令牌只显示这一次：关掉以后就看不到了，丢了可以再建一个</ModalMessage>
            <div data-part="api-secret-row" className="api-secret-row flex items-center gap-2.5 max-[640px]:flex-wrap">
              <Input readOnly aria-label="令牌" data-part="api-secret" className={`api-secret ${URL_FIELD}`} value={secret.token} onFocus={selectAll} />
              <CopyButton text={secret.token} data-part="api-copy" className={COPY} />
            </div>
            <Row end>
              <Button type="submit" variant="primary">我已保存</Button>
            </Row>
          </form>
        </Modal>
      )}
    </>
  );
}
