// Uygulama simgesi: koyu yuvarlak kare üzerinde altın üç çubuk. build/icon.iconset → build/icon.icns (iconutil) ve build/icon.png
const zlib = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

function crc32(buf) { let c, crc = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'ascii'), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); }

// Sahne: u,v ∈ [0,1]. Döndürülen [r,g,b,a]
const BG = [17, 22, 31]; const BG2 = [36, 48, 67]; const GOLD = [200, 155, 60]; const GOLD2 = [240, 201, 106];
function sample(u, v) {
  // macOS simge ızgarası: içerik %80, yuvarlak köşe ~%22
  const m = 0.1, r = 0.2;
  const x = (u - m) / (1 - 2 * m), y = (v - m) / (1 - 2 * m);
  if (x < 0 || x > 1 || y < 0 || y > 1) return [0, 0, 0, 0];
  const cx = Math.min(Math.max(x, r), 1 - r), cy = Math.min(Math.max(y, r), 1 - r);
  if (Math.hypot(x - cx, y - cy) > r) return [0, 0, 0, 0];
  // arka plan: yukarıdan aşağı hafif gradyan
  const t = y; let col = BG.map((c, i) => c * (1 - t) + BG2[i] * t * 0.6);
  const bars = [[0.17, 0.37, 0.40], [0.40, 0.60, 0.72], [0.63, 0.83, 0.55]];
  for (const [x0, x1, h] of bars) {
    const top = 0.84 - h, bot = 0.84;
    if (x >= x0 && x < x1 && y >= top && y < bot) {
      // çubuk içinde köşe yuvarlama
      const br = 0.03; const bx = Math.min(Math.max(x, x0 + br), x1 - br), by = Math.min(Math.max(y, top + br), bot - br);
      if (Math.hypot(x - bx, y - by) <= br) { const k = (y - top) / h; col = GOLD2.map((c, i) => c * (1 - k) + GOLD[i] * k); }
    }
  }
  return [col[0], col[1], col[2], 255];
}
function png(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size); const ss = 4;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let acc = [0, 0, 0, 0];
      for (let i = 0; i < ss; i++) for (let j = 0; j < ss; j++) { const p = sample((x + (i + 0.5) / ss) / size, (y + (j + 0.5) / ss) / size); for (let k = 0; k < 3; k++) acc[k] += p[k] * p[3]; acc[3] += p[3]; }
      const o = y * (size * 4 + 1) + 1 + x * 4; const a = acc[3] / (ss * ss);
      raw[o] = a ? Math.round(acc[0] / acc[3]) : 0; raw[o + 1] = a ? Math.round(acc[1] / acc[3]) : 0; raw[o + 2] = a ? Math.round(acc[2] / acc[3]) : 0; raw[o + 3] = Math.round(a);
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const out = path.join(__dirname, '..', 'build');
const iconset = path.join(out, 'icon.iconset');
fs.mkdirSync(iconset, { recursive: true });
for (const [name, size] of [['16x16', 16], ['16x16@2x', 32], ['32x32', 32], ['32x32@2x', 64], ['128x128', 128], ['128x128@2x', 256], ['256x256', 256], ['256x256@2x', 512], ['512x512', 512], ['512x512@2x', 1024]]) {
  fs.writeFileSync(path.join(iconset, `icon_${name}.png`), png(size));
}
fs.writeFileSync(path.join(out, 'icon.png'), png(512));
execSync(`iconutil -c icns "${iconset}" -o "${path.join(out, 'icon.icns')}"`);
console.log('build/icon.icns ve build/icon.png yazıldı');
