import http from 'node:http';
import https from 'node:https';
import type { LcuCredentials } from './lockfile';

export interface LcuResponse {
  status: number;
  /** 2xx ve JSON gövde varsa ayrıştırılmış gövde; aksi halde null */
  body: unknown;
}

/**
 * LCU'dan okur. İstemci 404 vb. döndürürse hata atmaz, status ile döner; ağ hatasında reddeder.
 * Riot'un yerel sertifikası kendinden imzalı; doğrulama yalnızca 127.0.0.1'e giden bu istekte kapalı
 * (Live Client yoklamasıyla aynı yaklaşım), kimlik doğrulama lockfile şifresiyle yapılır.
 */
export function lcuGet(creds: LcuCredentials, path: string, timeoutMs = 2000): Promise<LcuResponse> {
  const url = `${creds.protocol}://127.0.0.1:${creds.port}${path}`;
  const auth = `Basic ${Buffer.from(`riot:${creds.password}`).toString('base64')}`;
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(hardTimer);
      fn();
    };
    const lib = creds.protocol === 'https' ? https : http;
    const req = lib.get(url, { rejectUnauthorized: false, timeout: timeoutMs, headers: { Authorization: auth, Accept: 'application/json' } }, (res) => {
      const status = res.statusCode ?? 0;
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('error', (e) => finish(() => reject(e)));
      res.on('aborted', () => finish(() => reject(new Error('aborted'))));
      res.on('close', () => finish(() => reject(new Error('closed before end'))));
      res.on('end', () => {
        if (status < 200 || status >= 300) {
          finish(() => resolve({ status, body: null }));
          return;
        }
        try {
          const text = Buffer.concat(chunks).toString('utf8');
          const parsed: unknown = text.trim() ? JSON.parse(text) : null;
          finish(() => resolve({ status, body: parsed }));
        } catch (e) {
          finish(() => reject(e instanceof Error ? e : new Error(String(e))));
        }
      });
    });
    const hardTimer = setTimeout(() => {
      req.destroy(new Error('hard timeout'));
      finish(() => reject(new Error('hard timeout')));
    }, timeoutMs * 2);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => finish(() => reject(e)));
  });
}
