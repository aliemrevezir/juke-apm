import React, { useEffect, useState } from 'react';
import type { UpdateStatus } from '@shared/update';
import { t } from '@shared/i18n';

/** Ana süreçteki güncelleme denetiminin son durumu (null: henüz okunmadı) */
export function useUpdateStatus(): UpdateStatus | null {
  const [s, setS] = useState<UpdateStatus | null>(null);
  useEffect(() => {
    void window.lolapm.getUpdateStatus().then(setS);
    return window.lolapm.onUpdateStatus(setS);
  }, []);
  return s;
}

/** Bu oturumda "Sonra" denen sürüm: aynı sürüm için bant bir daha çıkmaz, daha yenisi çıkarsa çıkar */
let dismissedVersion: string | null = null;

export function UpdateBanner({ status }: { status: UpdateStatus | null }) {
  const [dismissed, setDismissed] = useState<string | null>(dismissedVersion);
  const [downloading, setDownloading] = useState(false);
  if (!status || status.state !== 'available' || dismissed === status.latest.version) return null;
  const { latest, current } = status;
  const isWin = navigator.userAgent.includes('Windows');
  return (
    <div className="banner update" role="status">
      <div className="update-text">
        <strong>{t('update.bannerTitle', { version: latest.version })}</strong>
        <p>{downloading ? t(isWin ? 'update.howWin' : 'update.howMac') : latest.notes || t('update.bannerBody', { current })}</p>
      </div>
      <div className="row">
        <button
          className="btn sm primary"
          onClick={() => {
            setDownloading(true);
            void window.lolapm.downloadUpdate();
          }}
        >
          {t('update.download')}
        </button>
        <button className="btn sm" onClick={() => void window.lolapm.openUpdateNotes()}>
          {t('update.whatsNew')}
        </button>
        <button
          className="btn sm ghost"
          onClick={() => {
            dismissedVersion = latest.version;
            setDismissed(latest.version);
          }}
        >
          {t('update.later')}
        </button>
      </div>
    </div>
  );
}

/** Ayarlar › Hakkında satırının açıklaması */
export function updateStatusText(s: UpdateStatus | null): string {
  switch (s?.state) {
    case 'checking':
      return t('update.checking');
    case 'up-to-date':
      return t('update.upToDate', { version: s.current });
    case 'available':
      return t('update.availableShort', { version: s.latest.version });
    case 'error':
      return t('update.error');
    default:
      return t('update.idle');
  }
}
