import { expect, test } from 'vitest';
import { comboOptions, folderList, machineSource, nodeChoices, nodeInfo, settingFiles, sourcesOf } from './objectinfo';

test('the choices of an input in both forms ComfyUI uses', () => {
  expect(comboOptions([['a', 'b', 3, null, {}]])).toEqual(['a', 'b', '3']);
  expect(comboOptions(['COMBO', { options: ['x', 'y'] }])).toEqual(['x', 'y']);
  expect(comboOptions(['COMBO', {}])).toBeNull();
  expect(comboOptions(['INT', { default: 1 }])).toBeNull();
  expect(comboOptions('a')).toBeNull();
  expect(comboOptions(undefined)).toBeNull();
});

test('the source of a list: a folder, a node input, a setting, or nothing', () => {
  expect(machineSource({ models: 'loras' })).toEqual({ folder: 'loras' });
  expect(machineSource({ models: '' })).toBeNull();
  expect(machineSource({ enum: 'KSampler.sampler_name' })).toEqual({ node: 'KSampler', input: 'sampler_name' });
  expect(machineSource({ enum: 'A.b.c' })).toEqual({ node: 'A', input: 'b.c' });
  expect(machineSource({ enum: '.x' })).toBeNull();
  expect(machineSource({ enum: 'x.' })).toBeNull();
  expect(machineSource({ enum: 'nodot' })).toBeNull();
  expect(machineSource({ setting: 'models', models: 'x' })).toBeNull();
  expect(machineSource('x')).toBeNull();
  expect(machineSource(null)).toBeNull();
});

test('the sources: the given ones, else the page\'s; not an object is none', () => {
  expect(sourcesOf({ lists: { a: { models: 'x' } } })).toEqual({ a: { models: 'x' } });
  expect(sourcesOf({ lists: [] })).toEqual({});
  expect(sourcesOf({ lists: { a: 1 } }, { b: 2 })).toEqual({ b: 2 });
  expect(sourcesOf({}, undefined)).toEqual({});
});

test('the files of a models setting, by folder', () => {
  const v = [{ filename: 'a', folder: 'loras' }, { filename: 'b', folder: 'unet' }, { filename: 7 }, null, { filename: '' }, { filename: 'c', folder: 'loras' }];
  expect(settingFiles(v, { setting: 's', folder: 'loras' })).toEqual(['a', 'c']);
  expect(settingFiles(v, { setting: 's' })).toEqual(['a', 'b', 'c']);
  expect(settingFiles('x', { setting: 's' })).toEqual([]);
});

test('a folder\'s answer and a node\'s: frozen, known or unknown', () => {
  const f = folderList(['a', 1, 'b']);
  expect(f).toEqual(['a', 'b']);
  expect(Object.isFrozen(f)).toBe(true);
  expect(folderList({})).toBeNull();
  expect(folderList(undefined)).toBeNull();
  expect(nodeInfo(undefined, 'N')).toBeNull();
  expect(nodeInfo({}, 'N')).toBe(false);
  expect(nodeInfo({ N: 5 }, 'N')).toBe(false);
  const info = nodeInfo({ N: { input: { required: { sampler: [['euler', 'ddim']] }, optional: { extra: ['COMBO', { options: ['q'] }] } } } }, 'N');
  expect(nodeChoices(info, 'sampler')).toEqual(['euler', 'ddim']);
  expect(Object.isFrozen(nodeChoices(info, 'sampler'))).toBe(true);
  expect(nodeChoices(info, 'extra')).toEqual(['q']);
  expect(nodeChoices(info, 'missing')).toBeNull();
  expect(nodeChoices(false, 'x')).toEqual([]);
  expect(Object.isFrozen(nodeChoices(false, 'x'))).toBe(true);
  expect(nodeChoices(null, 'x')).toBeNull();
  expect(nodeChoices({}, 'x')).toBeNull();
});
