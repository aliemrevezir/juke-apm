import React from 'react';
import { getLang, setLang } from '@shared/i18n';
import { createRoot } from 'react-dom/client';
import { installBridge } from './bridge';
import { App } from './App';
import './styles.css';

async function boot() {
  await installBridge();
  // İlk çizim doğru dilde olsun (sonra ayar değişince useLang günceller)
  setLang((await window.lolapm.getSettings()).language);
  document.documentElement.lang = getLang();
  // On macOS the window buttons sit on top of the sidebar
  if (navigator.userAgent.includes('Macintosh')) document.documentElement.classList.add('mac');
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}
void boot();
