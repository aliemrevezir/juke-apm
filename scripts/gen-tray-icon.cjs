// Tepsi simgesi üretir (16x16 ve 32x32 template PNG) ve src/main/trayIcon.ts'e base64 gömer. Bağımlılık yok.
const zlib = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, draw) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const a = draw(x / size, y / size) ? 255 : 0;
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = 0; raw[o + 1] = 0; raw[o + 2] = 0; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// Üç çubuklu "APM" grafiği: x aralıkları ve yükseklikler (0..1, alt kenardan)
const bars = [[0.08, 0.3, 0.45], [0.38, 0.6, 0.8], [0.68, 0.9, 0.6]];
const draw = (u, v) => bars.some(([x0, x1, h]) => u >= x0 && u < x1 && v >= 1 - h - 0.06 && v < 0.94);
const p16 = png(16, draw).toString('base64');
const p32 = png(32, draw).toString('base64');
const out = `// scripts/gen-tray-icon.cjs tarafından üretildi. Elle düzenleme.\nexport const TRAY_ICON_16 = '${p16}';\nexport const TRAY_ICON_32 = '${p32}';\n`;
fs.writeFileSync(path.join(__dirname, '..', 'src', 'main', 'trayIcon.ts'), out);
console.log('trayIcon.ts yazıldı', p16.length, p32.length);
