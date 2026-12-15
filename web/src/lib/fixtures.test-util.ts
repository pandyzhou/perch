// Plugins, machines and deployments for the tests of the 插件 page.
import type { Instance, Plugin, PluginMachine } from '../api/types';

export const plugin = (over: Partial<Plugin> = {}): Plugin => ({
  id: 'p1', name: '插件一', version: '1.0.0', kind: 'image', description: '', author: '', enabled: true, builtin: null,
  gpu: 'optional', vram_gb: 0, variants: [], settings_schema: [], settings: {}, tokens: [], web_ui: null, page: null, api: null,
  placeholder: null, problems: [], ...over,
});

export const inst = (over: Partial<Instance> = {}): Instance => ({
  plugin: 'p1', name: '插件一', variant: '', variant_name: '', vram_gb: 0, phase: 'ready', step: null, progress: null, error: null,
  started_at: null, ready_at: null, connected: true, changed: false, settings_changed: false, url: null, ...over,
});

export const machine = (over: Partial<PluginMachine> = {}): PluginMachine => ({
  account: 'a', session: 's1', label: 'GPU T4', vram_gb: 15, vram_source: 'table',
  agent: { connected: true, installing: false, version: 'v', outdated: false }, instances: [], auto_variants: {}, ...over,
});
