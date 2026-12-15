// Compare two PNG screenshots (pure Node: zlib only, no dependency). Built for what Chrome's screenshots are:
// 8-bit RGB or RGBA, not interlaced.
//   node web/pngdiff.mjs <a.png> <b.png> [--out <folder>] [--tolerance <0-255>]
// a is the old page, b the new one. Prints the sizes, how many pixels differ, and the rectangles they
// fall in (neighbours merged, 20 at most, biggest first). With --out: a crop of each rectangle, old on the
// left and new on the right, and the whole picture with the differences marked. Exit 0 when identical, 1 when not.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** Decode a PNG into { width, height, data } with data as RGBA bytes. */
export function decodePng(buf) {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG');
  let pos = 8;
  let ihdr = null;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') ihdr = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], color: body[9], interlace: body[12] };
    else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (!ihdr) throw new Error('no IHDR');
  if (ihdr.depth !== 8 || (ihdr.color !== 2 && ihdr.color !== 6) || ihdr.interlace !== 0) {
    throw new Error(`unsupported PNG (depth ${ihdr.depth}, colour type ${ihdr.color}, interlace ${ihdr.interlace}): only 8-bit RGB/RGBA, not interlaced`);
  }
  const { width, height } = ihdr;
  const bpp = ihdr.color === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  if (raw.length < (stride + 1) * height) throw new Error('PNG data is short');
  const px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[dst + x - bpp] : 0;
      const b = y > 0 ? px[dst - stride + x] : 0;
      const c = x >= bpp && y > 0 ? px[dst - stride + x - bpp] : 0;
      const v = raw[src + x];
      let r;
      if (f === 0) r = v;
      else if (f === 1) r = v + a;
      else if (f === 2) r = v + b;
      else if (f === 3) r = v + ((a + b) >> 1);
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        r = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      } else throw new Error(`bad PNG filter ${f}`);
      px[dst + x] = r & 255;
    }
  }
  const data = new Uint8Array(width * height * 4);
  for (let i = 0, n = width * height; i < n; i++) {
    data[i * 4] = px[i * bpp];
    data[i * 4 + 1] = px[i * bpp + 1];
    data[i * 4 + 2] = px[i * bpp + 2];
    data[i * 4 + 3] = bpp === 4 ? px[i * bpp + 3] : 255;
  }
  return { width, height, data };
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, body) => {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, 'latin1');
  body.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
};

/** Encode { width, height, data (RGBA) } as an 8-bit RGBA PNG. */
export function encodePng({ width, height, data }) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(data.buffer, data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const CELL = 8;   // the grid the differing pixels are gathered on
const MARGIN = 4; // pixels round a region

/** Rectangles { x, y, w, h, count } round the differing pixels of a mask (width x height), neighbours merged. */
export function findRegions(mask, width, height) {
  const cw = Math.ceil(width / CELL), ch = Math.ceil(height / CELL);
  const cells = new Uint32Array(cw * ch); // differing pixels per cell
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (mask[y * width + x]) cells[Math.floor(y / CELL) * cw + Math.floor(x / CELL)]++;
  const seen = new Uint8Array(cw * ch);
  let boxes = [];
  for (let s = 0; s < cells.length; s++) {
    if (!cells[s] || seen[s]) continue;
    const stack = [s];
    seen[s] = 1;
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1, count = 0;
    while (stack.length) {
      const c = stack.pop();
      const cx = c % cw, cy = (c - cx) / cw;
      count += cells[c];
      x0 = Math.min(x0, cx); x1 = Math.max(x1, cx); y0 = Math.min(y0, cy); y1 = Math.max(y1, cy);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue;
        const n = ny * cw + nx;
        if (cells[n] && !seen[n]) { seen[n] = 1; stack.push(n); }
      }
    }
    boxes.push({ x0, y0, x1, y1, count });
  }
  // tighten each box to its pixels, then merge boxes that touch or overlap once the margin is added
  const tight = boxes.map((b) => {
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let y = b.y0 * CELL; y < Math.min(height, (b.y1 + 1) * CELL); y++) for (let x = b.x0 * CELL; x < Math.min(width, (b.x1 + 1) * CELL); x++) {
      if (mask[y * width + x]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
    return { x0: Math.max(0, x0 - MARGIN), y0: Math.max(0, y0 - MARGIN), x1: Math.min(width - 1, x1 + MARGIN), y1: Math.min(height - 1, y1 + MARGIN), count: b.count };
  });
  boxes = tight;
  for (let merged = true; merged;) {
    merged = false;
    outer: for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.x0 <= b.x1 + 1 && b.x0 <= a.x1 + 1 && a.y0 <= b.y1 + 1 && b.y0 <= a.y1 + 1) {
        boxes[i] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), count: a.count + b.count };
        boxes.splice(j, 1);
        merged = true;
        break outer;
      }
    }
  }
  return boxes
    .map((b) => ({ x: b.x0, y: b.y0, w: b.x1 - b.x0 + 1, h: b.y1 - b.y0 + 1, count: b.count }))
    .sort((p, q) => q.w * q.h - p.w * p.h);
}

/**
 * Compare two decoded images, aligned at the top left. A pixel differs when a channel differs by more than
 * `tolerance`; what lies outside the smaller image differs always. Returns the sizes, the counts, the mask
 * of the compared area (max width x max height) and the regions.
 */
