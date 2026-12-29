import { describe, expect, it } from 'vitest';
import {
  createWidgetBlock,
  formatWidgetSummary,
  getWidgetBadgeLabel,
  hasDedicatedSessionWidget,
  resolveBlockWidget,
  type TabWidgetConfig,
} from './routineWidgets';
import { filterWorkoutsByInstrument } from './todayWorkout';
import type { Workout } from './types';

describe('TabWidgetConfig', () => {
  const widget: TabWidgetConfig = {
    type: 'tab',
    tabId: 'tab-am-etude',
    tabTitle: 'A Minor Arpeggio',
    artist: 'Studio Study',
    trackId: 'lead',
    trackName: 'Lead',
    sourceBpm: 92,
  };

  it('creates a dedicated workout block using tab title and source BPM defaults', () => {
    const block = createWidgetBlock(widget);
    expect(block.title).toBe('A Minor Arpeggio');
    expect(block.defaultBpm).toBe(92);
    expect(resolveBlockWidget(block)).toEqual(widget);
    expect(hasDedicatedSessionWidget(block)).toBe(true);
    expect(getWidgetBadgeLabel(widget)).toBe('Tab');
    expect(formatWidgetSummary(block)).toBe('Studio Study · Lead · 92 BPM');
    expect(block.subtitle).toBe('');
    expect(block.cues).toEqual([]);
  });

  it('formats summary without duplicating the block title for single-track tabs', () => {
    const single: TabWidgetConfig = { type: 'tab', tabId: 'tab-1', tabTitle: 'Open Chords' };
    const block = createWidgetBlock(single, { defaultBpm: 76 });
    expect(formatWidgetSummary(block)).toBe('76 BPM');
  });

  it('includes tabTitle in summary when block title was customized', () => {
    const renamed: TabWidgetConfig = { type: 'tab', tabId: 'tab-1', tabTitle: 'Open Chords' };
    const block = createWidgetBlock(renamed, { title: 'Morning Warmup', defaultBpm: 76 });
    expect(formatWidgetSummary(block)).toBe('Open Chords · 76 BPM');
  });

  it('keeps routines with direct tab blocks visible in both classic and advanced profiles', () => {
    const workout: Workout = {
      id: 'w-direct-tab',
      name: 'Direct Tab Routine',
      description: '',
      instrument: 'guitar',
      updatedAt: '2026-12-24T00:00:00.000Z',
      blocks: [createWidgetBlock(widget)],
    };
    expect(filterWorkoutsByInstrument([workout], 'guitar', 'classic')).toHaveLength(1);
    expect(filterWorkoutsByInstrument([workout], 'guitar', 'advanced')).toHaveLength(1);
    expect(filterWorkoutsByInstrument([workout], 'bass', 'advanced')).toHaveLength(0);
  });
});
