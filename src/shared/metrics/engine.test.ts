import { describe, expect, it } from 'vitest';
import { MetricsEngine, toMatchRecord } from './engine';
import codes from '../keycodes.json';

const K = codes as Record<string, number>;
const T0 = 1_700_000_000_000;

function pressKey(e: MetricsEngine, code: number, t: number) {
  e.keyDown(code, t);
  e.keyUp(code);
}

describe('MetricsEngine', () => {
  it('kayıt yokken bile kayan pencere APM/CPS verir', () => {
    const e = new MetricsEngine();
    for (let i = 0; i < 30; i++) pressKey(e, K.Q, T0 + i * 1000); // 30 sn boyunca saniyede 1 tuş
    for (let i = 0; i < 10; i++) e.mouseDown(1, T0 + 29_000 + i * 100); // son saniyede 10 tık
    const s = e.tick(T0 + 29_950);
    expect(s.recording).toBe(false);
    expect(s.apm60).toBe(40); // 30 tuş + 10 tık
    expect(s.cps1).toBe(10);
    expect(s.totalActions).toBe(0); // kayıt yok, toplam birikmez
  });

  it('60 sn boyunca 2 aksiyon/sn → apm60 = 120, ortalama 120', () => {
    const e = new MetricsEngine();
    e.startSession(T0, 'manual');
    for (let i = 0; i < 120; i++) pressKey(e, K.W, T0 + i * 500);
    const s = e.tick(T0 + 59_999); // pencere (now-60s, now]: T0 dahil olsun
    expect(s.apm60).toBe(120);
    expect(s.apmAvg).toBe(120);
    expect(s.apm10).toBe(120);
    expect(s.elapsedSec).toBe(59);
  });

  it('otomatik tekrar (keyup olmadan ikinci keydown) sayılmaz', () => {
    const e = new MetricsEngine();
    e.startSession(T0, 'manual');
    expect(e.keyDown(K.E, T0)).toBe(true);
    expect(e.keyDown(K.E, T0 + 30)).toBe(false);
    expect(e.keyDown(K.E, T0 + 60)).toBe(false);
    e.keyUp(K.E);
    expect(e.keyDown(K.E, T0 + 500)).toBe(true);
    expect(e.tick(T0 + 1000).totalActions).toBe(2);
  });

  it('değiştirici tuşlar varsayılan olarak sayılmaz, ayarla açılır', () => {
    const e = new MetricsEngine();
    e.startSession(T0, 'manual');
    pressKey(e, K.Shift, T0);
    pressKey(e, K.Q, T0 + 10);
    expect(e.tick(T0 + 100).totalActions).toBe(1);
    e.setOptions({ countModifiers: true });
    pressKey(e, K.Shift, T0 + 200);
    expect(e.tick(T0 + 300).totalActions).toBe(2);
  });

  it('CPS: saniyede 8 tık → cps1 = 8, zirve tutulur, sağ/sol ayrımı', () => {
    const e = new MetricsEngine();
    e.startSession(T0, 'auto');
    for (let i = 0; i < 8; i++) e.mouseDown(2, T0 + 5_000 + i * 100);
    e.mouseDown(1, T0 + 5_950);
    const s = e.tick(T0 + 5_990);
    expect(s.cps1).toBe(9);
    expect(s.cpsPeak1).toBe(9);
    expect(s.clicks.right).toBe(8);
    expect(s.clicks.left).toBe(1);
    const later = e.tick(T0 + 20_000);
    expect(later.cps1).toBe(0);
    expect(later.cpsPeak1).toBe(9);
  });

  it('oturum kapanınca saniyelik bucket ve tuş sayıları doğru', () => {
    const e = new MetricsEngine();
    e.startSession(T0, 'auto');
    pressKey(e, K.Q, T0 + 100);
    pressKey(e, K.Q, T0 + 900);
    pressKey(e, K.R, T0 + 2_500);
    e.mouseDown(2, T0 + 2_600);
    e.mouseDown(2, T0 + 4_100);
    const r = e.stopSession(T0 + 5_000);
    expect(r.durationSec).toBe(5);
    expect(r.perSecondActions).toEqual([2, 0, 2, 0, 1]);
    expect(r.perSecondClicks).toEqual([0, 0, 1, 0, 1]);
    expect(r.keyCounts).toEqual({ Q: 2, R: 1 });
    expect(r.totals).toEqual({ actions: 5, keys: 3, clicks: 2, effective: 5 });
    expect(r.apm.avg).toBe(60); // 5 aksiyon / 5 sn
    expect(r.cps.avg).toBe(0.4);
    expect(e.isRecording()).toBe(false);
  });

  it('oturum bitiminden sonra önceki veriler sızmaz', () => {
    const e = new MetricsEngine();
    e.startSession(T0, 'manual');
    pressKey(e, K.Q, T0 + 100);
    e.stopSession(T0 + 1000);
    e.startSession(T0 + 5000, 'manual');
    const r = e.stopSession(T0 + 6000);
    expect(r.totals.actions).toBe(0);
    expect(r.keyCounts).toEqual({});
  });

  it('EAPM: aynı girişin 100 ms içindeki tekrarı etkili sayılmaz, farklı giriş sayılır', () => {
    const e = new MetricsEngine();
    e.startSession(T0, 'manual');
    for (let i = 0; i < 10; i++) e.mouseDown(2, T0 + i * 50); // sağ tık spam: 10 tık, 1 etkili
    pressKey(e, K.Q, T0 + 600);
    pressKey(e, K.Q, T0 + 650); // 50 ms sonra aynı tuş: etkisiz
    pressKey(e, K.W, T0 + 700); // farklı tuş: etkili
    pressKey(e, K.W, T0 + 900); // 200 ms sonra: etkili
    const s = e.tick(T0 + 1000);
    expect(s.apm60).toBe(14);
    expect(s.eapm60).toBe(4);
    const r = e.stopSession(T0 + 60_000);
    expect(r.totals.effective).toBe(4);
    expect(r.apm.effAvg).toBe(4);
    expect(r.apm.effPeak60).toBe(4);
  });

  it('toMatchRecord kararlı id ve ISO zaman üretir', () => {
    const e = new MetricsEngine();
    e.startSession(T0, 'auto');
    const rec = toMatchRecord(e.stopSession(T0 + 90_000), 'auto', null, '0.1.0', 12.5);
    expect(rec.id).toMatch(/^2023-11-14T22-13-20-000Z-auto$/);
    expect(rec.gameTimeAtStart).toBe(12.5);
    expect(rec.durationSec).toBe(90);
    expect(rec.startedAt).toBe('2023-11-14T22:13:20.000Z');
  });
});