export function compareImages(a, b, { tolerance = 0 } = {}) {
  const width = Math.max(a.width, b.width), height = Math.max(a.height, b.height);
  const mask = new Uint8Array(width * height);
  let diffCount = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let d;
    if (x >= a.width || y >= a.height || x >= b.width || y >= b.height) d = true;
    else {
      const i = (y * a.width + x) * 4, j = (y * b.width + x) * 4;
      d = false;
      for (let k = 0; k < 4; k++) if (Math.abs(a.data[i + k] - b.data[j + k]) > tolerance) { d = true; break; }
    }
    if (d) { mask[y * width + x] = 1; diffCount++; }
  }
  const total = width * height;
  return {
    sameSize: a.width === b.width && a.height === b.height,
    sizeA: [a.width, a.height], sizeB: [b.width, b.height],
    width, height, total, diffCount, mask,
    identical: diffCount === 0,
    regions: diffCount ? findRegions(mask, width, height) : [],
  };
}

const GRAY = [200, 200, 200, 255];
function crop(img, x, y, w, h) {
  const out = new Uint8Array(w * h * 4);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const sx = x + i, sy = y + j, o = (j * w + i) * 4;
    const inside = sx < img.width && sy < img.height;
    for (let k = 0; k < 4; k++) out[o + k] = inside ? img.data[(sy * img.width + sx) * 4 + k] : GRAY[k];
  }
  return out;
}

/** Old on the left, new on the right, a bar between them: { width, height, data }. */
export function sideBySide(a, b, r, gap = 6) {
  const width = r.w * 2 + gap;
  const data = new Uint8Array(width * r.h * 4);
  const left = crop(a, r.x, r.y, r.w, r.h), right = crop(b, r.x, r.y, r.w, r.h);
  for (let j = 0; j < r.h; j++) {
    for (let i = 0; i < r.w; i++) for (let k = 0; k < 4; k++) {
      data[(j * width + i) * 4 + k] = left[(j * r.w + i) * 4 + k];
      data[(j * width + r.w + gap + i) * 4 + k] = right[(j * r.w + i) * 4 + k];
    }
    for (let i = 0; i < gap; i++) {
      const o = (j * width + r.w + i) * 4;
      data[o] = 255; data[o + 1] = 0; data[o + 2] = 255; data[o + 3] = 255;
    }
  }
  return { width, height: r.h, data };
}

/** The new picture faded, the differing pixels in magenta; regions outlined. */
export function diffMap(b, cmp) {
  const { width, height, mask } = cmp;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4;
    if (mask[y * width + x]) { data[o] = 255; data[o + 1] = 0; data[o + 2] = 200; data[o + 3] = 255; continue; }
    const inside = x < b.width && y < b.height;
    for (let k = 0; k < 3; k++) data[o + k] = inside ? Math.round(b.data[(y * b.width + x) * 4 + k] * 0.25 + 255 * 0.75) : 235;
    data[o + 3] = 255;
  }
  for (const r of cmp.regions) {
    for (let i = r.x; i < r.x + r.w; i++) for (const y of [r.y, r.y + r.h - 1]) { const o = (y * width + i) * 4; data[o] = 0; data[o + 1] = 120; data[o + 2] = 255; }
    for (let j = r.y; j < r.y + r.h; j++) for (const x of [r.x, r.x + r.w - 1]) { const o = (j * width + x) * 4; data[o] = 0; data[o + 1] = 120; data[o + 2] = 255; }
  }
  return { width, height, data };
}

function main(argv) {
  const files = [];
  let out = null, tolerance = 0;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') out = argv[++i];
    else if (argv[i] === '--tolerance') tolerance = Number(argv[++i]);
    else files.push(argv[i]);
  }
  if (files.length !== 2 || !Number.isFinite(tolerance)) {
    console.error('usage: node web/pngdiff.mjs <a.png> <b.png> [--out <folder>] [--tolerance <0-255>]');
    return 2;
  }
  const a = decodePng(readFileSync(files[0])), b = decodePng(readFileSync(files[1]));
  const cmp = compareImages(a, b, { tolerance });
  console.log(`a (old): ${cmp.sizeA[0]}x${cmp.sizeA[1]}   b (new): ${cmp.sizeB[0]}x${cmp.sizeB[1]}`);
  if (!cmp.sameSize) console.log('SIZES DIFFER (尺寸不同): compared at the top left, what lies outside the smaller one counts as different');
  if (cmp.identical) { console.log('IDENTICAL'); return 0; }
  console.log(`DIFFERENT: ${cmp.diffCount} of ${cmp.total} pixels (${(cmp.diffCount / cmp.total * 100).toFixed(3)} %), tolerance ${tolerance}`);
  const list = cmp.regions.slice(0, 20);
  console.log(`${cmp.regions.length} region(s)${cmp.regions.length > 20 ? ', the 20 biggest:' : ':'}`);
  if (out) mkdirSync(out, { recursive: true });
  list.forEach((r, n) => {
    let line = `  ${n + 1}: x=${r.x} y=${r.y} w=${r.w} h=${r.h}  (${r.count} px)`;
    if (out) {
      const name = `region-${String(n + 1).padStart(2, '0')}-x${r.x}-y${r.y}-${r.w}x${r.h}.png`;
      writeFileSync(join(out, name), encodePng(sideBySide(a, b, r)));
      line += `  ${name}`;
    }
    console.log(line);
  });
  if (out) {
    writeFileSync(join(out, 'diff.png'), encodePng(diffMap(b, cmp)));
    console.log(`written to ${out} (region-*.png: old left, new right; diff.png: the whole picture)`);
  }
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)));
