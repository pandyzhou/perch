import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ApiError, SESSION_EXPIRED, api, apiRaw, setUnauthorizedHandler } from './client';

const answer = (status: number, body: string | null): Response => new Response(body, { status });
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  setUnauthorizedHandler(null);
});

test('a GET sends no body and returns the JSON', async () => {
  fetchMock.mockResolvedValue(answer(200, '{"a":1}'));
  await expect(api('GET', '/api/x')).resolves.toEqual({ a: 1 });
  const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
  expect(init.method).toBe('GET');
  expect(init.credentials).toBe('same-origin');
  expect(init.body).toBeUndefined();
});

test('a body goes as JSON', async () => {
  fetchMock.mockResolvedValue(answer(200, '{}'));
  await api('POST', '/api/login', { username: 'u', password: 'p' });
  const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
  expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
  expect(init.body).toBe('{"username":"u","password":"p"}');
});

test('an empty answer is null', async () => {
  fetchMock.mockResolvedValue(answer(200, ''));
  await expect(api('POST', '/api/logout')).resolves.toBeNull();
});

test('a refusal carries the panel\'s error text', async () => {
  fetchMock.mockResolvedValue(answer(400, '{"error":"先写提示词"}'));
  const e = await api('POST', '/api/expand', {}).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(ApiError);
  expect((e as ApiError).message).toBe('先写提示词');
  expect((e as ApiError).status).toBe(400);
});

test('a refusal without text says the status', async () => {
  fetchMock.mockResolvedValue(answer(502, 'bad gateway'));
  await expect(api('GET', '/api/x')).rejects.toThrow('HTTP 502');
});

test('a 401 calls the handler and says the login ran out', async () => {
  const handler = vi.fn();
  setUnauthorizedHandler(handler);
  fetchMock.mockResolvedValue(answer(401, '{"error":"no"}'));
  await expect(api('GET', '/api/me')).rejects.toThrow(SESSION_EXPIRED);
  expect(handler).toHaveBeenCalledTimes(1);
});

test('a 401 of the login itself is a refusal like another', async () => {
  const handler = vi.fn();
  setUnauthorizedHandler(handler);
  fetchMock.mockResolvedValue(answer(401, '{"error":"用户名或密码错误"}'));
  await expect(api('POST', '/api/login', {})).rejects.toThrow('用户名或密码错误');
  expect(handler).not.toHaveBeenCalled();
});

test('apiRaw gives refusals back and parses JSON when it can', async () => {
  fetchMock.mockResolvedValue(answer(409, '{"error":"busy"}'));
  await expect(apiRaw('PUT', '/api/x', { json: { a: 1 } })).resolves.toEqual({ ok: false, status: 409, data: { error: 'busy' } });
  fetchMock.mockResolvedValue(answer(200, 'plain'));
  await expect(apiRaw('GET', '/api/y')).resolves.toEqual({ ok: true, status: 200, data: 'plain' });
});

test('apiRaw keeps a good answer as text when asked', async () => {
  fetchMock.mockResolvedValue(answer(200, '{"a":1}'));
  await expect(apiRaw('GET', '/f', { text: true })).resolves.toEqual({ ok: true, status: 200, data: '{"a":1}' });
});
