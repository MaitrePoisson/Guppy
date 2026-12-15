// Génère build/icon.svg, build/icon.png (256) et build/icon.ico (PNG 256 intégré) sans outil externe.
// Usage : node tools/make-icons.js — la même liste de formes sert au SVG et au rasteriseur.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const N = 256;
const BG = [0x1d, 0x20, 0x26], TEAL = [0x2d, 0xd4, 0xbf], DARK = [0x14, 0x16, 0x1a], FIN = [0x1a, 0x9e, 0x8f];
const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
// Formes dans l'ordre de dessin (la dernière est dessus).
const SHAPES = [
  { t: 'rect', x: 8, y: 8, w: 240, h: 240, r: 56, c: BG },
  { t: 'poly', p: [[170, 128], [226, 80], [212, 128], [226, 176]], c: TEAL }, // queue
  { t: 'poly', p: [[96, 90], [140, 56], [152, 94]], c: FIN }, // nageoire dorsale
  { t: 'ellipse', cx: 110, cy: 130, rx: 70, ry: 46, c: TEAL }, // corps
  { t: 'ellipse', cx: 118, cy: 160, rx: 22, ry: 11, c: FIN }, // nageoire ventrale
  { t: 'circle', cx: 74, cy: 120, r: 9, c: DARK }, // œil
  { t: 'circle', cx: 77, cy: 117, r: 3, c: [255, 255, 255] },
];

const svg = () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${N} ${N}" width="${N}" height="${N}">\n` + SHAPES.map((s) => {
  const f = `fill="${hex(s.c)}"`;
  if (s.t === 'rect') return `  <rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" rx="${s.r}" ${f}/>`;
  if (s.t === 'poly') return `  <polygon points="${s.p.map((q) => q.join(',')).join(' ')}" ${f}/>`;
  if (s.t === 'ellipse') return `  <ellipse cx="${s.cx}" cy="${s.cy}" rx="${s.rx}" ry="${s.ry}" ${f}/>`;
  return `  <circle cx="${s.cx}" cy="${s.cy}" r="${s.r}" ${f}/>`;
}).join('\n') + '\n</svg>\n';

function inside(s, x, y) {
  if (s.t === 'circle') return (x - s.cx) ** 2 + (y - s.cy) ** 2 <= s.r ** 2;
  if (s.t === 'ellipse') return ((x - s.cx) / s.rx) ** 2 + ((y - s.cy) / s.ry) ** 2 <= 1;
  if (s.t === 'rect') {
    if (x < s.x || y < s.y || x > s.x + s.w || y > s.y + s.h) return false;
    const dx = Math.max(s.x + s.r - x, x - (s.x + s.w - s.r), 0), dy = Math.max(s.y + s.r - y, y - (s.y + s.h - s.r), 0);
    return dx * dx + dy * dy <= s.r * s.r;
  }
  let c = false; // polygone : règle pair-impair
  for (let i = 0, j = s.p.length - 1; i < s.p.length; j = i++) {
    const [xi, yi] = s.p[i], [xj, yj] = s.p[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

const SS = 4; // sur-échantillonnage SS×SS par pixel
function raster() {
  const rgba = Buffer.alloc(N * N * 4);
  for (let py = 0; py < N; py++) for (let px = 0; px < N; px++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const x = px + (sx + 0.5) / SS, y = py + (sy + 0.5) / SS;
      for (let k = SHAPES.length - 1; k >= 0; k--) if (inside(SHAPES[k], x, y)) { r += SHAPES[k].c[0]; g += SHAPES[k].c[1]; b += SHAPES[k].c[2]; a++; break; }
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
  ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 6; // 8 bits, RGBA
  const raw = Buffer.alloc((N * 4 + 1) * N); // filtre 0 devant chaque ligne
  for (let y = 0; y < N; y++) rgba.copy(raw, y * (N * 4 + 1) + 1, y * N * 4, (y + 1) * N * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
function ico(pngBuf) { // ICONDIR + une entrée 256×256 (octet 0 = 256) contenant le PNG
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
  console.log('icônes écrites dans build/ (svg, png, ico)');
}
module.exports = { svg, raster, png, ico, N };
