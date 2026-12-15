import { expect, test } from 'vitest';
import { TOKEN_PLACEHOLDER, mcpSnippets, mcpTokenNote } from './snippets';

const origin = 'https://panel.example';

test('with a new token the three settings carry it', () => {
  const s = mcpSnippets(origin, 'cgm_abc');
  expect(s.claude).toBe('claude mcp add --transport http colab-grabber https://panel.example/mcp --header "Authorization: Bearer cgm_abc"');
  expect(JSON.parse(s.json)).toEqual({
    mcpServers: { 'colab-grabber': { url: 'https://panel.example/mcp', headers: { Authorization: 'Bearer cgm_abc' } } },
  });
  expect(s.json).toContain('\n  "mcpServers"');
  expect(s.url).toBe('https://panel.example/mcp/cgm_abc');
});

test('without a new token the placeholder stands in', () => {
  const s = mcpSnippets(origin, null);
  expect(TOKEN_PLACEHOLDER).toBe('<令牌>');
  expect(s.claude.endsWith('Bearer <令牌>"')).toBe(true);
  expect(s.url).toBe('https://panel.example/mcp/<令牌>');
  expect(mcpSnippets(origin, '').url).toBe('https://panel.example/mcp/<令牌>');
});

test('the note on the token', () => {
  expect(mcpTokenNote('cgm_abc', true)).toBe('新令牌只显示这一次，请现在复制保存：');
  expect(mcpTokenNote(null, true)).toBe('已设置令牌。令牌只在生成时显示，忘记了可以重新生成（旧令牌会失效）。');
  expect(mcpTokenNote(null, false)).toBe('还没有令牌，生成后即可启用。');
});
