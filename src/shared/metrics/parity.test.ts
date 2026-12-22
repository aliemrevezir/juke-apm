/// <reference types="node" />
/**
 * Parity fixtures for the Rust twin of the metrics engine (src-tauri/src/engine.rs).
 *
 * Synthetic input streams run through the TypeScript engine, `toMatchRecord` and `toSummary`; inputs and
 * outputs are written to src-tauri/tests/fixtures/engine-parity.json, which `cargo test` replays.
 * This test fails when the committed file differs from what the TypeScript code produces now.
 * After an intentional engine change: `UPDATE_PARITY=1 npm test`, then change the Rust code until
 * `cargo test` passes, and explain the change in the commit. No real user data goes into the fixtures.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import codes from '../keycodes.json';
import { isModifier, keyLabel } from '../keymap';
import type { GameInfo } from '../types';
import { MetricsEngine, toMatchRecord } from './engine';
import { toSummary } from './summarize';

const FIXTURE = resolve(__dirname, '../../../src-tauri/tests/fixtures/engine-parity.json');

type Op =
  | { op: 'key'; code: number; t: number }
  | { op: 'keyup'; code: number }
  | { op: 'mouse'; button: number; t: number }
  | { op: 'release' }
  | { op: 'options'; countModifiers: boolean }
  | { op: 'tick'; t: number }
  | { op: 'start'; t: number; source: 'auto' | 'manual' }
  | { op: 'stop'; t: number; game?: GameInfo | null; gameTimeAtStart?: number | null };

interface Case {
  name: string;
  countModifiers: boolean;
  ops: Op[];
}

/** Small deterministic PRNG (mulberry32), so the streams never change between runs. */
function prng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

const K = codes as Record<string, number>;
const GAME_KEYS = ['Q', 'W', 'E', 'R', 'D', 'F', '1', '4', 'Space', 'Tab', 'B', 'P'].map((k) => K[k]);
const MODIFIERS = [K.Shift, K.Ctrl, K.Alt];

/** A burst of play: keys held for a short time, clicks, ticks every 250 ms. */
function play(rand: () => number, from: number, to: number, opts: { mods?: boolean; spam?: boolean } = {}): Op[] {
  const ops: Op[] = [];
  let nextTick = from + 250;
  for (let t = from; t < to; ) {
    while (nextTick <= t) {
      ops.push({ op: 'tick', t: nextTick });
      nextTick += 250;
    }
    const r = rand();
    if (r < 0.45) {
      const code = opts.mods && rand() < 0.15 ? MODIFIERS[Math.floor(rand() * MODIFIERS.length)] : GAME_KEYS[Math.floor(rand() * GAME_KEYS.length)];
      ops.push({ op: 'key', code, t });
      // sometimes auto-repeat before the release
      if (rand() < 0.1) ops.push({ op: 'key', code, t: t + 30 });
      ops.push({ op: 'keyup', code });
    } else if (r < 0.9) {
      const button = rand() < 0.7 ? 2 : rand() < 0.8 ? 1 : rand() < 0.5 ? 3 : 4;
      ops.push({ op: 'mouse', button, t });
      if (opts.spam && rand() < 0.3) ops.push({ op: 'mouse', button, t: t + 40 });
    } else {
      t += Math.floor(rand() * 2_500); // short pause
    }
    t += 20 + Math.floor(rand() * 380);
  }
  while (nextTick <= to) {
    ops.push({ op: 'tick', t: nextTick });
    nextTick += 250;
  }
  return ops;
}

const T0 = 1_797_640_000_000;

const game: GameInfo = {
  gameMode: 'CLASSIC',
  mapName: 'Map11',
  gameTime: 312.5,
  riotId: 'Parity#TEST',
  champion: 'TestChampion',
  team: 'ORDER',
  level: 11,
  kills: 4,
  deaths: 2,
  assists: 7,
  creepScore: 120,
  result: 'Win',
  players: [],
  events: [{ kind: 'kill', t: 400 } as unknown as GameInfo['events'][number]]
};

