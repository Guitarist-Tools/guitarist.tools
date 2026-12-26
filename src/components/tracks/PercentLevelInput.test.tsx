import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nProvider';
import { PracticeContext, type PracticeContextValue } from '../../state/practiceContext';
import { createInitialPracticeData } from '../../state/storage';
import type { BeatMap, SmartMetronomeSettings, StemMetadata } from '../../tracks/types';
import { parseAndClampPercent } from './percentLevelMath';
import { LevelResetButton, PercentLevelInput } from './PercentLevelInput';
import { SmartMetronomeBar } from './SmartMetronomeBar';
import { StemTrackRow } from './StemTrackRow';

function renderWithProviders(element: React.ReactElement): string {
  const practiceValue = {
    data: createInitialPracticeData(),
  } as unknown as PracticeContextValue;
  return renderToStaticMarkup(
    createElement(
      PracticeContext.Provider,
      { value: practiceValue },
      createElement(I18nProvider, null, element),
    ),
  );
}

const SAMPLE_STEM: StemMetadata = {
  id: 'bass',
  label: 'Bass',
  group: 'bass',
  filename: 'bass.wav',
  format: 'wav',
  size_bytes: 1024 * 1024,
  is_experimental: false,
  is_sub_stem: false,
  parent_stem: null,
};

const SAMPLE_BEAT_MAP: BeatMap = {
  version: 1,
  engine: 'beat_this',
  model: 'final0',
  analyzed_at: '2026-12-15T00:00:00Z',
  duration_seconds: 120,
  beats: [
    { time: 0.5, beat_in_bar: 1, bar_index: 0, is_downbeat: true, local_bpm: 120, beats_per_bar: 4 },
    { time: 1.0, beat_in_bar: 2, bar_index: 0, is_downbeat: false, local_bpm: 120, beats_per_bar: 4 },
  ],
  segments: [],
  median_bpm: 120,
  min_bpm: 120,
  max_bpm: 120,
  is_variable_tempo: false,
  dominant_beats_per_bar: 4,
  overrides: { tempo_multiplier: 1, downbeat_shift: 0, offset_ms: 0 },
};

describe('parseAndClampPercent', () => {
  it('parses integer and decimal percentage strings with optional % suffix', () => {
    expect(parseAndClampPercent('90', 0, 150)).toEqual({ value: 90, wasClamped: false });
    expect(parseAndClampPercent(' 75% ', 50, 125)).toEqual({ value: 75, wasClamped: false });
    expect(parseAndClampPercent('89.6', 0, 150)).toEqual({ value: 90, wasClamped: false });
  });

  it('clamps out-of-range values to [min, max]', () => {
    expect(parseAndClampPercent('200', 0, 150)).toEqual({ value: 150, wasClamped: true });
    expect(parseAndClampPercent('10', 50, 125)).toEqual({ value: 50, wasClamped: true });
    expect(parseAndClampPercent('-20', 0, 150)).toEqual({ value: 0, wasClamped: true });
  });

  it('returns null for empty or invalid text', () => {
    expect(parseAndClampPercent('', 0, 150)).toBeNull();
    expect(parseAndClampPercent('   ', 0, 150)).toBeNull();
    expect(parseAndClampPercent('abc', 0, 150)).toBeNull();
    expect(parseAndClampPercent('90px', 0, 150)).toBeNull();
  });
});

describe('PercentLevelInput markup & accessibility', () => {
  it('renders numeric input hints and disabled reset button when at default', () => {
    const html = renderToStaticMarkup(
      createElement(PercentLevelInput, {
        value: 100,
        min: 50,
        max: 125,
        defaultValue: 100,
        ariaLabel: 'Playback speed percentage',
        onCommit: () => {},
        onReset: () => {},
        resetAriaLabel: 'Reset song speed to 100 percent',
      }),
    );
    expect(html).toContain('inputMode="numeric"');
    expect(html).toContain('enterKeyHint="done"');
    expect(html).toContain('aria-label="Playback speed percentage"');
    expect(html).toContain('data-modified="false"');
    expect(html).toContain('value="100"');
    expect(html).toContain('aria-label="Reset song speed to 100 percent"');
    expect(html).toContain('disabled=""');
  });

  it('marks input as modified and enables reset button when value differs from default', () => {
    const html = renderToStaticMarkup(
      createElement(PercentLevelInput, {
        value: 90,
        min: 0,
        max: 150,
        defaultValue: 100,
        ariaLabel: 'Bass volume percentage',
        onCommit: () => {},
        onReset: () => {},
        resetAriaLabel: 'Reset Bass',
      }),
    );
    expect(html).toContain('data-modified="true"');
    expect(html).toContain('value="90"');
    expect(html).not.toContain('disabled=""');
  });

  it('renders LevelResetButton with circular reset icon', () => {
    const html = renderToStaticMarkup(
      createElement(LevelResetButton, {
        disabled: false,
        ariaLabel: 'Reset sound',
        title: 'Reset sound',
        onReset: () => {},
      }),
    );
    expect(html).toContain('restart_alt');
    expect(html).toContain('aria-label="Reset sound"');
  });
});

