import React from 'react';
import { getLang, setLang } from '@shared/i18n';
import { createRoot } from 'react-dom/client';
import { Overlay } from './Overlay';
import './overlay.css';

async function boot() {
  if (!window.lolapm) await import('../mock');
  setLang((await window.lolapm.getSettings()).language);
  document.documentElement.lang = getLang();
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <Overlay />
    </React.StrictMode>
  );
}
void boot();
