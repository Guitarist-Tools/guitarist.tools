import { afterEach, describe, expect, it } from 'vitest';
import { getPreferredScrollBehavior } from './scrollBehavior';

describe('getPreferredScrollBehavior', () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    globalThis.window = originalWindow;
  });

  it('returns "auto" when prefers-reduced-motion: reduce matches', () => {
    globalThis.window = {
      matchMedia: (query: string) => ({
        matches: query.includes('prefers-reduced-motion: reduce'),
      }),
    } as unknown as Window & typeof globalThis;

    expect(getPreferredScrollBehavior()).toBe('auto');
  });

  it('returns "smooth" when reduced motion is not active or matchMedia is unavailable', () => {
    globalThis.window = {
      matchMedia: () => ({ matches: false }),
    } as unknown as Window & typeof globalThis;
    expect(getPreferredScrollBehavior()).toBe('smooth');

    globalThis.window = {} as unknown as Window & typeof globalThis;
    expect(getPreferredScrollBehavior()).toBe('smooth');
  });
});
