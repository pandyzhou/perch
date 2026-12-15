import { api } from '../../api/client';
import type { AdcUploaded } from '../../api/types';
import { useBusy } from '../../lib/busy';
import { accApi } from '../../store/accounts';
import { confirmDialog } from '../../store/dialogs';
import { toast } from '../../store/panel';
import { Button, Card, CardTitle, Field, FileInput, Note, Output, Row, Textarea } from '../../ui';
import { adcInfoText } from './flow';
import { shownAccount, type CredentialsView } from './useCredentialsView';

// the command as the old page printed it: the backslash and the line break are part of the text
const GCLOUD = 'gcloud auth application-default login \\\n  --scopes=openid,https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/colaboratory';

/** ADC 凭证文件: the credentials file of `gcloud`, taken from a file or pasted, uploaded for the shown account. */
export function AdcCard({ view }: { view: CredentialsView }) {
  const upload = useBusy();
  const remove = useBusy();

  const takeFile = async (file: File | undefined): Promise<void> => {
    if (file) view.setAdcText(await file.text());
  };

  const send = (): Promise<void | undefined> => upload.run(async () => {
    const id = shownAccount();
    if (!id) return;
    const content = view.adcText.trim();
    if (!content) throw new Error('请选择文件或粘贴 JSON');
    const r = await api<AdcUploaded>('POST', accApi(id, '/credentials/adc'), { content });
    toast(`已上传（${r.type}），认证方式已切换为 ADC`, 'success');
    view.setAdcText('');
    if (view.fileRef.current) view.fileRef.current.value = '';
    await view.loadCredentials();
  });

  const del = (): Promise<void | undefined> => remove.run(async () => {
    const id = shownAccount();
    if (!id) return;
    if (!(await confirmDialog('确定删除已上传的 ADC 凭证？'))) return;
    await api('DELETE', accApi(id, '/credentials/adc'));
    toast('已删除');
    await view.loadCredentials();
  });

  return (
    <Card>
      <CardTitle>ADC 凭证文件</CardTitle>
      <Note small>
        在本地执行下面的命令，把生成的{' '}
        <span className="mono font-mono">application_default_credentials.json</span> 上传上来：
      </Note>
      <Output code>{GCLOUD}</Output>
      <Note id="adc-info">{adcInfoText(view.adc)}</Note>
      <Field label="选择文件">
        <FileInput
          id="adc-file"
          ref={view.fileRef}
          accept=".json,application/json"
          onChange={(e) => { void takeFile(e.currentTarget.files?.[0]); }}
        />
      </Field>
      <Field label="或直接粘贴 JSON">
        <Textarea id="adc-text" rows={5} spellCheck={false} value={view.adcText} onChange={(e) => { view.setAdcText(e.currentTarget.value); }} />
      </Field>
      <Row>
        <Button id="btn-adc-upload" variant="primary" disabled={upload.busy} onClick={() => { void send(); }}>上传并启用</Button>
        <Button id="btn-adc-delete" variant="danger" small disabled={remove.busy} onClick={() => { void del(); }}>删除</Button>
      </Row>
    </Card>
  );
}
