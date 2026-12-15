import { useState } from 'react';
import { api } from '../../api/client';
import type { PanelSettings } from '../../api/types';
import { useBusy } from '../../lib/busy';
import { autoKeepResults } from '../../lib/expand';
import { toast, usePanel } from '../../store/panel';
import { Card, CardTitle, Checkbox, InlineLabel, Note, Row } from '../../ui';

/** 生成结果: whether new results go straight into the 素材库. The box is saved at once; a refusal puts it back. */
export function ResultsCard() {
  const settings = usePanel((s) => s.settings);
  // what was ticked while the request is on its way
  const [asked, setAsked] = useState<boolean | null>(null);
  const { busy, run } = useBusy();

  const change = (checked: boolean): void => {
    void run(async () => {
      setAsked(checked);
      try {
        const saved = await api<PanelSettings>('PUT', '/api/settings', { auto_keep: checked });
        usePanel.setState({ settings: saved });
        toast('已保存', 'success');
      } finally {
        setAsked(null);
      }
    });
  };

  return (
    <Card>
      <CardTitle>生成结果</CardTitle>
      <Row>
        <InlineLabel>
          <Checkbox id="set-auto-keep" checked={asked ?? autoKeepResults(settings)} disabled={busy} onChange={(e) => { change(e.currentTarget.checked); }} />
          生成的图片和声音直接放入素材库
        </InlineLabel>
      </Row>
      <Note small>打开时，新结果直接进「素材库」，不想要的在素材库里删。关掉以后，新结果先在生成页等你点「放入素材库」或「丢弃」。所有设备用同一个设置。</Note>
    </Card>
  );
}
