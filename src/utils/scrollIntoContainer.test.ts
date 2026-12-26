import { describe, expect, it, vi } from 'vitest';
import { scrollElementIntoHorizontalContainer } from './scrollIntoContainer';

function makeRect(left: number, right: number): DOMRect {
  return {
    left,
    right,
    top: 0,
    bottom: 40,
    width: right - left,
    height: 40,
    x: left,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect;
}

describe('scrollElementIntoHorizontalContainer', () => {
  it('scrolls only the container horizontally when target overflows right edge without calling scrollIntoView', () => {
    const scrollTo = vi.fn();
    const scrollIntoView = vi.fn();
    const container = {
      scrollLeft: 0,
      scrollWidth: 1200,
      clientWidth: 360,
      getBoundingClientRect: () => makeRect(12, 372),
      scrollTo,
    } as unknown as HTMLElement;
    const target = {
      getBoundingClientRect: () => makeRect(900, 1080),
      scrollIntoView,
    } as unknown as HTMLElement;

    scrollElementIntoHorizontalContainer(container, target, 12);

    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(scrollTo).toHaveBeenCalledWith({ left: 720, behavior: 'instant' });
  });

  it('scrolls container left when target is clipped past the left edge', () => {
    const container = {
      scrollLeft: 400,
      scrollWidth: 1200,
      clientWidth: 360,
      getBoundingClientRect: () => makeRect(12, 372),
    } as unknown as HTMLElement;
    const target = {
      getBoundingClientRect: () => makeRect(-80, 40),
    } as unknown as HTMLElement;

    scrollElementIntoHorizontalContainer(container, target, 12);

    // visibleLeft = 24, delta = -80 - 24 = -104 => nextLeft = 296
    expect(container.scrollLeft).toBe(296);
  });

  it('does nothing when target is already comfortably inside the container or container does not overflow', () => {
    const scrollTo = vi.fn();
    const container = {
      scrollLeft: 100,
      scrollWidth: 1200,
      clientWidth: 360,
      getBoundingClientRect: () => makeRect(12, 372),
      scrollTo,
    } as unknown as HTMLElement;
    const target = {
      getBoundingClientRect: () => makeRect(60, 220),
    } as unknown as HTMLElement;

    scrollElementIntoHorizontalContainer(container, target, 12);
    expect(scrollTo).not.toHaveBeenCalled();

    const nonOverflowing = {
      scrollLeft: 0,
      scrollWidth: 360,
      clientWidth: 360,
      getBoundingClientRect: () => makeRect(12, 372),
      scrollTo,
    } as unknown as HTMLElement;
    scrollElementIntoHorizontalContainer(nonOverflowing, target, 12);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('falls back to direct scrollLeft assignment when container.scrollTo throws on instant behavior', () => {
    const container = {
      scrollLeft: 0,
      scrollWidth: 1000,
      clientWidth: 360,
      getBoundingClientRect: () => makeRect(12, 372),
      scrollTo: vi.fn(() => {
        throw new TypeError('unsupported behavior');
      }),
    } as unknown as HTMLElement;
    const target = {
      getBoundingClientRect: () => makeRect(500, 620),
    } as unknown as HTMLElement;

    scrollElementIntoHorizontalContainer(container, target, 24);

    // visibleRight = 348, delta = 620 - 348 = 272
    expect(container.scrollLeft).toBe(272);
  });

  it('supports RTL containers that use negative scrollLeft coordinates', () => {
    const scrollTo = vi.fn();
    const container = {
      scrollLeft: -500,
      scrollWidth: 1200,
      clientWidth: 360,
      getBoundingClientRect: () => makeRect(12, 372),
      scrollTo,
    } as unknown as HTMLElement;
    const target = {
      getBoundingClientRect: () => makeRect(-120, -10),
    } as unknown as HTMLElement;

    scrollElementIntoHorizontalContainer(container, target, 20);

    // visibleLeft = 32, delta = -120 - 32 = -152 => nextLeft = -652
    expect(scrollTo).toHaveBeenCalledWith({ left: -652, behavior: 'instant' });
  });
});
