import { describe, expect, it } from 'vitest';
import {
  autoKeepResults,
  expandChange,
  expandForm,
  expandPlaceholders,
  expandSettings,
  expandTestFailed,
  expandTestWaiting,
  filterModels,
  keyStateText,
  modelsRequest,
  modelsTitle,
  nextActive,
  outputText,
  startActive,
  usableModels,
  type ExpandForm,
} from './expand';

const form = (over: Partial<ExpandForm> = {}): ExpandForm => ({ kind: 'openai', base: '', model: '', key: '', system: '', ...over });

describe('autoKeepResults', () => {
  it('is on unless the setting says false', () => {
    expect(autoKeepResults(null)).toBe(true);
    expect(autoKeepResults({})).toBe(true);
    expect(autoKeepResults({ auto_keep: true })).toBe(true);
    expect(autoKeepResults({ auto_keep: false })).toBe(false);
  });
});

describe('expandSettings', () => {
  it('reads the three facts the plugin pages need', () => {
    expect(expandSettings(null)).toEqual({ configured: false, model: '', system: '' });
    expect(expandSettings({ expand: { configured: true, model: 'm', system: 'own', system_default: 'def' } })).toEqual({ configured: true, model: 'm', system: 'own' });
    expect(expandSettings({ expand: { system: '', system_default: 'def' } }).system).toBe('def');
  });
});

describe('expandForm', () => {
  it('shows the settings, never a key', () => {
    expect(expandForm(undefined)).toEqual(form());
    expect(expandForm({ kind: 'anthropic', base_url: 'https://a', model: 'm', system: '', system_default: 'def', key_set: true })).toEqual(
      form({ kind: 'anthropic', base: 'https://a', model: 'm', system: 'def' }),
    );
  });
  it('takes any other kind for openai', () => {
    expect(expandForm({ kind: 'weird' }).kind).toBe('openai');
  });
});

describe('keyStateText', () => {
  it('says whether a key is saved and its end', () => {
    expect(keyStateText(undefined)).toBe('还没有填密钥。');
    expect(keyStateText({ key_set: false })).toBe('还没有填密钥。');
    expect(keyStateText({ key_set: true })).toBe('已保存密钥。要换就在上面填新的，留空保持不变。');
    expect(keyStateText({ key_set: true, key_tail: 'abcd' })).toBe('已保存密钥（…abcd）。要换就在上面填新的，留空保持不变。');
  });
});

describe('expandPlaceholders', () => {
  it('follow the interface', () => {
    expect(expandPlaceholders('openai')).toEqual({ base: '例如 https://api.deepseek.com/v1', model: '例如 deepseek-chat' });
    expect(expandPlaceholders('anthropic')).toEqual({ base: '例如 https://api.anthropic.com', model: '例如 claude-sonnet-4-5' });
  });
});

describe('expandChange', () => {
  it('trims the address and the model, keeps the instruction as it is, sends no empty key', () => {
    expect(expandChange(form({ base: ' https://x/v1 ', model: ' m ', system: ' s\n', key: '   ' }))).toEqual({ kind: 'openai', base_url: 'https://x/v1', model: 'm', system: ' s\n' });
  });
  it('sends a typed key trimmed', () => {
    expect(expandChange(form({ key: ' sk-1 ' })).api_key).toBe('sk-1');
  });
});

describe('modelsRequest', () => {
  it('sends the interface, the address and a typed key only', () => {
    expect(modelsRequest(form({ kind: 'anthropic', base: ' https://a ', model: 'm', system: 's' }))).toEqual({ kind: 'anthropic', base_url: 'https://a' });
    expect(modelsRequest(form({ base: 'https://a', key: 'k' }))).toEqual({ kind: 'openai', base_url: 'https://a', api_key: 'k' });
  });
});

describe('usableModels', () => {
  it('keeps the entries with an id, with a name when there is one', () => {
    expect(usableModels({ models: [{ id: 'a' }, { id: 'b', name: 'B' }, { id: '' }, { name: 'x' }, null, 3, { id: 4 }, { id: 'c', name: '' }] })).toEqual([
      { id: 'a' }, { id: 'b', name: 'B' }, { id: 'c' },
    ]);
  });
  it('is empty for anything else', () => {
    expect(usableModels(null)).toEqual([]);
    expect(usableModels({})).toEqual([]);
    expect(usableModels({ models: 'x' })).toEqual([]);
  });
});

describe('modelsTitle', () => {
  it('says how many and what to do', () => {
    expect(modelsTitle(41)).toBe('接口列出了 41 个模型，点一个填进模型名，再点「保存」。');
  });
});

describe('filterModels', () => {
  const list = [{ id: 'deepseek-chat' }, { id: 'qwen-plus', name: '通义千问 Plus' }, { id: 'Qwen-Max', name: 'Max' }];
  it('shows all for an empty search', () => {
    expect(filterModels(list, '')).toEqual(list);
    expect(filterModels(list, '  ')).toEqual(list);
  });
  it('matches the id and the name, any case', () => {
    expect(filterModels(list, 'QWEN').map((m) => m.id)).toEqual(['qwen-plus', 'Qwen-Max']);
    expect(filterModels(list, '千问').map((m) => m.id)).toEqual(['qwen-plus']);
    expect(filterModels(list, ' deep ').map((m) => m.id)).toEqual(['deepseek-chat']);
  });
  it('finds nothing for a text that is nowhere', () => {
    expect(filterModels(list, 'zzz')).toEqual([]);
  });
});

describe('startActive', () => {
  const shown = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  it('marks the model in 模型名, else the first', () => {
    expect(startActive(shown, ' c ')).toBe(2);
    expect(startActive(shown, 'x')).toBe(0);
    expect(startActive(shown, '')).toBe(0);
  });
  it('marks nothing in an empty list', () => {
    expect(startActive([], 'a')).toBe(-1);
  });
});

describe('nextActive', () => {
  it('moves and wraps', () => {
    expect(nextActive(0, 3, true)).toBe(1);
    expect(nextActive(2, 3, true)).toBe(0);
    expect(nextActive(0, 3, false)).toBe(2);
    expect(nextActive(2, 3, false)).toBe(1);
  });
  it('from nothing: down is the first, up the last', () => {
    expect(nextActive(-1, 3, true)).toBe(0);
    expect(nextActive(-1, 3, false)).toBe(2);
  });
  it('has nothing to move to in an empty list', () => {
    expect(nextActive(-1, 0, true)).toBe(-1);
  });
});

describe('the test words', () => {
  it('are the old ones', () => {
    expect(expandTestWaiting).toBe('外部模型在扩写「一只橘猫趴在窗台上晒太阳」…');
    expect(expandTestFailed('x')).toBe('没有成功：x');
    expect(outputText('')).toBe('(无输出)');
    expect(outputText(undefined)).toBe('(无输出)');
    expect(outputText('hi')).toBe('hi');
  });
});
