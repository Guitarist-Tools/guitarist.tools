import { afterEach, describe, expect, it } from 'vitest';
import { positionFloatingPopoverFallback, supportsCssAnchorPositioning } from './positionPopoverFallback';

function makeRect(x: number, y: number, w: number, h: number): DOMRect {
  return {
    x,
    y,
    left: x,
    top: y,
    right: x + w,
    bottom: y + h,
    width: w,
    height: h,
    toJSON: () => ({}),
  } as DOMRect;
}

describe('positionFloatingPopoverFallback', () => {
  const origCss = globalThis.CSS;
  const origWindow = globalThis.window;

  afterEach(() => {
    globalThis.CSS = origCss;
    globalThis.window = origWindow;
  });

  function setupEnvironment(width: number, height: number, anchorSupported = false) {
    globalThis.CSS = {
      supports: () => anchorSupported,
    } as unknown as typeof CSS;
    globalThis.window = {
      innerWidth: width,
      innerHeight: height,
    } as unknown as Window & typeof globalThis;
  }

  it('sets fixed positioning, inset, margin, and maxBlockSize BEFORE measuring getBoundingClientRect()', () => {
    setupEnvironment(1280, 820, false);
    expect(supportsCssAnchorPositioning()).toBe(false);

    const callOrder: string[] = [];
    const trigger = {
      getBoundingClientRect: () => makeRect(200, 365, 88, 28),
    } as unknown as HTMLElement;

    const styleStore: Record<string, string> = {};
    const styleProxy = new Proxy(styleStore, {
      set(target, prop, value) {
        callOrder.push(`style.${String(prop)}=${String(value)}`);
        target[String(prop)] = String(value);
        return true;
      },
    });

    const popover = {
      matches: (sel: string) => sel === ':popover-open',
      style: styleProxy,
      getBoundingClientRect() {
        callOrder.push('getBoundingClientRect');
        expect(styleStore.position).toBe('fixed');
        expect(styleStore.inset).toBe('auto');
        expect(styleStore.margin).toBe('0');
        expect(Number.parseInt(styleStore.maxBlockSize ?? '0', 10)).toBeGreaterThan(0);
        return makeRect(0, 0, 420, 410);
      },
    } as unknown as HTMLElement;

    positionFloatingPopoverFallback(trigger, popover);

    const rectCallIdx = callOrder.indexOf('getBoundingClientRect');
    expect(rectCallIdx).toBeGreaterThanOrEqual(4);
    expect(styleStore.left).toBe('200px');
    expect(styleStore.top).toBe('399px');
    expect(styleStore.maxBlockSize).toBe('413px');
  });

  it('flips strictly above the trigger when spaceBelow < 280 and spaceAbove > spaceBelow', () => {
    setupEnvironment(1280, 820, false);
    const trigger = {
      getBoundingClientRect: () => makeRect(900, 620, 80, 28),
    } as unknown as HTMLElement;

    const style: Record<string, string> = {};
    const popover = {
      matches: () => true,
      style,
      getBoundingClientRect: () => makeRect(0, 0, 320, 260),
    } as unknown as HTMLElement;

    positionFloatingPopoverFallback(trigger, popover, true);

    expect(Number.parseFloat(style.top!)).toBeLessThanOrEqual(620 - 260 - 6);
    expect(style.left).toBe('660px');
  });

  it('does nothing when CSS Anchor Positioning is supported or popover is closed', () => {
    setupEnvironment(1280, 820, true);
    const trigger = {} as HTMLElement;
    const style: Record<string, string> = {};
    const popover = { matches: () => true, style } as unknown as HTMLElement;

    positionFloatingPopoverFallback(trigger, popover);
    expect(style).toEqual({});

    setupEnvironment(1280, 820, false);
    const closedPopover = { matches: () => false, style } as unknown as HTMLElement;
    positionFloatingPopoverFallback(trigger, closedPopover);
    expect(style).toEqual({});
  });

  it('clamps maxInlineSize and horizontal position inside 820px and 1280px viewports', () => {
    setupEnvironment(820, 900, false);
    const trigger = {
      getBoundingClientRect: () => makeRect(700, 120, 90, 32),
    } as unknown as HTMLElement;

    const style: Record<string, string> = {};
    const popover = {
      matches: () => true,
      style,
      getBoundingClientRect: () => makeRect(0, 0, 520, 300),
    } as unknown as HTMLElement;

    positionFloatingPopoverFallback(trigger, popover, true);

    expect(Number.parseInt(style.maxInlineSize ?? '0', 10)).toBeLessThanOrEqual(820 - 16);
    expect(Number.parseFloat(style.left!)).toBeGreaterThanOrEqual(8);
    expect(Number.parseFloat(style.left!) + 520).toBeLessThanOrEqual(820 - 8);
  });
});
