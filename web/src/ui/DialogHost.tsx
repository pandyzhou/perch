import { useEffect, useRef, type FormEvent } from 'react';
import {
  promptAnswer,
  settleDialog,
  useDialogs,
  type ConfirmDialogSpec,
  type ProblemsDialogSpec,
  type PromptDialogSpec,
} from '../store/dialogs';
import { Button } from './Button';
import { Input } from './Field';
import { Modal } from './Modal';
import { ProblemList } from './ProblemList';
import { Row } from './Row';
import { ModalMessage } from './Text';

/** 请确认: a message, 取消 and the OK button (grape when it is a destructive one). Enter is OK, Escape is 取消. */
function ConfirmDialog({ d }: { d: ConfirmDialogSpec }) {
  const onSubmit = (e: FormEvent): void => { e.preventDefault(); settleDialog(d.id, true); };
  return (
    <Modal title="请确认" onClose={() => settleDialog(d.id, false)}>
      <form onSubmit={onSubmit}>
        <ModalMessage>{d.message}</ModalMessage>
        <Row end>
          <Button type="button" onClick={() => settleDialog(d.id, false)}>{d.cancelText}</Button>
          <Button type="submit" variant={d.danger ? 'danger' : 'primary'}>{d.okText}</Button>
        </Row>
      </form>
    </Modal>
  );
}

/** A title, a field and 取消 / OK. An empty field keeps the dialog open and takes the focus back. */
function PromptDialog({ d }: { d: PromptDialogSpec }) {
  const input = useRef<HTMLInputElement>(null);
  // the first text is selected, so that typing replaces it
  useEffect(() => {
    const t = setTimeout(() => input.current?.select(), 0);
    return () => clearTimeout(t);
  }, []);
  const onSubmit = (e: FormEvent): void => {
    e.preventDefault();
    const v = promptAnswer(input.current?.value ?? '');
    if (v === null) { input.current?.focus(); return; }
    settleDialog(d.id, v);
  };
  return (
    <Modal title={d.title} onClose={() => settleDialog(d.id, null)}>
      <form onSubmit={onSubmit}>
        {d.message && <ModalMessage>{d.message}</ModalMessage>}
        <Input
          ref={input}
          type={d.type}
          defaultValue={d.value}
          placeholder={d.placeholder}
          maxLength={d.maxLength}
          autoComplete="off"
          className="mt-0.5 mb-1.5"
        />
        <Row end>
          <Button type="button" onClick={() => settleDialog(d.id, null)}>取消</Button>
          <Button type="submit" variant="primary">{d.okText}</Button>
        </Row>
      </form>
    </Modal>
  );
}

/** 「插件有错误，没有安装」 and the like: the panel's sentence, the places in the files, 知道了. */
function ProblemsDialog({ d }: { d: ProblemsDialogSpec }) {
  const onSubmit = (e: FormEvent): void => { e.preventDefault(); settleDialog(d.id, null); };
  return (
    <Modal title={d.title} wide onClose={() => settleDialog(d.id, null)}>
      <form onSubmit={onSubmit}>
        {d.error && <ModalMessage>{d.error}</ModalMessage>}
        <ProblemList problems={d.problems} />
        <Row end>
          <Button type="submit" variant="primary">知道了</Button>
        </Row>
      </form>
    </Modal>
  );
}

/** Draws the open confirmations, prompts and problem lists (store/dialogs.ts). Mounted once, in App. */
export function DialogHost() {
  const list = useDialogs((s) => s.list);
  return (
    <>
      {list.map((d) => (d.kind === 'confirm' ? <ConfirmDialog key={d.id} d={d} /> : d.kind === 'prompt' ? <PromptDialog key={d.id} d={d} /> : <ProblemsDialog key={d.id} d={d} />))}
    </>
  );
}
