// Tanı aracı: global klavye/fare dinleme izni var mı, olaylar geliyor mu?
// Kullanım: npx electron scripts/hook-doctor.cjs
const { app, systemPreferences } = require('electron');
const { uIOhook } = require('uiohook-napi');
app.whenReady().then(() => {
  let n = 0;
  if (process.platform === 'darwin') {
    console.log('accessibility trusted =', systemPreferences.isTrustedAccessibilityClient(true));
  }
  uIOhook.on('keydown', (e) => { n++; console.log('keydown', e.keycode); });
  uIOhook.on('mousedown', (e) => { n++; console.log('mousedown button', e.button); });
  try {
    uIOhook.start();
  } catch (err) {
    console.log('HOOK BAŞLATILAMADI:', err.message);
    console.log('Çözüm: Sistem Ayarları › Gizlilik ve Güvenlik › Erişilebilirlik listesinde Electron / Juke APM açık olmalı.');
    app.exit(1);
    return;
  }
  console.log('hook started, 8 saniye dinliyorum...');
  setTimeout(() => { uIOhook.stop(); console.log('toplam olay:', n); app.quit(); }, 8000);
});
