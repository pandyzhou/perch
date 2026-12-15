import { api } from '../../api/client';
import type { CredentialsLogout, CredentialsTest } from '../../api/types';
import { useBusy } from '../../lib/busy';
import { accApi, accountName } from '../../store/accounts';
import { confirmDialog } from '../../store/dialogs';
import { toast, usePanel } from '../../store/panel';
import { Button, Card, CardTitle, InlineLabel, Output, Radio, Row } from '../../ui';
import { outputText, testText } from './flow';
import { shownAccount, type CredentialsView } from './useCredentialsView';

/** 当前认证方式: OAuth or ADC for the shown account (切换), a test of the login, and 清除 OAuth 登录. */
export function ModeCard({ view }: { view: CredentialsView }) {
  const save = useBusy();
  const test = useBusy();
  const logout = useBusy();

  const saveMode = (): Promise<void | undefined> => save.run(async () => {
    const mode = view.mode;
    if (mode !== 'oauth2' && mode !== 'adc') throw new Error('请选择认证方式');
    const id = shownAccount();
    if (!id) return;
    await api('POST', accApi(id, '/credentials/mode'), { mode });
    toast('已切换', 'success');
    await view.loadCredentials();
  });

  const testLogin = (): Promise<void | undefined> => test.run(async () => {
    const id = shownAccount();
    if (!id) return;
    view.setCredOutput('正在执行 colab usage …');
    const r = await api<CredentialsTest>('POST', accApi(id, '/credentials/test'));
    if (id === shownAccount()) view.setCredOutput(outputText(testText(r)));
  });

  const clearLogin = (): Promise<void | undefined> => logout.run(async () => {
    const s = usePanel.getState();
    const id = s.current;
    if (!id) return;
    if (!(await confirmDialog(`确定清除「${accountName(s.accounts, id)}」保存的 OAuth 登录？`))) return;
    const r = await api<CredentialsLogout>('POST', accApi(id, '/credentials/logout'));
    if (id === shownAccount()) view.setCredOutput(outputText(r.output));
  });

  return (
    <Card>
      <CardTitle>当前认证方式</CardTitle>
      <Row>
        <InlineLabel>
          <Radio name="auth-mode" value="oauth2" checked={view.mode === 'oauth2'} onChange={() => { view.setMode('oauth2'); }} />
          OAuth（页面内登录）
        </InlineLabel>
        <InlineLabel>
          <Radio name="auth-mode" value="adc" checked={view.mode === 'adc'} onChange={() => { view.setMode('adc'); }} />
          ADC 凭证文件
        </InlineLabel>
        <Button id="btn-save-mode" small disabled={save.busy} onClick={() => { void saveMode(); }}>切换</Button>
      </Row>
      <Row>
        <Button id="btn-cred-test" disabled={test.busy} onClick={() => { void testLogin(); }}>测试凭证（colab usage）</Button>
        <Button id="btn-cli-logout" ghost disabled={logout.busy} onClick={() => { void clearLogin(); }}>清除 OAuth 登录（colab logout）</Button>
      </Row>
      <Output id="cred-output" hidden={view.credOutput === null}>{view.credOutput}</Output>
    </Card>
  );
}
