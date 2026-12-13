// The mock's sample pictures: plain gradients made here, so the repository holds no image files. Each name
// keeps the size the checks were written against (two square, two 16:9), and each has its own colours.
const zlib = require('zlib');

const SIZES = {
  'lora_with.png': [1024, 1024],
  'lora_without.png': [1024, 1024],
  'l4_speedtest.png': [1200, 675],
  'lora_compare.png': [1200, 675],
};
const SAMPLES = Object.keys(SIZES);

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
/** The bytes of a sample picture by name, made on first use. */
function sampleBytes(name) {
  if (!made.has(name)) {
    const [w, h] = SIZES[name] || SIZES['lora_with.png'];
    made.set(name, png(w, h, Math.max(0, SAMPLES.indexOf(name))));
  }
  return made.get(name);
}

module.exports = { SAMPLES, sampleBytes };