describe('StemTrackRow & SmartMetronomeBar controls', () => {
  it('renders editable percentage input and enabled reset when a stem is muted at 100%', () => {
    const html = renderWithProviders(
      createElement(
        'ul',
        null,
        createElement(StemTrackRow, {
          apiBaseUrl: 'http://127.0.0.1:9999',
          jobId: 'job-1',
          stem: SAMPLE_STEM,
          peaks: undefined,
          mixState: { volume: 1, isMuted: true, isSolo: false },
          isDimmed: true,
          duration: 120,
          getCurrentTime: () => 0,
          subscribeTime: () => () => {},
          onVolumeChange: () => {},
          onToggleMute: () => {},
          onToggleSolo: () => {},
          onResetStem: () => {},
          onSeekRatio: () => {},
        }),
      ),
    );
    expect(html).toContain('aria-label="Bass volume percentage"');
    expect(html).toContain('data-modified="true"');
    expect(html).toContain('aria-label="Reset Bass to 100%, unmuted, not soloed"');
    expect(html).not.toContain('disabled=""');
  });

  it('shows the current written meter and protects manually edited beat maps', () => {
    const html = renderWithProviders(
      createElement(SmartMetronomeBar, {
        duration: SAMPLE_BEAT_MAP.duration_seconds,
        onFixedChange: () => {},
        beatMap: {
          ...SAMPLE_BEAT_MAP,
          grid: { pulses: [], meters: [], boundaries: [], section_edges: [] },
        },
        effectiveBeats: [{
          time: 0, barIndex: 1, beatInBar: 1, isDownbeat: true, localBpm: 200,
          beatsPerBar: 7, beatUnit: 8, groupStart: true, groupOnly: true, accent: 'accent',
        }],
        getCurrentTime: () => 0,
        subscribeTime: () => () => {},
        isPlaying: false,
        isLoadingBeatMap: false,
        isAnalyzing: false,
        analysisError: null,
        settings: {
          enabled: true, volume: 1, soundType: 'woodblock', subdivision: 1, accentDownbeat: true,
        },
        onSettingsChange: () => {},
        onAnalyze: async () => {},
        onEditGrid: () => {},
        onUpdateOverrides: () => {},
        onResetOverrides: () => {},
      }),
    );
    expect(html).toContain('Bar 2 · 7/8');
    expect(html).toContain('Group starts only');
    expect(html).toContain('Edit beat grid');
    expect(html).toContain('Detect beats again');
    expect(html).not.toContain('Shift Beat 1');
    expect(html).not.toContain('Metronome subdivision');
  });

  it('renders editable volume and enables reset when only the accent tone differs from the default', () => {
    const settings: SmartMetronomeSettings = {
      enabled: true,
      volume: 1.4,
      soundType: 'woodblock',
      accentSound: 'clave-african',
      subdivision: 1,
      accentDownbeat: true,
    };
    const html = renderWithProviders(
      createElement(SmartMetronomeBar, {
        duration: SAMPLE_BEAT_MAP.duration_seconds,
        onFixedChange: () => {},
        beatMap: SAMPLE_BEAT_MAP,
        effectiveBeats: [],
        getCurrentTime: () => 0,
        subscribeTime: () => () => {},
        isPlaying: false,
        isLoadingBeatMap: false,
        isAnalyzing: false,
        analysisError: null,
        settings,
        onSettingsChange: () => {},
        onAnalyze: async () => {},
        onUpdateOverrides: () => {},
        onResetOverrides: () => {},
      }),
    );
    expect(html).toContain('aria-label="Metronome volume percentage"');
    expect(html).toContain('value="140"');
    expect(html).toContain('aria-label="Reset metronome volume to default"');
    expect(html).toContain('value="clave-african" selected=""');
    const reset = html.match(/<button[^>]*aria-label="Reset metronome sound to default"[^>]*>/)?.[0];
    expect(reset).toBeDefined();
    expect(reset).not.toContain('disabled');
  });
});
