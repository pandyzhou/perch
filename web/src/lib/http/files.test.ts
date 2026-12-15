import { expect, test } from 'vitest';
import { baseOf, extOfName, isPending, kindOf, outPath, sameFile, splitPath, stamp } from './files';
import { libFile, libThumb, libView } from './liburl';

test('the kind of a file by its extension, else by what the page makes', () => {
  expect(kindOf('a.WAV', 'images')).toBe('audio');
  expect(kindOf('a.png', 'audio')).toBe('image');
  expect(kindOf('a.mov')).toBe('video');
  expect(kindOf('a.bin', 'audio')).toBe('audio');
  expect(kindOf('a.bin', 'images')).toBe('image');
  expect(kindOf('a.bin')).toBe('video');
  expect(kindOf(undefined, 'audio')).toBe('audio');
  expect(extOfName('x.tar.gz')).toBe('gz');
  expect(extOfName('x.toolongext')).toBe('');
});

test('paths among the outputs', () => {
  expect(outPath({ subfolder: 'gen/new', filename: 'a.wav' })).toBe('gen/new/a.wav');
  expect(outPath({ filename: 'a.wav' })).toBe('a.wav');
  expect(splitPath('gen/new/a.wav')).toEqual({ subfolder: 'gen/new', filename: 'a.wav' });
  expect(splitPath('a.wav')).toEqual({ subfolder: '', filename: 'a.wav' });
  expect(isPending({ subfolder: 'gen/new' })).toBe(true);
  expect(isPending({ subfolder: 'gen/new/x' })).toBe(false);
  expect(isPending({ subfolder: 'gen' })).toBe(false);
  expect(isPending('gen/new')).toBe(false);
  expect(sameFile({ kind: 'audio', filename: 'a', subfolder: '', type: 'output' })({ kind: 'x', filename: 'a', subfolder: '', type: 'output' })).toBe(true);
});

test('the address of a plugin on a machine, and the unique part of a file name', () => {
  expect(baseOf('default/grab-1', 'tts')).toBe('/p/default/grab-1/tts');
  expect(baseOf('a b/c', 'x y')).toBe('/p/a%20b/c/x%20y');
  expect(stamp()).toMatch(/^\d{8}-\d{6}-[a-z0-9]{3}$/);
});

test('the three addresses of the 素材库', () => {
  expect(libFile('uploads/小明.wav', 0)).toBe('/api/library/file?path=uploads%2F%E5%B0%8F%E6%98%8E.wav');
  expect(libFile('a b', 123)).toBe('/api/library/file?path=a%20b&v=123');
  expect(libThumb('a/b.png', 0)).toBe('/api/library/thumb?path=a%2Fb.png&v=0');
  expect(libThumb('a/b.png', 55)).toBe('/api/library/thumb?path=a%2Fb.png&v=55');
  expect(libThumb('a', undefined)).toBe('/api/library/thumb?path=a&v=0');
  expect(libView('a', 7)).toBe('/api/library/thumb?path=a&v=7&size=view');
});
