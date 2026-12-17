import { expect, test } from 'vitest';
import { mcpSnippets } from './snippets';

const origin = 'https://panel.example';

test('all three settings carry the panel token', () => {
  const s = mcpSnippets(origin, 'cgm_abc');
  expect(s.claude).toBe('claude mcp add --transport http colab-grabber https://panel.example/mcp --header "Authorization: Bearer cgm_abc"');
  expect(JSON.parse(s.json)).toEqual({
    mcpServers: { 'colab-grabber': { url: 'https://panel.example/mcp', headers: { Authorization: 'Bearer cgm_abc' } } },
  });
  expect(s.json).toContain('\n  "mcpServers"');
  expect(s.url).toBe('https://panel.example/mcp/cgm_abc');
});

test('the address follows the current origin, including its port', () => {
  const s = mcpSnippets('http://localhost:8080', 'cgm_local');
  expect(s.url).toBe('http://localhost:8080/mcp/cgm_local');
  expect(s.claude).toContain('http://localhost:8080/mcp ');
  expect(s.json).toContain('"url": "http://localhost:8080/mcp"');
});
