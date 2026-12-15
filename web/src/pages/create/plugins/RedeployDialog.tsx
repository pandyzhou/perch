import { useState, type FormEvent } from 'react';
import { closePluginDialog, type RedeployDialogSpec } from '../../../store/pluginDialogs';
import { variantLabel } from '../../../lib/plugins';
import { Button, Dropdown, Modal, ModalMessage, Row } from '../../../ui';

/** 重新部署: asks which variant to deploy the plugin with this time (the one it runs with is there at first). */
export function RedeployDialog({ d }: { d: RedeployDialogSpec }) {
  const p = d.plugin;
  const [variant, setVariant] = useState(d.variant);
  const finish = (answer: { variant: string | undefined } | null): void => { closePluginDialog(d.id); d.resolve(answer); };
  const onSubmit = (e: FormEvent): void => { e.preventDefault(); finish({ variant: p.variants.length ? variant : undefined }); };
  return (
    <Modal title={`重新部署「${p.name}」`} onClose={() => { finish(null); }}>
      <form onSubmit={onSubmit}>
        <ModalMessage>{`在 ${d.session} 上重新部署：它会重新启动，正在进行的任务会中断。${d.changed ? '插件改过的文件这次会用上。' : ''}`}</ModalMessage>
        {p.variants.length > 0 && (
          <label data-part="field" className="block mb-4 text-[12px] tracking-[.06em] uppercase">
            规格
            <Dropdown
              className="mt-1.5 normal-case tracking-normal"
              options={p.variants.map((v) => ({ value: v.id, label: variantLabel(v) }))}
              value={variant}
              onChange={setVariant}
            />
          </label>
        )}
        <Row end>
          <Button type="button" onClick={() => { finish(null); }}>取消</Button>
          <Button type="submit" variant="primary">重新部署</Button>
        </Row>
      </form>
    </Modal>
  );
}
