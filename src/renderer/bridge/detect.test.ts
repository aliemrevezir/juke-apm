import { describe, expect, it } from 'vitest';
import { detectBridge } from './detect';

describe('detectBridge', () => {
  it('uses the Electron preload when window.lolapm exists', () => {
    expect(detectBridge({ lolapm: {} })).toBe('electron');
  });

  it('prefers Tauri when the Tauri internals are present', () => {
    expect(detectBridge({ __TAURI_INTERNALS__: {}, lolapm: {} })).toBe('tauri');
    expect(detectBridge({ __TAURI_INTERNALS__: {} })).toBe('tauri');
  });

  it('falls back to the mock in a plain browser', () => {
    expect(detectBridge({})).toBe('mock');
  });
});