function cases(): Case[] {
  return [
    {
      name: 'manual session, two minutes of mixed input',
      countModifiers: false,
      ops: [{ op: 'start', t: T0, source: 'manual' }, ...play(prng(1), T0, T0 + 120_000), { op: 'stop', t: T0 + 120_000 }]
    },
    {
      name: 'preview before recording, then an auto session with game info',
      countModifiers: false,
      ops: [
        ...play(prng(2), T0, T0 + 20_000),
        { op: 'start', t: T0 + 20_250, source: 'auto' },
        ...play(prng(3), T0 + 20_250, T0 + 95_000, { spam: true }),
        { op: 'stop', t: T0 + 95_123, game, gameTimeAtStart: 300.25 }
      ]
    },
    {
      name: 'modifiers counted, then not counted; held keys released',
      countModifiers: true,
      ops: [
        { op: 'start', t: T0, source: 'manual' },
        ...play(prng(4), T0, T0 + 40_000, { mods: true }),
        { op: 'key', code: K.Q, t: T0 + 40_010 },
        { op: 'release' },
        { op: 'key', code: K.Q, t: T0 + 40_020 },
        { op: 'options', countModifiers: false },
        ...play(prng(5), T0 + 40_100, T0 + 70_000, { mods: true }),
        { op: 'stop', t: T0 + 70_000 }
      ]
    },
    {
      name: 'end moved back before the last input (buckets trimmed)',
      countModifiers: false,
      ops: [{ op: 'start', t: T0, source: 'auto' }, ...play(prng(6), T0, T0 + 30_000), { op: 'stop', t: T0 + 12_345, game: { ...game, result: null, champion: '' } }]
    },
    {
      name: 'empty and zero-length sessions',
      countModifiers: false,
      ops: [
        { op: 'start', t: T0, source: 'manual' },
        { op: 'stop', t: T0 },
        { op: 'start', t: T0 + 1_000, source: 'manual' },
        { op: 'tick', t: T0 + 1_250 },
        { op: 'stop', t: T0 + 1_400 }
      ]
    }
  ];
}

function run(c: Case): unknown[] {
  const e = new MetricsEngine({ countModifiers: c.countModifiers });
  let source: 'auto' | 'manual' = 'manual';
  const out: unknown[] = [];
  for (const op of c.ops) {
    switch (op.op) {
      case 'key':
        out.push(e.keyDown(op.code, op.t));
        break;
      case 'keyup':
        e.keyUp(op.code);
        break;
      case 'mouse':
        e.mouseDown(op.button, op.t);
        break;
      case 'release':
        e.releaseAllKeys();
        break;
      case 'options':
        e.setOptions({ countModifiers: op.countModifiers });
        break;
      case 'tick':
        out.push(e.tick(op.t));
        break;
      case 'start':
        source = op.source;
        e.startSession(op.t, op.source);
        break;
      case 'stop': {
        const result = e.stopSession(op.t);
        const record = toMatchRecord(result, source, op.game ?? null, '0.0.0-parity', op.gameTimeAtStart ?? null);
        out.push({ result, record, summary: toSummary(record) });
        break;
      }
    }
  }
  return out;
}

function keyLabels(): Record<string, { label: string; modifier: boolean }> {
  const all = new Set<number>([...Object.values(K), 0, 9999, 65535]);
  return Object.fromEntries([...all].sort((a, b) => a - b).map((c) => [String(c), { label: keyLabel(c), modifier: isModifier(c) }]));
}

/** Stored records as older app versions wrote them (missing effAvg, empty champion, no game). */
function summaries(): { record: unknown; summary: unknown }[] {
  const e = new MetricsEngine();
  e.startSession(T0, 'manual');
  e.mouseDown(1, T0 + 500);
  const base = toMatchRecord(e.stopSession(T0 + 2_000), 'manual', null, '0.1.0', null);
  const old = { ...base, apm: { avg: 50.5, peak60: 80, peak10: 120 } } as unknown as Parameters<typeof toSummary>[0];
  const withGame = { ...base, game: { ...game, champion: '', result: 'Lose' as const, kills: 1.5 } };
  return [base, old, withGame].map((record) => ({ record, summary: toSummary(record) }));
}

function build(): string {
  const doc = {
    note: 'Generated by src/shared/metrics/parity.test.ts from the TypeScript engine. Do not edit by hand.',
    keyLabels: keyLabels(),
    cases: cases().map((c) => ({ ...c, outputs: run(c) })),
    summaries: summaries()
  };
  return JSON.stringify(doc) + "\n";
}

describe('Rust engine parity fixtures', () => {
  it('match what the TypeScript engine produces', () => {
    const fresh = build();
    if (process.env.UPDATE_PARITY === '1') writeFileSync(FIXTURE, fresh);
    const committed = readFileSync(FIXTURE, 'utf8');
    expect(committed === fresh, 'engine-parity.json is stale: run UPDATE_PARITY=1 npm test, then cargo test').toBe(true);
  });
});
