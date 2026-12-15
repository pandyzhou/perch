// node --test web/pngdiff.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { compareImages, decodePng, diffMap, encodePng, sideBySide } from './pngdiff.mjs';

const image = (w, h, rgba = [255, 255, 255, 255]) => {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set(rgba, i * 4);
  return { width: w, height: h, data };
};
const set = (img, x, y, rgba) => img.data.set(rgba, (y * img.width + x) * 4);

test('encode and decode round trip', () => {
  const img = image(5, 3);
  set(img, 2, 1, [10, 20, 30, 255]);
  const back = decodePng(encodePng(img));
  assert.equal(back.width, 5);
  assert.equal(back.height, 3);
  assert.deepEqual(Array.from(back.data), Array.from(img.data));
});

test('a PNG with filters decodes (up, sub, average, paeth)', async () => {
  const zlib = (await import('node:zlib')).default;
  // 3x4 RGB, one row per filter type, built by hand
  const w = 3, h = 4;
  const rows = [[1, 2, 3, 4, 5, 6, 7, 8, 9], [10, 20, 30, 40, 50, 60, 70, 80, 90], [5, 5, 5, 6, 6, 6, 7, 7, 7], [9, 8, 7, 6, 5, 4, 3, 2, 1]];
  const filters = [1, 2, 3, 4];
  const raw = [];
  rows.forEach((row, y) => {
    raw.push(filters[y]);
    row.forEach((v, x) => {
      const a = x >= 3 ? row[x - 3] : 0, b = y ? rows[y - 1][x] : 0, c = x >= 3 && y ? rows[y - 1][x - 3] : 0;
      const f = filters[y];
      let p;
      if (f === 1) p = a; else if (f === 2) p = b; else if (f === 3) p = (a + b) >> 1;
      else { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      raw.push((v - p) & 255);
    });
  });
  const signature = encodePng(image(1, 1)).subarray(0, 8);
  const chunkOf = (type, body) => {
    const out = Buffer.alloc(12 + body.length);
    out.writeUInt32BE(body.length, 0);
    out.write(type, 4, 'latin1');
    Buffer.from(body).copy(out, 8);
    out.writeUInt32BE(zlib.crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const png = Buffer.concat([signature, chunkOf('IHDR', ihdr), chunkOf('IDAT', zlib.deflateSync(Buffer.from(raw))), chunkOf('IEND', Buffer.alloc(0))]);
  const img = decodePng(png);
  rows.forEach((row, y) => { for (let x = 0; x < w; x++) assert.deepEqual(Array.from(img.data.subarray((y * w + x) * 4, (y * w + x) * 4 + 3)), row.slice(x * 3, x * 3 + 3)); });
});

test('identical images', () => {
  const r = compareImages(image(20, 20), image(20, 20));
  assert.equal(r.identical, true);
  assert.equal(r.diffCount, 0);
  assert.deepEqual(r.regions, []);
});

test('one pixel differs: one small region round it', () => {
  const a = image(100, 80), b = image(100, 80);
  set(b, 50, 40, [0, 0, 0, 255]);
  const r = compareImages(a, b);
  assert.equal(r.diffCount, 1);
  assert.equal(r.regions.length, 1);
  const g = r.regions[0];
  assert.ok(g.x <= 50 && g.x + g.w > 50 && g.y <= 40 && g.y + g.h > 40);
  assert.ok(g.w <= 12 && g.h <= 12);
});

test('tolerance lets small differences go', () => {
  const a = image(10, 10), b = image(10, 10);
  set(b, 3, 3, [250, 255, 255, 255]);
  assert.equal(compareImages(a, b).diffCount, 1);
  assert.equal(compareImages(a, b, { tolerance: 5 }).identical, true);
  assert.equal(compareImages(a, b, { tolerance: 4 }).identical, false);
});

test('far apart differences are separate regions, the bigger first; near ones merge', () => {
  const a = image(300, 200), b = image(300, 200);
  for (let y = 10; y < 30; y++) for (let x = 10; x < 50; x++) set(b, x, y, [0, 0, 0, 255]); // 40x20
  for (let y = 150; y < 160; y++) for (let x = 250; x < 260; x++) set(b, x, y, [0, 0, 0, 255]); // 10x10
  set(b, 52, 12, [0, 0, 0, 255]); // close to the first: merged into it
  const r = compareImages(a, b);
  assert.equal(r.regions.length, 2);
  assert.ok(r.regions[0].w * r.regions[0].h > r.regions[1].w * r.regions[1].h);
  assert.ok(r.regions[0].x <= 10 && r.regions[0].x + r.regions[0].w >= 53);
  assert.equal(r.diffCount, 40 * 20 + 100 + 1);
});

test('different sizes: compared at the top left, the rest counts as different', () => {
  const a = image(10, 10), b = image(12, 10);
  const r = compareImages(a, b);
  assert.equal(r.sameSize, false);
  assert.deepEqual(r.sizeA, [10, 10]);
  assert.deepEqual(r.sizeB, [12, 10]);
  assert.equal(r.diffCount, 20);
  assert.equal(r.regions.length, 1);
  assert.equal(r.regions[0].x + r.regions[0].w - 1, 11);
});

test('the crops and the map are images of the right size', () => {
  const a = image(40, 40), b = image(40, 40);
  set(b, 20, 20, [0, 0, 0, 255]);
  const r = compareImages(a, b);
  const sbs = sideBySide(a, b, r.regions[0]);
  assert.equal(sbs.width, r.regions[0].w * 2 + 6);
  assert.equal(sbs.height, r.regions[0].h);
  const map = diffMap(b, r);
  assert.equal(map.width, 40);
  assert.equal(decodePng(encodePng(map)).height, 40);
  // the differing pixel is marked
  assert.deepEqual(Array.from(map.data.subarray((20 * 40 + 20) * 4, (20 * 40 + 20) * 4 + 3)), [255, 0, 200]);
});
