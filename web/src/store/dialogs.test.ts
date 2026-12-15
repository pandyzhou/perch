import { beforeEach, expect, test } from 'vitest';
import { confirmDialog, promptAnswer, promptDialog, settleDialog, useDialogs } from './dialogs';

beforeEach(() => { useDialogs.setState({ list: [] }); });

const top = () => useDialogs.getState().list.at(-1);

test('confirmDialog opens a dialog with the old defaults and resolves to what it is settled with', async () => {
  const p = confirmDialog('删除？');
  const d = top();
  expect(d).toMatchObject({ kind: 'confirm', message: '删除？', okText: '确定', cancelText: '取消', danger: true });
  settleDialog(d!.id, true);
  expect(await p).toBe(true);
  expect(useDialogs.getState().list).toHaveLength(0);
});

test('a confirmation that is dismissed is false, and the options are taken', async () => {
  const p = confirmDialog('x', { okText: '吊销', danger: false });
  expect(top()).toMatchObject({ okText: '吊销', danger: false });
  settleDialog(top()!.id, false);
  expect(await p).toBe(false);
});

test('promptDialog: defaults of the old memPrompt, the text or null', async () => {
  const p = promptDialog('改名', { value: 'a' });
  expect(top()).toMatchObject({ kind: 'prompt', title: '改名', value: 'a', placeholder: '', okText: '确定', maxLength: 32, message: '', type: 'text' });
  settleDialog(top()!.id, 'b');
  expect(await p).toBe('b');
  const q = promptDialog('新建', { maxLength: 40 });
  settleDialog(top()!.id, null);
  expect(await q).toBeNull();
});

test('dialogs stack: the last one opened is on top, settling one leaves the others', async () => {
  const a = confirmDialog('a');
  const b = confirmDialog('b');
  expect(useDialogs.getState().list.map((d) => d.kind === 'confirm' && d.message)).toEqual(['a', 'b']);
  settleDialog(top()!.id, true);
  expect(await b).toBe(true);
  expect(useDialogs.getState().list).toHaveLength(1);
  settleDialog(top()!.id, false);
  expect(await a).toBe(false);
});

test('settling a dialog twice does nothing the second time', () => {
  void confirmDialog('a');
  const id = top()!.id;
  settleDialog(id, true);
  settleDialog(id, false);
  expect(useDialogs.getState().list).toHaveLength(0);
});

test('promptAnswer trims, and an empty field is no answer', () => {
  expect(promptAnswer('  Chatbox ')).toBe('Chatbox');
  expect(promptAnswer('   ')).toBeNull();
  expect(promptAnswer('')).toBeNull();
});
