import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LolApmApi } from '@shared/bridge';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined) }));

const record = {
  id: '20261222-201500-ahri',
  startedAt: '2026-12-22T12:00:00.000Z',
  perSecondActions: [3, 1],
  perSecondClicks: [1, 0],
  keyCounts: { Q: 2 },
  clicks: { left: 1, right: 1, middle: 0, other: 0 },
  game: { champion: 'Ahri' }
};

/** What the bridge asks the Rust side, with the stored match known to it */
function backend(answers: Record<string, unknown>): void {
  invoke.mockImplementation(async (cmd: string) => answers[cmd]);
}

let api: LolApmApi;
beforeEach(async () => {
  invoke.mockReset();
  vi.stubGlobal('window', {});
  vi.resetModules();
  await import('./tauri');
  api = window.lolapm;
});

describe('exports', () => {
  it('builds the CSV of a match and hands it over with a file name', async () => {
    backend({ matches_get: record, save_csv: true });
    expect(await api.exportMatchCsv(record.id, 'timeline')).toBe(true);
    expect(invoke).toHaveBeenLastCalledWith('save_csv', {
      fileName: `${record.id}-timeline.csv`,
      content: 'second,actions,clicks,rolling_apm60\n0,3,1,180\n1,1,0,120\n'
    });
    await api.exportMatchCsv(record.id, 'keys');
    expect(invoke).toHaveBeenLastCalledWith('save_csv', {
      fileName: `${record.id}-keys.csv`,
      content: 'key,count\nQ,2\nmouse_left,1\nmouse_right,1\nmouse_middle,0\n'
    });
  });

  it('exports the whole list', async () => {
    backend({ matches_list: [], save_csv: false });
    expect(await api.exportAllCsv()).toBe(false);
    const [cmd, args] = invoke.mock.lastCall as [string, { fileName: string; content: string }];
    expect(cmd).toBe('save_csv');
    expect(args.fileName).toMatch(/\.csv$/);
    expect(args.content).toMatch(/^id,started_at,/);
  });

  it('saves the share card under its usual name', async () => {
    backend({ matches_get: record, matches_save_share_card: true });
    expect(await api.saveShareCard(record.id, 'data:image/png;base64,AAAA')).toBe(true);
    expect(invoke).toHaveBeenLastCalledWith('matches_save_share_card', {
      id: record.id,
      fileName: 'juke-apm-ahri-2026-12-22.png',
      pngDataUrl: 'data:image/png;base64,AAAA'
    });
  });

  it('writes nothing for a match that is gone', async () => {
    backend({ matches_get: null });
    expect(await api.exportMatchCsv('x', 'keys')).toBe(false);
    expect(await api.saveShareCard('x', 'data:image/png;base64,AAAA')).toBe(false);
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(['matches_get', 'matches_get']);
  });
});
