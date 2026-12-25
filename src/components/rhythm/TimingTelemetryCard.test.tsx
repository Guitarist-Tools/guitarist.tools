import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createEmptyTimingStats, recordTimingHit } from '../../domain/rhythm';
import { TimingTelemetryCard } from './TimingTelemetryCard';

describe('TimingTelemetryCard', () => {
  it('renders only the Timing header, Reset button, and 4 KPI cells without the Early/Late bias bar', () => {
    let stats = createEmptyTimingStats();
    stats = recordTimingHit(stats, { grade: 'tight', direction: 'on', deltaMs: 5 });
    stats = recordTimingHit(stats, { grade: 'close', direction: 'late', deltaMs: 32 });

    const html = renderToStaticMarkup(
      createElement(TimingTelemetryCard, { stats, onReset: vi.fn() }),
    );

    expect(html).toContain('Timing');
    expect(html).toContain('role="table"');
    expect(html).toContain('On-Grid');
    expect(html).toContain('Tight');
    expect(html).toContain('Streak / Best');
    expect(html).toContain('Hits Graded');
    expect(html).toContain('100%');
    expect(html).toContain('50%');
    expect(html).toContain('2 / 2');
    expect(html).not.toContain('Early (rushing)');
    expect(html).not.toContain('Late (dragging)');
    expect(html).not.toContain('biasTrack');
    expect(html).not.toContain('gate threshold');
  });

  it('renders a polite threshold hint when stray trigger rate is elevated', () => {
    const stats = createEmptyTimingStats();
    const html = renderToStaticMarkup(
      createElement(TimingTelemetryCard, { stats, onReset: vi.fn(), thresholdHint: true }),
    );
    expect(html).toContain('role="status"');
    expect(html).toContain('threshold');
  });
});
