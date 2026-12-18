/**
 * Paylaşım kartını canvas'a çizer ve PNG data URL döndürür.
 * Yalnızca metin ve düz şekiller: oyun ya da şampiyon görseli, logo yok.
 */
import { SHARE_CARD_HEIGHT, SHARE_CARD_WIDTH, type ShareCardData } from '@shared/shareCard';
import { locale, t } from '@shared/i18n';

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Inter', 'Helvetica Neue', Arial, sans-serif";
const C = {
  bg0: '#0a0e16',
  bg1: '#131c2e',
  text: '#eef2f8',
  muted: '#8b96a8',
  line: '#243043',
  dot: '#4a5872',
  tile: 'rgba(255,255,255,0.045)',
  gold: '#f0c96a',
  blue: '#3fa0ff',
  win: '#3dd68c',
  lose: '#ff5d6c'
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

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fmt(n: number): string {
  return n.toLocaleString(locale(), { maximumFractionDigits: 1 });
}

export function drawShareCard(ctx: CanvasRenderingContext2D, d: ShareCardData): void {
  const W = SHARE_CARD_WIDTH;
  const H = SHARE_CARD_HEIGHT;
  const P = 84; // kenar boşluğu
  const inner = W - P * 2;

  // Arka plan: koyu degrade + altın tonlu ışık
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, C.bg1);
  bg.addColorStop(1, C.bg0);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W * 0.5, 520, 40, W * 0.5, 520, 620);
  glow.addColorStop(0, 'rgba(240,201,106,0.16)');
  glow.addColorStop(1, 'rgba(240,201,106,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  ctx.textBaseline = 'alphabetic';

  // Üst satır: etiket + tarih
  ctx.fillStyle = C.muted;
  ctx.font = `700 30px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.fillText(t('card.header'), P, 128);
  ctx.textAlign = 'right';
  ctx.font = `500 30px ${FONT}`;
  ctx.fillText(d.date, W - P, 128);

  // Başlık: şampiyon adı
  ctx.textAlign = 'left';
  ctx.fillStyle = C.text;
  fitFont(ctx, d.title, 800, 104, inner);
  ctx.fillText(d.title, P, 245);

  // Alt satır: sonuç · mod · süre · KDA
  const parts: { text: string; color: string }[] = [];
  if (d.result && d.resultLabel) parts.push({ text: d.resultLabel, color: d.result === 'Win' ? C.win : C.lose });
  if (d.mode) parts.push({ text: d.mode, color: C.muted });
  parts.push({ text: d.duration, color: C.muted });
  if (d.kda) parts.push({ text: `KDA ${d.kda}`, color: C.muted });
  ctx.font = `600 40px ${FONT}`;
  let x = P;
  parts.forEach((p, i) => {
    if (i > 0) {
      ctx.fillStyle = C.dot;
      ctx.fillText('  •  ', x, 315);
      x += ctx.measureText('  •  ').width;
    }
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, x, 315);
    x += ctx.measureText(p.text).width;
  });

  // Ana rakam: ortalama APM
  ctx.textAlign = 'center';
  ctx.fillStyle = C.muted;
  ctx.font = `700 36px ${FONT}`;
  ctx.fillText(t('card.avgApm'), W / 2, 455);
  ctx.fillStyle = C.gold;
  fitFont(ctx, fmt(d.apmAvg), 800, 330, inner);
  ctx.fillText(fmt(d.apmAvg), W / 2, 765);

  // Üç kutu: zirve APM, CPS ort., CPS zirve
  const tiles = [
    { label: t('card.peakApm'), value: fmt(d.apmPeak), color: C.gold },
    { label: t('card.cpsAvg'), value: fmt(d.cpsAvg), color: C.blue },
    { label: t('card.cpsPeak'), value: fmt(d.cpsPeak), color: C.blue }
  ];
  const gap = 24;
  const tw = (inner - gap * 2) / 3;
  const ty = 850;
  const th = 250;
  tiles.forEach((t, i) => {
    const tx = P + i * (tw + gap);
    roundRect(ctx, tx, ty, tw, th, 28);
    ctx.fillStyle = C.tile;
    ctx.fill();
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = C.muted;
    ctx.font = `700 28px ${FONT}`;
    ctx.fillText(t.label, tx + tw / 2, ty + 70);
    ctx.fillStyle = t.color;
    fitFont(ctx, t.value, 800, 124, tw - 40);
    ctx.fillText(t.value, tx + tw / 2, ty + 200);
  });

  // Marka satırı
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(P, H - 150);
  ctx.lineTo(W - P, H - 150);
  ctx.stroke();
  ctx.textAlign = 'left';
  ctx.fillStyle = C.gold;
  roundRect(ctx, P, H - 103, 18, 40, 5);
  ctx.fill();
  ctx.fillStyle = C.text;
  ctx.font = `800 40px ${FONT}`;
  ctx.fillText(d.brand, P + 34, H - 69);
  ctx.textAlign = 'right';
  ctx.fillStyle = C.muted;
  ctx.font = `500 30px ${FONT}`;
  ctx.fillText(t('card.tagline'), W - P, H - 71);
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
