import { createElement, createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { en, type TranslationKey } from '../../i18n/locales/en';
import { translateFromDict, type InterpolationVars } from '../../i18n/loader';
import { I18nContext, type I18nContextValue } from '../../i18n/useI18n';
import type { NumberedSongMarker, SongSavedSection } from '../../tracks/songMarkersMath';
import type { TimelineViewportWindow } from '../../tracks/timelineViewportMath';
import { SongMarkersPanel, type SongMarkersPanelProps } from './SongMarkersPanel';
import { TrackLoopTimeline } from './TrackLoopTimeline';

const FULL_VIEW_WINDOW: TimelineViewportWindow = {
  startRatio: 0,
  endRatio: 1,
  spanRatio: 1,
};

const EN_I18N: I18nContextValue = {
  locale: 'en',
  isLoadingLocale: false,
  setLocale: () => {},
  t: (key: TranslationKey, vars?: InterpolationVars) => translateFromDict(en, key, vars),
};

const SAMPLE_MARKERS: readonly NumberedSongMarker[] = [
  { id: 'm-1', number: 1, time: 65.04, label: 'Verse', color: 'accent' },
  { id: 'm-2', number: 2, time: 182.53, label: '', color: 'info' },
];

const SAMPLE_SECTIONS: readonly SongSavedSection[] = [
  { id: 'sec-1', name: 'Verse 1', startMarkerId: 'm-1', endMarkerId: 'm-2' },
];

function makePanelProps(overrides: Partial<SongMarkersPanelProps> = {}): SongMarkersPanelProps {
  const noop = () => {};
  return {
    markers: SAMPLE_MARKERS,
    sections: SAMPLE_SECTIONS,
    markersLocked: false,
    duration: 240,
    effectiveBeats: [],
    loopEnabled: false,
    activeFromMarkerId: null,
    activeToMarkerId: null,
    selectedSectionIds: [],
    hasTempAdjustment: false,
    chapters: [],
    tabSourceKey: 'track-1',
    tabSource: 'Guitar 1',
    syncPending: false,
    onAddMarkerAtPlayhead: noop,
    onJumpToMarker: noop,
    onUpdateMarker: noop,
    onNudgeMarker: noop,
    onDeleteMarker: noop,
    onToggleMarkersLocked: noop,
    onSelectMarkerRange: noop,
    onToggleLoop: noop,
    onSaveSection: noop,
    onActivateSection: noop,
    onStepSection: noop,
    onRenameSection: noop,
    onDeleteSection: noop,
    onExtendLeadInBar: noop,
    onScaleLoopLength: noop,
    onResetTempAdjustment: noop,
    onImportFromTab: noop,
    ...overrides,
  };
}

function renderPanel(overrides: Partial<SongMarkersPanelProps> = {}): string {
  return renderToStaticMarkup(
    createElement(
      I18nContext.Provider,
      { value: EN_I18N },
      createElement(SongMarkersPanel, makePanelProps(overrides)),
    ),
  );
}

describe('SongMarkersPanel timestamp precision', () => {
  it('renders millisecond precision for named markers, unnamed markers, and saved section ranges on desktop', () => {
    const html = renderPanel({ showMarkerMilliseconds: true });

    expect(html).toContain('1:05.040');
    expect(html).toContain('3:02.530');
    expect(html).toContain('1:05.040–3:02.530');
    expect(html).toContain('Jump to 1 · Verse (1:05.040)');
    expect(html).toContain('Jump to Marker 2 (3:02.530)');
  });

  it('renders whole-second timestamps by default for narrow/phone layouts', () => {
    const html = renderPanel();

    expect(html).toContain('1:05');
    expect(html).toContain('3:02');
    expect(html).toContain('1:05–3:02');
    expect(html).not.toContain('1:05.040');
    expect(html).not.toContain('3:02.530');
  });
});

describe('TrackLoopTimeline marker pin timestamp precision', () => {
  const renderTimeline = (showMarkerMilliseconds?: boolean): string => {
    const noop = () => {};
    return renderToStaticMarkup(
      createElement(TrackLoopTimeline, {
        currentTime: 0,
        duration: 240,
        getCurrentTime: () => 0,
        subscribeTime: () => noop,
        disabled: false,
        countInState: null,
        masterPeaks: undefined,
        loopEnabled: false,
        loopRange: null,
        snapToBars: true,
        effectiveBeats: [],
        zoom: 1,
        viewWindow: FULL_VIEW_WINDOW,
        followPlayhead: true,
        scrollViewportRef: createRef<HTMLDivElement>(),
        onZoomChange: noop,
        onStepZoom: noop,
        onZoomToLoop: noop,
        onToggleFollowPlayhead: noop,
        onJumpToRatio: noop,
        onViewportScroll: noop,
        onViewportResize: noop,
        onSeek: noop,
        onDraftLoopChange: noop,
        onCommitLoopRange: noop,
        markers: SAMPLE_MARKERS,
        markersLocked: false,
        showMarkerMilliseconds,
      }),
    );
  };

  it('includes millisecond timestamps in marker pin labels and tooltips when enabled', () => {
    const html = renderTimeline(true);

    expect(html).toContain('aria-label="1 · Verse at 1:05.040"');
    expect(html).toContain('title="1 · Verse (1:05.040)');
    expect(html).toContain('aria-label="Marker 2 at 3:02.530"');
    expect(html).toContain('title="Marker 2 (3:02.530)');
  });

  it('uses whole-second timestamps on marker pins when disabled', () => {
    const html = renderTimeline(false);

    expect(html).toContain('aria-label="1 · Verse at 1:05"');
    expect(html).toContain('aria-label="Marker 2 at 3:02"');
    expect(html).not.toContain('1:05.040');
    expect(html).not.toContain('3:02.530');
  });
});
