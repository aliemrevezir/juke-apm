import { describe, expect, it } from 'vitest';
import { shouldStartHidden } from './startup';

describe('shouldStartHidden', () => {
  it('bayrak yoksa pencereyle başlar', () => {
    expect(shouldStartHidden(['/Applications/Juke APM.app/Contents/MacOS/Juke APM'])).toBe(false);
  });

  it('--hidden varsa gizli başlar', () => {
    expect(shouldStartHidden(['Juke APM', '--hidden'])).toBe(true);
  });

  it('benzer adlı bayrakları gizli saymaz', () => {
    expect(shouldStartHidden(['Juke APM', '--hidden-foo', '--not-hidden'])).toBe(false);
  });
});
