import { useState, type FormEvent } from 'react';
import { api } from '../../../api/client';
import { errorText } from '../../../lib/errors';
import { metaBody, metaCount, metaHeading, metaHelp, metaPlaceholder, metaProblem, type LibItem } from '../../../lib/library';
import { libReplace } from '../../../store/library';
import { toast } from '../../../store/panel';
import { Button, Input, Modal, ModalMessage, Row, Textarea } from '../../../ui';
import { closeMetaDialog, useMetaDialog, type MetaTarget } from './metaState';

function Dialog({ target }: { target: MetaTarget }) {
  const { item, field } = target;
  const isTitle = field === 'title';
  const [value, setValue] = useState((isTitle ? item.title : item.text) || '');
  // what the panel said against the change: it stays until the next key
  const [refused, setRefused] = useState('');
  const [busy, setBusy] = useState(false);
  const problem = metaProblem(field, value) || refused;
  const label = isTitle ? '名字' : '参考文本';

  const onSubmit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    const form = e.currentTarget;
    if (metaProblem(field, value)) {
      form.querySelector<HTMLElement>('input[type=text], textarea')?.focus();
      return;
    }
    setBusy(true);
    try {
      const saved = await api<LibItem | null>('PUT', '/api/library/meta', metaBody(item.path, field, value));
      closeMetaDialog();
      if (saved && saved.path) libReplace(saved);
      toast('已保存', 'success');
    } catch (x) {
      setRefused(errorText(x));
      setBusy(false);
    }
  };
  const change = (v: string): void => { setValue(v); setRefused(''); };

  return (
    <Modal title={metaHeading(field)} onClose={closeMetaDialog}>
      <form onSubmit={(e) => { void onSubmit(e); }}>
        <ModalMessage>{metaHelp(field, item.name)}</ModalMessage>
        {isTitle ? (
          <Input
            type="text"
            value={value}
            autoComplete="off"
            aria-label={label}
            placeholder={metaPlaceholder(field, item.name)}
            onChange={(e) => { change(e.target.value); }}
          />
        ) : (
          <Textarea
            rows={5}
            value={value}
            autoComplete="off"
            aria-label={label}
            placeholder={metaPlaceholder(field, item.name)}
            data-part="lib-meta-text"
            onChange={(e) => { change(e.target.value); }}
            className="lib-meta-text w-full min-h-[110px] box-border [font-family:inherit]! text-[14px]! font-semibold!"
          />
        )}
        <span data-part="lib-meta-count" className="lib-meta-count block text-right text-muted font-bold text-[12px]">{metaCount(field, value)}</span>
        <p
          role="alert"
          data-part="lib-meta-error"
          hidden={!problem}
          className="lib-meta-error error-text text-error-text break-words font-bold text-[12px] mt-1 mb-0"
        >
          {problem}
        </p>
        <Row end>
          <Button type="button" onClick={closeMetaDialog}>取消</Button>
          <Button type="submit" variant="primary" disabled={busy}>保存</Button>
        </Row>
      </form>
    </Modal>
  );
}

/** Draws the meta dialog while one is open. */
export function MetaDialogHost() {
  const target = useMetaDialog((s) => s.target);
  return target ? <Dialog key={`${target.item.path}|${target.field}`} target={target} /> : null;
}
