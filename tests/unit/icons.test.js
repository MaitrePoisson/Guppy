const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { svg, raster, png, ico, N } = require('../../tools/make-icons');

test('icônes : PNG valide (signature, IHDR, pixels poisson), ICO et SVG cohérents', () => {
  const p = png(raster());
  assert.deepStrictEqual([...p.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.strictEqual(p.readUInt32BE(16), N);
  // Décompression de l'IDAT : coin transparent, centre du corps teal (#2dd4bf)
  const idatLen = p.readUInt32BE(33);
  const raw = zlib.inflateSync(p.subarray(41, 41 + idatLen));
  const px = (x, y) => [...raw.subarray(y * (N * 4 + 1) + 1 + x * 4, y * (N * 4 + 1) + 1 + x * 4 + 4)];
  assert.strictEqual(px(0, 0)[3], 0);
  assert.deepStrictEqual(px(110, 130), [0x2d, 0xd4, 0xbf, 255]);
  const i = ico(p);
  assert.strictEqual(i.readUInt16LE(2), 1);
  assert.strictEqual(i.readUInt32BE(22), 0x89504e47);
  assert.match(svg(), /<svg[\s\S]*<ellipse[\s\S]*<\/svg>/);
  // Les fichiers livrés sont ceux du script (régénérer avec node tools/make-icons.js)
  assert.deepStrictEqual(fs.readFileSync(path.join(__dirname, '..', '..', 'build', 'icon.png')), p);
});
