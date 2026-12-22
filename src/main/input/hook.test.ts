import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const trusted = vi.hoisted(() => ({ value: true, prompts: 0 }));
vi.mock('../log', () => ({ log: () => undefined }));
vi.mock('electron', () => ({
  systemPreferences: {
    isTrustedAccessibilityClient: (prompt: boolean) => {
      if (prompt) trusted.prompts++;
      return trusted.value;
    }
  }
}));

import { InputHook } from './hook';

function make(platform: NodeJS.Platform = 'darwin') {
  const native = Object.assign(new EventEmitter(), { start: vi.fn(), stop: vi.fn() });
  const hook = new InputHook({ platform, load: () => ({ uIOhook: native }) as never });
  const keys = vi.fn();
  hook.on('keydown', keys);
  return { hook, native, keys, press: () => native.emit('keydown', { keycode: 30 }) };
}

beforeEach(() => {
  trusted.value = true;
  trusted.prompts = 0;
});

describe('InputHook', () => {
  it('starts the native hook once across several matches', () => {
    const { hook, native, keys, press } = make();
    hook.start();
    press();
    hook.stop();
    press();
    expect(hook.getStatus()).toEqual({ state: 'stopped' });
    expect(keys).toHaveBeenCalledTimes(1);
    hook.start();
    press();
    expect(keys).toHaveBeenCalledTimes(2);
    expect(hook.getStatus()).toEqual({ state: 'running', eventsSeen: true });
    expect(native.start).toHaveBeenCalledTimes(1);
    expect(native.stop).not.toHaveBeenCalled();
  });

  it('does not enter the native start without the Accessibility permission, asks once, and starts after it is granted', () => {
    trusted.value = false;
    const { hook, native } = make();
    hook.start();
    hook.start();
    expect(native.start).not.toHaveBeenCalled();
    expect(trusted.prompts).toBe(1);
    expect(hook.getStatus()).toEqual({ state: 'no-permission', code: 'need-accessibility' });
    trusted.value = true;
    expect(hook.restart()).toEqual({ state: 'running', eventsSeen: false });
    expect(native.start).toHaveBeenCalledTimes(1);
  });

  it('restart cycles the native hook only when it has delivered nothing', () => {
    const { hook, native, press } = make();
    hook.start();
    hook.restart();
    expect(native.stop).toHaveBeenCalledTimes(1);
    expect(native.start).toHaveBeenCalledTimes(2);
    press();
    hook.restart();
    expect(native.stop).toHaveBeenCalledTimes(1);
    expect(native.start).toHaveBeenCalledTimes(2);
  });

  it('shutdown stops the native hook', () => {
    const { hook, native } = make('win32');
    hook.start();
    hook.shutdown();
    expect(native.stop).toHaveBeenCalledTimes(1);
    expect(hook.isRunning()).toBe(false);
  });

  it('reports a failed native start as an error', () => {
    const { hook, native } = make('win32');
    native.start.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(hook.start()).toEqual({ state: 'error', message: 'boom' });
    expect(hook.isRunning()).toBe(false);
  });
});
