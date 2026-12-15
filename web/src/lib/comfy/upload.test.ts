import { expect, test } from 'vitest';
import { clientId, newClientId, readClientId } from './clientid';
import { contentName, extOf, hexOf, typeOfFetched } from './upload';

test('the extension of a file to upload: by type, by name, jpg for a picture or no type, else bin', () => {
  expect(extOf({ type: 'image/png', name: 'a.jpg' })).toBe('png');
  expect(extOf({ type: 'audio/x-wav' })).toBe('wav');
  expect(extOf({ type: 'application/x-foo', name: 'a.TXT' })).toBe('txt');
  expect(extOf({ type: '', name: 'noext' })).toBe('jpg');
  expect(extOf({ type: 'image/heic' })).toBe('jpg');
  expect(extOf({ type: 'application/x-foo' })).toBe('bin');
  expect(extOf({})).toBe('jpg');
});

test('the type of a file the panel gave', () => {
  expect(typeOfFetched('image/png', 'a.jpg')).toBe('image/png');
  expect(typeOfFetched('', 'a.wav')).toBe('audio/wav');
  expect(typeOfFetched('application/octet-stream', 'a.mp4')).toBe('video/mp4');
  expect(typeOfFetched('', 'a.zzz')).toBe('application/octet-stream');
});

test('named by content: cg_ and the first 8 bytes of the SHA-256', async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const file = new File([bytes], 'x.png', { type: 'image/png' });
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  expect(await contentName(file)).toBe(`cg_${hexOf(digest)}.png`);
  expect(hexOf(new Uint8Array([0, 255, 16, 1, 2, 3, 4, 5, 6, 7]).buffer)).toBe('00ff100102030405');
  expect(await contentName(new File([bytes], 'x.png', { type: 'image/png' }))).toBe(await contentName(file));
});

const store = (init: Record<string, string> = {}): { s: { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void }; data: Record<string, string> } => {
  const data = { ...init };
  return { data, s: { getItem: (k) => (k in data ? (data[k] as string) : null), setItem: (k, v) => void (data[k] = v) } };
};

test('the client id of a tab: its own, else the legacy page\'s, else a new one, stored', () => {
  const a = store({ 'cg-page-client': 'mine', 'cg-gen-client': 'old' });
  expect(readClientId(a.s, 1, 0.5)).toBe('mine');
  const b = store({ 'cg-gen-client': 'legacy' });
  expect(readClientId(b.s, 1, 0.5)).toBe('legacy');
  expect(b.data['cg-page-client']).toBe('legacy');
  const c = store();
  const id = readClientId(c.s, 1800000000000, 0.123456789);
  expect(id).toBe(newClientId(1800000000000, 0.123456789));
  expect(id).toMatch(/^cg[0-9a-z]+$/);
  expect(c.data['cg-page-client']).toBe(id);
  const broken = { getItem: (): string => { throw new Error('no'); }, setItem: (): void => { throw new Error('no'); } };
  expect(readClientId(broken, 1, 0.5)).toMatch(/^cg/);
  expect(readClientId(null, 1, 0.5)).toMatch(/^cg/);
});

test('without a storage the id still comes, and stays', () => {
  const first = clientId();
  expect(first).toMatch(/^cg/);
  expect(clientId()).toBe(first);
});
