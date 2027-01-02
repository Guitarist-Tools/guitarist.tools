import { describe, expect, it, vi } from 'vitest';
import { HAND_SPAN_PRESETS } from '../domain/handSpan';
import { resolveWorkspaceMode } from '../domain/modes/specs';
import type { TabBar } from '../domain/tabModel';
import { DEFAULT_GUITAR_TUNING_CONFIG } from '../domain/tuning';
import type { TrackJobRecord } from '../tracks/types';
import { listCompletedTrackJobs } from '../tracks/tracksApi';
import { getBuilderCatalog, readTabExcerpt, resolveStudioSong, searchLibrary, type McpLibrary } from './library';

const bars: TabBar[] = Array.from({ length: 6 }, (_, index) => ({
  index,
  barNumber: index + 7,
  section: index === 1 || index === 4 ? 'Solo' : undefined,
  bpm: index === 0 ? 160 : undefined,
  tripletFeel: index === 0 ? '8th' : undefined,
  beats: 7,
  beatType: 8,
  stepsPerBar: 14,
  columns: [{ id: `beat-${index}`, barIndex: index, stepInBar: 0, notes: [
    { stringIndex: 1, fret: 7, midiNote: 66, durationSteps: 3, technique: 'h' },
  ] }],
}));
const track = {
  key: 'builder:tab-a:lead', songId: 'tab-a', trackId: 'lead',
  title: 'Same Title', artist: 'Björk', trackName: 'Lead Guitar', bpm: 120,
  role: 'lead' as const, source: 'builder' as const, tuning: DEFAULT_GUITAR_TUNING_CONFIG, capo: 3, bars,
};
const job: TrackJobRecord = {
  id: 'audio-id', original_filename: 'same-title.wav', mode: 'ensemble', output_format: 'wav',
  split_guitar: false, status: 'completed', progress: 100, stage_message: 'Completed',
  duration_seconds: 60, created_at: '', updated_at: '', error_message: null,
  stems: [{ id: 'bass', label: 'Bass', group: 'instruments', filename: 'bass.wav', format: 'wav',
    size_bytes: 1, is_experimental: false, is_sub_stem: false, parent_stem: null }],
};
const library: McpLibrary = {
  tabs: [track, { ...track, key: 'builder:tab-b:rhythm', songId: 'tab-b', trackId: 'rhythm', trackName: 'Rhythm Guitar' }],
  songs: [{ job, title: track.title, artist: track.artist, sections: [
    { id: 'song-section:solo', label: 'Solo', startTime: 20, endTime: 25 },
  ] }],
  songsStatus: 'available',
};

describe('MCP library', () => {
  it('keeps tab arrangements and the audio entry distinct and matches an accent-insensitive artist query', () => {
    const result = searchLibrary(library, { query: 'bjork same title' });
    expect(result.matches).toMatchObject([
      { tabId: track.key, trackName: 'Lead Guitar', hasNotation: true },
      { tabId: 'builder:tab-b:rhythm', trackName: 'Rhythm Guitar', hasNotation: true },
      { songId: 'audio-id', hasNotation: false, hasAudio: true },
    ]);
  });

  it('requires a section ID for repeated labels and preserves notes, effective tempo and meter across chunks', () => {
    expect(() => readTabExcerpt(library, { tabId: track.key, section: 'Solo' })).toThrow('multiple passages');
    const result = readTabExcerpt(library, { tabId: track.key, section: 'tab-section:2:Solo', limit: 1 });
    expect(result).toMatchObject({
      startBar: 2, endBar: 4, nextOffset: 1, capo: 3,
      bars: [{
        position: 2, barNumber: 8, effectiveBpm: 160, meter: { numerator: 7, denominator: 8 },
        effectiveTripletFeel: '8th',
        columns: bars[1]!.columns,
      }],
    });
    expect(() => readTabExcerpt(library, { tabId: track.key, startBar: 2, endBar: 7 })).toThrow('endBar');
  });

  it('reports audio-only references and resolves a saved marker section by ID', () => {
    expect(() => readTabExcerpt(library, { tabId: job.id })).toThrow('audio-only');
    expect(resolveStudioSong(library, job.id, 'song-section:solo')).toMatchObject({
      job: { id: job.id }, sectionRange: { startTime: 20, endTime: 25 },
    });
    expect(() => searchLibrary(library, { limit: null })).toThrow('limit must be an integer');
  });

  it('includes handSpan and handSpanReach in getBuilderCatalog', () => {
    const mode = resolveWorkspaceMode({ instrument: 'guitar', profile: 'advanced' }, DEFAULT_GUITAR_TUNING_CONFIG);
    const defaultCatalog = getBuilderCatalog(mode, DEFAULT_GUITAR_TUNING_CONFIG);
    expect(defaultCatalog.handSpan).toBeNull();
    expect(defaultCatalog.handSpanReach).toBe('1–4 · 5–8 · 7–10 · 12–15');

    const wideCatalog = getBuilderCatalog(mode, DEFAULT_GUITAR_TUNING_CONFIG, HAND_SPAN_PRESETS.wide);
    expect(wideCatalog.handSpan).toEqual(HAND_SPAN_PRESETS.wide);
    expect(wideCatalog.handSpanReach).toBe('1–5 · 5–10 · 7–12 · 12–18');
  });
});

describe('Songs Studio pagination', () => {
  const firstPage = Array.from({ length: 100 }, (_, index) => ({ ...job, id: `song-${index}` }));

  it('returns later songs and stops if a server repeats a full page', async () => {
    const late = { ...job, id: 'later-song' };
    const mockedFetch = vi.fn()
      .mockResolvedValueOnce(Response.json(firstPage))
      .mockResolvedValueOnce(Response.json([late]))
      .mockResolvedValueOnce(Response.json(firstPage))
      .mockResolvedValueOnce(Response.json(firstPage));
    vi.stubGlobal('fetch', mockedFetch);
    try {
      await expect(listCompletedTrackJobs('http://localhost/api')).resolves.toEqual([...firstPage, late]);
      await expect(listCompletedTrackJobs('http://localhost/api')).resolves.toEqual(firstPage);
      expect(mockedFetch).toHaveBeenCalledTimes(4);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
