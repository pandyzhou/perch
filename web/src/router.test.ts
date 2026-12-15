import { expect, test } from 'vitest';
import { TABS, formatHash, parseHash, resolveCreateSub, sortPlugins } from './router';

test('the tabs are the eight of the panel, in order', () => {
  expect(TABS.map((t) => t.label)).toEqual(['状态', '创作', '终端', '抢机', '账号', 'MCP', 'API', '设置']);
  expect(TABS.map((t) => t.id)).toEqual(['dashboard', 'create', 'terminal', 'config', 'credentials', 'mcp', 'api', 'settings']);
});

test('every tab has a hash, with or without the #', () => {
  for (const t of TABS) {
    expect(parseHash(`#${t.id}`)).toEqual({ tab: t.id, sub: null });
    expect(parseHash(t.id)).toEqual({ tab: t.id, sub: null });
  }
});

test('the 创作 sub-pages', () => {
  expect(parseHash('#create/moss-image')).toEqual({ tab: 'create', sub: 'create/moss-image' });
  expect(parseHash('#library')).toEqual({ tab: 'create', sub: 'library' });
  expect(parseHash('#plugins')).toEqual({ tab: 'create', sub: 'plugins' });
  expect(parseHash('#create/plugins')).toEqual({ tab: 'create', sub: 'plugins' });
  expect(parseHash('#create/library')).toEqual({ tab: 'create', sub: 'library' });
  // the addresses of the old 生图 tab
  expect(parseHash('#gen')).toEqual({ tab: 'create', sub: 'migrated' });
  expect(parseHash('#gallery')).toEqual({ tab: 'create', sub: 'library' });
  expect(parseHash('#comfy')).toEqual({ tab: 'create', sub: 'plugins' });
});

test('an empty or unknown hash names no route', () => {
  expect(parseHash('')).toBeNull();
  expect(parseHash('#')).toBeNull();
  expect(parseHash('#nope')).toBeNull();
  expect(parseHash('#create/')).toBeNull();
  expect(parseHash('#create/A')).toBeNull();
  expect(parseHash('#create/x')).toBeNull(); // a plugin id has at least two characters
  expect(parseHash('#CONFIG')).toBeNull();
});

test('formatHash writes the old addresses', () => {
  expect(formatHash({ tab: 'config', sub: null })).toBe('#config');
  expect(formatHash({ tab: 'create', sub: null })).toBe('#create');
  expect(formatHash({ tab: 'create', sub: 'library' })).toBe('#library');
  expect(formatHash({ tab: 'create', sub: 'create/moss-image' })).toBe('#create/moss-image');
});

const plugins = [
  { id: 'tts', name: '语音', kind: 'speech', enabled: true },
  { id: 'llama-chat', name: '对话模型', kind: 'chat', enabled: true },
  { id: 'moss-image', name: 'MOSS 生图', kind: 'image', enabled: true, page: { migrate: 'moss-gen' } },
  { id: 'off', name: '关着的', kind: 'image', enabled: false },
];

test('plugins are sorted by kind, then name', () => {
  expect(sortPlugins(plugins).map((p) => p.id)).toEqual(['off', 'moss-image', 'llama-chat', 'tts']);
});

test('resolveCreateSub', () => {
  expect(resolveCreateSub('library', null, null)).toBe('library');
  expect(resolveCreateSub('create/tts', null, plugins)).toBe('create/tts');
  // a plugin page asked for before the plugins are known waits; a failure leads to the 插件 page
  expect(resolveCreateSub('create/tts', null, null)).toBeNull();
  expect(resolveCreateSub('create/tts', null, null, true)).toBe('plugins');
  // gone or disabled: the first page
  expect(resolveCreateSub('create/off', null, plugins)).toBe('create/moss-image');
  expect(resolveCreateSub('create/nope', null, plugins)).toBe('create/moss-image');
  // nothing asked for: the one shown last, else the first
  expect(resolveCreateSub(null, 'create/tts', plugins)).toBe('create/tts');
  expect(resolveCreateSub(null, null, plugins)).toBe('create/moss-image');
  expect(resolveCreateSub(null, null, [])).toBe('plugins');
  // the old image page
  expect(resolveCreateSub('migrated', null, plugins)).toBe('create/moss-image');
  expect(resolveCreateSub('migrated', null, [plugins[0]!])).toBe('plugins');
});
