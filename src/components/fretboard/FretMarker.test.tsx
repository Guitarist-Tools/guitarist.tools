import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { FretMarkerStyle } from '../../domain/types';
import { FretMarker } from './FretMarker';

function countTag(html: string, tag: string): number {
  return (html.match(new RegExp(`<${tag}\\b`, 'g')) ?? []).length;
}

describe('FretMarker', () => {
  it('returns null when variant is none', () => {
    for (const fret of [3, 5, 12, 24]) {
      expect(renderToStaticMarkup(<FretMarker fret={fret} variant="none" />)).toBe('');
    }
  });

  it('returns null for unmarked frets across every visible variant', () => {
    const visibleVariants: FretMarkerStyle[] = ['dots', 'bars', 'triangles', 'sideDots'];
    for (const variant of visibleVariants) {
      for (const fret of [0, 1, 2, 4, 6, 8, 10, 11, 13, 14, 16, 18, 20, 22, 23]) {
        expect(renderToStaticMarkup(<FretMarker fret={fret} variant={variant} />)).toBe('');
      }
    }
  });

  it.each([
    ['dots', 'circle'],
    ['bars', 'rect'],
    ['triangles', 'path'],
    ['sideDots', 'circle'],
  ] as const)('renders single vs double shapes for %s', (variant, shapeTag) => {
    const singleHtml = renderToStaticMarkup(<FretMarker fret={3} variant={variant} />);
    expect(singleHtml).toContain(`data-fret-marker="3"`);
    expect(singleHtml).toContain(`data-marker-style="${variant}"`);
    expect(countTag(singleHtml, shapeTag)).toBe(1);

    for (const octaveFret of [12, 24]) {
      const doubleHtml = renderToStaticMarkup(<FretMarker fret={octaveFret} variant={variant} />);
      expect(doubleHtml).toContain(`data-fret-marker="${octaveFret}"`);
      expect(countTag(doubleHtml, shapeTag)).toBe(2);
    }
  });

  it('mirrors triangles horizontally only when leftHanded is true', () => {
    const standardHtml = renderToStaticMarkup(<FretMarker fret={5} variant="triangles" />);
    const leftHandedHtml = renderToStaticMarkup(
      <FretMarker fret={5} variant="triangles" leftHanded />,
    );

    expect(standardHtml).not.toContain('translate(100) scale(-1 1)');
    expect(leftHandedHtml).toContain('transform="translate(100) scale(-1 1)"');
  });

  it('supports custom doubleY coordinates for octave dots and defaults to 33% / 67%', () => {
    const defaultHtml = renderToStaticMarkup(<FretMarker fret={12} variant="dots" />);
    expect(defaultHtml).toContain('cy="33%"');
    expect(defaultHtml).toContain('cy="67%"');

    const bassHtml = renderToStaticMarkup(
      <FretMarker fret={12} variant="dots" doubleY={['25%', '75%']} />,
    );
    expect(bassHtml).toContain('cy="25%"');
    expect(bassHtml).toContain('cy="75%"');
    expect(bassHtml).not.toContain('cy="33%"');
  });

  it('uses CSS token opacities, balanced bar corner radii, and string-only blockSize overrides', () => {
    const barHtml = renderToStaticMarkup(<FretMarker fret={12} variant="bars" height="100%" />);
    expect(barHtml).toContain('var(--fretboard-bar-opacity)');
    expect(barHtml).toContain('rx="3"');
    expect(barHtml).toContain('ry="1.5"');
    expect(barHtml).toContain('block-size:100%');

    const nestedSvgHtml = renderToStaticMarkup(
      <FretMarker fret={7} variant="triangles" height={108} />,
    );
    expect(nestedSvgHtml).toContain('var(--fretboard-triangle-opacity)');
    expect(nestedSvgHtml).toContain('height="108"');
    expect(nestedSvgHtml).not.toContain('block-size:');
  });
});
