/**
 * Paylaşım kartını canvas'a çizer ve PNG data URL döndürür.
 * Yalnızca metin ve düz şekiller: oyun ya da şampiyon görseli, logo yok.
 */
import { SHARE_CARD_HEIGHT, SHARE_CARD_WIDTH, type ShareCardData } from '@shared/shareCard';
import { locale, t } from '@shared/i18n';

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Inter', 'Helvetica Neue', Arial, sans-serif";
// styles.css ile aynı renkler
const C = {
  bg: '#18181a',
  text: '#f1f1f3',
  muted: '#a9a9af',
  line: 'rgba(255,255,255,0.14)',
  apm: '#f2c14b',
  win: '#62acff',
  lose: '#ff6f66'
};

/** Metni en fazla `maxW` genişliğe sığacak şekilde küçültür */
function fitFont(ctx: CanvasRenderingContext2D, text: string, weight: number, size: number, maxW: number): number {
  let s = size;
  ctx.font = `${weight} ${s}px ${FONT}`;
  while (s > 24 && ctx.measureText(text).width > maxW) {
    s -= 4;
    ctx.font = `${weight} ${s}px ${FONT}`;
  }
  return s;
}

function fmt(n: number): string {
  return n.toLocaleString(locale(), { maximumFractionDigits: 1 });
}

export function drawShareCard(ctx: CanvasRenderingContext2D, d: ShareCardData): void {
  const W = SHARE_CARD_WIDTH;
  const H = SHARE_CARD_HEIGHT;
  const P = 84; // kenar boşluğu
  const inner = W - P * 2;
  const text = (s: string, x: number, y: number, color: string, font: string, align: CanvasTextAlign = 'left') => {
    ctx.fillStyle = color;
    ctx.font = `${font} ${FONT}`;
    ctx.textAlign = align;
    ctx.fillText(s, x, y);
  };
  const rule = (y: number) => {
    ctx.fillStyle = C.line;
    ctx.fillRect(P, y, inner, 2);
  };

  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'alphabetic';

  // Şampiyon adı ve tarih
  const titleSize = fitFont(ctx, d.title, 600, 96, inner);
  text(d.title, P, 180, C.text, `600 ${titleSize}px`);

  // Sonuç, mod, süre, KDA
  const parts: { text: string; color: string }[] = [];
  if (d.result && d.resultLabel) parts.push({ text: d.resultLabel, color: d.result === 'Win' ? C.win : C.lose });
  if (d.mode) parts.push({ text: d.mode, color: C.muted });
  parts.push({ text: d.duration, color: C.muted });
  if (d.kda) parts.push({ text: d.kda, color: C.muted });
  let x = P;
  parts.forEach((p, i) => {
    if (i > 0) {
      text(' · ', x, 246, C.muted, '500 38px');
      x += ctx.measureText(' · ').width;
    }
    text(p.text, x, 246, p.color, '500 38px');
    x += ctx.measureText(p.text).width;
  });

  // Ana rakam: ortalama APM, sola yaslı ve kartın en büyük öğesi
  const apm = fmt(d.apmAvg);
  const apmSize = fitFont(ctx, apm, 600, 520, inner);
  text(apm, P - apmSize * 0.045, 800, C.apm, `600 ${apmSize}px`);
  text(t('card.avgApm'), P, 880, C.text, '500 44px');

  // Üç değer, aralarında kutu yok
  rule(960);
  const col = inner / 3;
  [
    { label: t('card.peakApm'), value: fmt(d.apmPeak) },
    { label: t('card.cpsAvg'), value: fmt(d.cpsAvg) },
    { label: t('card.cpsPeak'), value: fmt(d.cpsPeak) }
  ].forEach((v, i) => {
    const size = fitFont(ctx, v.value, 600, 96, col - 24);
    text(v.value, P + i * col, 1078, C.text, `600 ${size}px`);
    text(v.label, P + i * col, 1128, C.muted, '500 32px');
  });

  // Marka satırı
  rule(1196);
  text(d.brand, P, 1268, C.text, '600 38px');
  // Adres markanın yanında, daha sessiz: kartı gören kişi uygulamayı buradan bulur
  text(d.site, P + ctx.measureText(d.brand).width + 24, 1268, C.muted, '500 32px');
  text(d.date, W - P, 1268, C.muted, '500 32px', 'right');
}

/** Kartı çizer, PNG data URL döndürür */
export function renderShareCardPng(d: ShareCardData): string {
  const canvas = document.createElement('canvas');
  canvas.width = SHARE_CARD_WIDTH;
  canvas.height = SHARE_CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas desteklenmiyor');
  drawShareCard(ctx, d);
  return canvas.toDataURL('image/png');
}
