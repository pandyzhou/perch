import { expect, test } from 'vitest';
import { logText } from './pluginLog';

const data = { panel: [[Date.UTC(2026, 11, 15, 10, 0, 0), '开始部署']] as Array<[number, string]>, machine: { setup: 'a\nb', service: '', background: 'x' } };

test('reading: the words until the log is in', () => {
  expect(logText(null, 'panel')).toBe('读取中…');
});

test('the panel\'s lines come with their time; none says so', () => {
  expect(logText(data, 'panel')).toBe(`${new Date(data.panel[0]![0]).toLocaleTimeString()}  开始部署`);
  expect(logText({ panel: [], machine: null }, 'panel')).toBe('（没有记录）');
});

test('a machine file: its text, 「（空）」 when empty, the reason when the agent is away', () => {
  expect(logText(data, 'setup')).toBe('a\nb');
  expect(logText(data, 'service')).toBe('（空）');
  expect(logText({ panel: [], machine: null }, 'service')).toBe('代理程序没有连着面板，读不到机器上的日志。');
});
