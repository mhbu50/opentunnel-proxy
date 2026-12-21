// Generates the on/off toolbar icons as PNGs with no dependencies.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { crc32 } from './crc32.mjs';

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const SS = 4; // supersampling for anti-aliasing
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const [pr, pg, pb, pa] = pixel((x + (sx + .5) / SS) / size, (y + (sy + .5) / SS) / size);
        r += pr * pa; g += pg * pa; b += pb * pa; a += pa;
      }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = a ? r / a : 0; raw[o + 1] = a ? g / a : 0; raw[o + 2] = a ? b / a : 0;
      raw[o + 3] = Math.round((a / (SS * SS)) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Shield silhouette with a "tunnel" arch cut out.
function insideShield(x, y) {
  const cx = x - .5;
  if (y < .1 || y > .92) return false;
  if (y < .55) return Math.abs(cx) < .38 - (y < .2 ? (.2 - y) * .6 : 0);
  const t = (y - .55) / .37; // taper to point
  return Math.abs(cx) < .38 * Math.sqrt(1 - t * t);
}
function insideArch(x, y) {
  const cx = x - .5, top = .38, bottom = .66, w = .15;
  if (y > bottom || y < top - w) return false;
  if (y >= top) return Math.abs(cx) < w;
  return cx * cx + (y - top) ** 2 < w * w;
}

export function buildIcons(outDir) {
  mkdirSync(outDir, { recursive: true });
  const palettes = { on: [34, 197, 94], off: [100, 116, 139] };
  for (const [name, col] of Object.entries(palettes)) {
    for (const size of [16, 32, 48, 128]) {
      const img = png(size, (x, y) => {
        if (!insideShield(x, y)) return [0, 0, 0, 0];
        if (insideArch(x, y)) return [255, 255, 255, 1];
        const shade = 1 - y * .25;
        return [col[0] * shade, col[1] * shade, col[2] * shade, 1];
      });
      writeFileSync(`${outDir}/${name}-${size}.png`, img);
    }
  }
}
