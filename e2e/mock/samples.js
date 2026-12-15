// The mock's sample pictures, from one of two sources:
// - by default plain gradients made here, so the repository holds no image files. Each name keeps the size the
//   checks were written against (two square, two 16:9), and each has its own colours.
// - MOCK_SAMPLES_DIR=<folder> (README screenshots, MOCK_SHOWCASE=1): the PNG/JPEG files that <folder>/samples.json
//   lists as { "pictures": [ { "file", "prompt", "aspect" } ] }, in its order. The gradients stay available by name.
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const SIZES = {
  'lora_with.png': [1024, 1024],
  'lora_without.png': [1024, 1024],
  'l4_speedtest.png': [1200, 675],
  'lora_compare.png': [1200, 675],
};
const GRADIENTS = Object.keys(SIZES);

/** The size of a PNG (its IHDR) or a JPEG (its first SOF0/SOF1/SOF2 marker); null when the bytes say neither. */
function sizeOfBytes(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.toString('latin1', 12, 16) === 'IHDR') return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), type: 'image/png' };
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i += 1; continue; }
      const mk = buf[i + 1];
      if (mk === 0xff) { i += 1; continue; }
      if (mk === 0xc0 || mk === 0xc1 || mk === 0xc2) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5), type: 'image/jpeg' };
      if (mk === 0xd8 || mk === 0x01 || (mk >= 0xd0 && mk <= 0xd7)) { i += 2; continue; }
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  return null;
}

// the folder's pictures: name -> { bytes, width, height, type }; notes: the valid entries of samples.json
const files = new Map();
const sampleNotes = [];
const dir = process.env.MOCK_SAMPLES_DIR;
if (dir) {
  let list = [];
  try { list = JSON.parse(fs.readFileSync(path.join(dir, 'samples.json'), 'utf8')).pictures || []; } catch (e) { console.error(`samples: cannot read ${path.join(dir, 'samples.json')}: ${e.message}`); }
  (Array.isArray(list) ? list : []).forEach((e) => {
    const file = e && typeof e.file === 'string' ? e.file : '';
    let sz = null;
    let bytes = null;
    if (file && !files.has(file)) { try { bytes = fs.readFileSync(path.join(dir, file)); sz = sizeOfBytes(bytes); } catch (_) { bytes = null; } }
    if (!sz) { console.error(`samples: skipped ${file || JSON.stringify(e)} (missing, or not a PNG or JPEG)`); return; }
    files.set(file, { bytes, ...sz });
    sampleNotes.push({ file, prompt: typeof e.prompt === 'string' ? e.prompt : '', aspect: typeof e.aspect === 'string' ? e.aspect : '' });
  });
}
const fromFolder = sampleNotes.length > 0;
const SAMPLES = fromFolder ? sampleNotes.map((n) => n.file) : GRADIENTS.slice();

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
};

/** An 8-bit RGB PNG of w x h: a diagonal gradient, its colours shifted by `k`. */
function png(w, h, k) {
  const stride = w * 3 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const row = y * stride; // filter byte 0: none
    for (let x = 0; x < w; x++) {
      const i = row + 1 + x * 3;
      raw[i] = (Math.round((255 * x) / w) + 70 * k) & 255;
      raw[i + 1] = (Math.round((255 * y) / h) + 110 * k) & 255;
      raw[i + 2] = (Math.round((255 * (x + h - y)) / (w + h)) + 150 * k) & 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const made = new Map();
/** The bytes of a sample picture by name: a file of the folder when it is listed there, else a gradient made on first use. */
function sampleBytes(name) {
  if (files.has(name)) return files.get(name).bytes;
  if (!made.has(name)) {
    const [w, h] = SIZES[name] || SIZES['lora_with.png'];
    made.set(name, png(w, h, Math.max(0, GRADIENTS.indexOf(name))));
  }
  return made.get(name);
}
/** { width, height } of a sample picture. */
function sampleSize(name) {
  if (files.has(name)) { const f = files.get(name); return { width: f.width, height: f.height }; }
  const b = sampleBytes(name);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}
/** 'image/png' or 'image/jpeg'. */
const sampleType = (name) => (files.has(name) ? files.get(name).type : 'image/png');

module.exports = { SAMPLES, sampleBytes, sampleSize, sampleType, sampleNotes, fromFolder };
