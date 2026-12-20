import { describe, expect, it } from 'vitest';
import { createBlankTabDocument, type TabLibraryState } from '../domain/tabBuilder';
import { addTrackToDocument } from '../domain/tabTracks';
import { groupTabCandidates, searchTabCandidates, type TabPickerItem } from './tabPicker';
import { collectAvailableTabCandidates } from './tabSyncMath';

const bleed = addTrackToDocument({
  ...createBlankTabDocument('Bleed', 'metal'),
  artist: 'Meshuggah',
  trackName: 'Rhythm Guitar',
}, 'Lead Guitar');

const library: TabLibraryState = {
  version: 1,
  folders: [
    { id: 'metal', name: 'Métal', parentId: 'songs', createdAt: '', updatedAt: '' },
    { id: 'songs', name: 'Songs', parentId: null, createdAt: '', updatedAt: '' },
  ],
  tabs: [
    createBlankTabDocument('Riff 10'),
    createBlankTabDocument('Riff 2', 'missing'),
    createBlankTabDocument('Demiurge', 'metal'),
    bleed,
  ],
};

const tracks = collectAvailableTabCandidates([], library.tabs);
const groups = groupTabCandidates(tracks, library, 'My Tabs', 'Songs');
const items = groups.flatMap(group => group.items);

describe('groupTabCandidates', () => {
  it('sorts nested paths, titles and individual tracks, retaining root and orphaned TABs', () => {
    expect(groups.map(group => group.path)).toEqual(['My Tabs', 'Songs / Métal']);
    expect(items.map(item => item.candidate.title)).toEqual([
      'Riff 2', 'Riff 10', 'Bleed', 'Bleed', 'Demiurge',
    ]);
    expect(items.slice(2, 4).map(item => item.candidate.trackName)).toEqual([
      'Lead Guitar', 'Rhythm Guitar',
    ]);
    expect(items.map(item => item.candidate.key).sort()).toEqual(tracks.map(track => track.key).sort());
  });

  it('keeps equally named folders separate and promotes a match without duplicating it', () => {
    const nested = { ...library, folders: [...library.folders, {
      id: 'missing', name: 'My Tabs', parentId: null, createdAt: '', updatedAt: '',
    }] };
    const match = tracks[3]!;
    const result = groupTabCandidates(tracks, nested, 'My Tabs', 'Songs', match.key);
    expect(result[0]?.items[0]?.candidate).toBe(match);
    expect(result.map(group => group.id)).toEqual(['metal', null, 'missing']);
    expect(result.flatMap(group => group.items)).toHaveLength(tracks.length);
  });

  it('keeps legacy uploads in Songs even when a builder document shares its ID', () => {
    const legacy = { ...tracks[2]!, source: 'tabs' as const };
    expect(groupTabCandidates([legacy], library, 'Root', 'Uploads')).toEqual([
      { id: 'songs', path: 'Songs', items: [{ candidate: legacy, path: 'Songs' }] },
    ]);
  });
});

describe('searchTabCandidates', () => {
  it('matches abbreviated artist, title and track in any order, requiring every word', () => {
    for (const query of ['msh bleed rh', ' RH  bld  MSH ']) {
      expect(searchTabCandidates(items, query).map(item => item.candidate.trackName))
        .toEqual(['Rhythm Guitar']);
    }
    expect(searchTabCandidates(items, 'msh bleed nonexistent')).toEqual([]);
  });

  it('matches Latin accents and full nested paths while preserving the display path', () => {
    expect(searchTabCandidates(items, 'songs metal demi').map(item => item.path))
      .toEqual(['Songs / Métal']);
  });

  it('ranks exact titles above weaker matches across folders, preserving browse order on clear', () => {
    const song = items[2]!;
    const other: TabPickerItem = {
      candidate: { ...song.candidate, title: 'A Bleeding Heart' },
      path: 'Archive',
    };
    const original = [other, song];
    expect(searchTabCandidates(original, 'bleed')).toEqual([song, other]);
    expect(searchTabCandidates(original, '  ')).toEqual([other, song]);
  });
});
