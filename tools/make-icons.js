// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const N = 256;
const STOPS = [[0xff, 0xc9, 0x4a], [0xff, 0x6b, 0x4a], [0xd6, 0x33, 0x6c]];
const WHITE = [255, 255, 255], PINK = STOPS[2];
const FISH = [[34, 128], [[62, 82], [112, 80], [146, 124]], [[162, 100], [188, 72], [218, 70]], [[206, 104], [206, 152], [218, 186]], [[188, 184], [162, 156], [146, 132]], [[112, 176], [62, 174], [34, 128]]];
const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');

function outline([start, ...curves], steps = 24) {
  const points = [start];
  for (const [a, b, c] of curves) {
    const from = points.at(-1);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, u = 1 - t;
      points.push([0, 1].map((k) => u * u * u * from[k] + 3 * u * u * t * a[k] + 3 * u * t * t * b[k] + t * t * t * c[k]));
    }
  }
  return points;
}

const gradient = (x, y) => {
  const t = Math.min(Math.max((x + y - 16) / 480, 0), 1) * 2;
  const i = Math.min(Math.floor(t), 1);
  return STOPS[i].map((v, k) => v + (STOPS[i + 1][k] - v) * (t - i));
};

const SHAPES = [
  { t: 'rect', x: 8, y: 8, w: 240, h: 240, r: 58, c: gradient },
  { t: 'poly', p: outline(FISH), c: WHITE },
  { t: 'circle', cx: 76, cy: 118, r: 11, c: PINK },
];

const outlineData = ([start, ...curves]) => `M${start.join(' ')}` + curves.map((c) => `C${c.map((q) => q.join(' ')).join(' ')}`).join('') + 'Z';

const svg = () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${N} ${N}" width="${N}" height="${N}">
  <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">${STOPS.map((c, i) => `<stop offset="${i / 2}" stop-color="${hex(c)}"/>`).join('')}</linearGradient>
  <rect x="8" y="8" width="240" height="240" rx="58" fill="url(#g)"/>
  <path d="${outlineData(FISH)}" fill="${hex(WHITE)}"/>
  <circle cx="76" cy="118" r="11" fill="${hex(PINK)}"/>
</svg>
`;

function inside(s, x, y) {
  if (s.t === 'circle') return (x - s.cx) ** 2 + (y - s.cy) ** 2 <= s.r ** 2;
  if (s.t === 'ellipse') return ((x - s.cx) / s.rx) ** 2 + ((y - s.cy) / s.ry) ** 2 <= 1;
  if (s.t === 'rect') {
    if (x < s.x || y < s.y || x > s.x + s.w || y > s.y + s.h) return false;
    const dx = Math.max(s.x + s.r - x, x - (s.x + s.w - s.r), 0), dy = Math.max(s.y + s.r - y, y - (s.y + s.h - s.r), 0);
    return dx * dx + dy * dy <= s.r * s.r;
  }
  let c = false;
  for (let i = 0, j = s.p.length - 1; i < s.p.length; j = i++) {
    const [xi, yi] = s.p[i], [xj, yj] = s.p[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

const SS = 4;
function raster() {
  const rgba = Buffer.alloc(N * N * 4);
  for (let py = 0; py < N; py++) for (let px = 0; px < N; px++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const x = px + (sx + 0.5) / SS, y = py + (sy + 0.5) / SS;
      for (let k = SHAPES.length - 1; k >= 0; k--) if (inside(SHAPES[k], x, y)) {
        const c = typeof SHAPES[k].c === 'function' ? SHAPES[k].c(x, y) : SHAPES[k].c;
        r += c[0]; g += c[1]; b += c[2]; a++; break;
      }
    }
    const o = (py * N + px) * 4;
    if (a) { rgba[o] = Math.round(r / a); rgba[o + 1] = Math.round(g / a); rgba[o + 2] = Math.round(b / a); rgba[o + 3] = Math.round((255 * a) / (SS * SS)); }
  }
  return rgba;
}

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const v of buf) c = CRC[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const t = Buffer.from(type), len = Buffer.alloc(4), crc = Buffer.alloc(4);
  len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}
function png(rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((N * 4 + 1) * N);
  for (let y = 0; y < N; y++) rgba.copy(raw, y * (N * 4 + 1) + 1, y * N * 4, (y + 1) * N * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
function ico(pngBuf) {
  const head = Buffer.alloc(22);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4);
  head[6] = 0; head[7] = 0; head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12);
  head.writeUInt32LE(pngBuf.length, 14); head.writeUInt32LE(22, 18);
  return Buffer.concat([head, pngBuf]);
}

if (require.main === module) {
  const dir = path.join(__dirname, '..', 'build');
  fs.mkdirSync(dir, { recursive: true });
  const p = png(raster());
  fs.writeFileSync(path.join(dir, 'icon.svg'), svg());
  fs.writeFileSync(path.join(dir, 'icon.png'), p);
  fs.writeFileSync(path.join(dir, 'icon.ico'), ico(p));
  console.log('icons written to build/ (svg, png, ico)');
}
module.exports = { svg, raster, png, ico, N };
