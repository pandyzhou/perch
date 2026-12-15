import { expect, test } from 'vitest';
import type { HeldMachine } from '../api/types';
import { phaseText } from './phase';

const machine = (alive: boolean): HeldMachine => ({ name: 'm', label: 'GPU', url: '', since: 0, keepalive_active: alive });

test('no status is idle, and a phase without a word is shown as it is', () => {
  expect(phaseText(undefined)).toBe('空闲');
  expect(phaseText({})).toBe('空闲');
  expect(phaseText({ phase: 'grabbing', machines: [] })).toBe('抢机中');
  expect(phaseText({ phase: 'weird', machines: [] })).toBe('weird');
});

test('holding: the machines and whether their keepalive runs', () => {
  expect(phaseText({ phase: 'holding', machines: [machine(true)] })).toBe('已持有机器 · 保活中');
  expect(phaseText({ phase: 'holding', machines: [machine(true), machine(true)] })).toBe('已持有 2 台机器 · 保活中');
  expect(phaseText({ phase: 'holding', machines: [machine(true), machine(false)] })).toBe('已持有 2 台机器 · 1 台保活中');
  expect(phaseText({ phase: 'holding', machines: [machine(false)] })).toBe('已持有机器 · 保活未运行');
});

test('grabbing while holding some', () => {
  expect(phaseText({ phase: 'grabbing', machines: [machine(true)] })).toBe('抢机中 · 已持有 1 台 · 保活中');
});
