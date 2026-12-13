import { describe, expect, it } from 'vitest';
import { computeLookaheadScrollTop } from './tabScrollFollow';

describe('computeLookaheadScrollTop', () => {
  it('scrolls active system to top of reading band when the next system is cut off at the bottom', () => {
    // iPhone reading band: 144..744 (600px tall). Active bar 26 sits at 580..720,
    // bar 27 sits at 726..866 (cut off below 744).
    const target = computeLookaheadScrollTop({
      viewportTop: 144,
      viewportBottom: 744,
      activeTop: 580,
      activeBottom: 720,
      nextBottom: 866,
      hasNextSystem: true,
      currentScrollTop: 1200,
      requireLookahead: true,
    });

    // Moves bar 26 to 144px so bars 27, 28, 29 appear completely below it.
    expect(target).toBe(1200 + (580 - 144));
  });

  it('does not scroll when both active system and next system are already fully visible', () => {
    const target = computeLookaheadScrollTop({
      viewportTop: 144,
      viewportBottom: 744,
      activeTop: 296,
      activeBottom: 436,
      nextBottom: 582,
      hasNextSystem: true,
      currentScrollTop: 800,
      requireLookahead: true,
    });

    expect(target).toBeNull();
  });

  it('estimates next system height when hasNextSystem is true but next DOM row is not yet mounted', () => {
    const target = computeLookaheadScrollTop({
      viewportTop: 144,
      viewportBottom: 744,
      activeTop: 580,
      activeBottom: 720,
      nextBottom: null,
      hasNextSystem: true,
      currentScrollTop: 1200,
      requireLookahead: true,
    });

    expect(target).toBe(1200 + (580 - 144));
  });

  it('does not scroll when editing a visible lower system with requireLookahead = false', () => {
    const target = computeLookaheadScrollTop({
      viewportTop: 144,
      viewportBottom: 744,
      activeTop: 580,
      activeBottom: 720,
      nextBottom: 866,
      hasNextSystem: true,
      currentScrollTop: 1200,
      requireLookahead: false,
    });

    expect(target).toBeNull();
  });

  it('scrolls cleanly without oscillating on short landscape viewports where 2 systems exceed viewport height', () => {
    // Landscape phone reading band: 80..300 (220px tall), each system 150px tall.
    // First when activeTop is below top -> scrolls activeTop up to 80px.
    const first = computeLookaheadScrollTop({
      viewportTop: 80,
      viewportBottom: 300,
      activeTop: 140,
      activeBottom: 290,
      nextBottom: 446,
      hasNextSystem: true,
      currentScrollTop: 500,
      requireLookahead: true,
    });
    expect(first).toBe(560);

    // Once activeTop is already at 80px -> returns null (zero oscillation).
    const settled = computeLookaheadScrollTop({
      viewportTop: 80,
      viewportBottom: 300,
      activeTop: 80,
      activeBottom: 230,
      nextBottom: 386,
      hasNextSystem: true,
      currentScrollTop: 560,
      requireLookahead: true,
    });
    expect(settled).toBeNull();
  });

  it('does not trigger lookahead scroll on the final system when it is already visible', () => {
    const target = computeLookaheadScrollTop({
      viewportTop: 144,
      viewportBottom: 744,
      activeTop: 580,
      activeBottom: 720,
      nextBottom: null,
      hasNextSystem: false,
      currentScrollTop: 2400,
      requireLookahead: true,
    });

    expect(target).toBeNull();
  });
});
