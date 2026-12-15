import { useEffect, useRef } from 'react';
import { api } from '../../api/client';
import type { OauthFlowAnswer } from '../../api/types';
import { useBusy } from '../../lib/busy';
import { accApi } from '../../store/accounts';
import { toast } from '../../store/panel';
import { Button, Card, CardTitle, Field, Input, Output, Row, Steps } from '../../ui';
import { outputText, showFlow, startOutcome, submitOutcome } from './flow';
import { shownAccount, type CredentialsView } from './useCredentialsView';

const STEPS = ['点击下方按钮获取授权链接', '在新窗口用 Google 账号登录并同意授权', '复制 Google 显示的授权码，粘贴到下面提交'];

/** OAuth 登录: get the consent link, open it, paste the code back; `colab` runs the login meanwhile on the panel. */
export function OauthCard({ view }: { view: CredentialsView }) {
  const start = useBusy();
  const submit = useBusy();
  const cancel = useBusy();
  const codeField = useRef<HTMLInputElement>(null);
  const focusNext = useRef(false);

  // the code field takes the focus once the step that holds it is on screen
  useEffect(() => {
    if (focusNext.current && view.oauth.step) {
      focusNext.current = false;
      codeField.current?.focus();
    }
  }, [view.oauth.step]);

  const startLogin = (): Promise<void | undefined> => start.run(async () => {
    const id = shownAccount();
    if (!id) return;
    view.setOauth((p) => ({ ...p, output: outputText('正在启动 colab …') }));
    const { flow } = await api<OauthFlowAnswer>('POST', accApi(id, '/oauth/start'));
    if (id === shownAccount()) view.setOauth((p) => showFlow(p, flow));
    const o = startOutcome(flow);
    if (o.focusCode) {
      view.setCode('');
      focusNext.current = true;
    }
    toast(o.text, o.type);
  });

  const sendCode = (): Promise<void | undefined> => submit.run(async () => {
    const id = shownAccount();
    if (!id) return;
    const code = view.code.trim();
    if (!code) throw new Error('请粘贴授权码');
    view.setOauth((p) => ({ ...p, output: outputText('正在提交授权码 …') }));
    const { flow } = await api<OauthFlowAnswer>('POST', accApi(id, '/oauth/code'), { code });
    if (id === shownAccount()) view.setOauth((p) => ({ ...showFlow(p, flow), step: false }));
    const o = submitOutcome(flow);
    toast(o.text, o.type);
    if (o.reload) await view.loadCredentials();
  });

  const cancelLogin = (): Promise<void | undefined> => cancel.run(async () => {
    const id = shownAccount();
    if (!id) return;
    await api('POST', accApi(id, '/oauth/cancel'));
    if (id === shownAccount()) view.setOauth((p) => showFlow(p, null));
  });

  const { oauth } = view;
  return (
    <Card>
      <CardTitle>OAuth 登录</CardTitle>
      <Steps items={STEPS} />
      <Button id="btn-oauth-start" variant="primary" disabled={start.busy} onClick={() => { void startLogin(); }}>获取授权链接</Button>
      <div id="oauth-step" hidden={!oauth.step}>
        <p className="my-[1em]">
          <a id="oauth-url" href={oauth.url || undefined} target="_blank" rel="noopener noreferrer">打开授权页面 ↗</a>
        </p>
        <Field label="授权码">
          <Input
            id="oauth-code"
            ref={codeField}
            autoComplete="off"
            spellCheck={false}
            value={view.code}
            onChange={(e) => { view.setCode(e.currentTarget.value); }}
          />
        </Field>
        <Row>
          <Button id="btn-oauth-submit" variant="primary" disabled={submit.busy} onClick={() => { void sendCode(); }}>提交授权码</Button>
          <Button id="btn-oauth-cancel" ghost small disabled={cancel.busy} onClick={() => { void cancelLogin(); }}>取消</Button>
        </Row>
      </div>
      <Output id="oauth-output" hidden={oauth.output === null}>{oauth.output}</Output>
    </Card>
  );
}
