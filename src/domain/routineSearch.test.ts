import { describe, expect, it } from 'vitest';
import { indexRoutines, searchRoutines, type RoutineSort } from './routineSearch';
import { createWidgetBlock } from './routineWidgets';
import type { SessionRecord, Workout, WorkoutBlock } from './types';

function routine(name: string, ...blocks: WorkoutBlock[]): Workout {
  return { id: name, name, blocks, description: '', updatedAt: '2026-12-01T00:00:00Z' };
}

function session(workoutId: string, dateIso: string): SessionRecord {
  return { id: workoutId + dateIso, workoutId, dateIso, workoutName: 'Old title', completedBlockIds: [], durationSec: 60 };
}

const permutations = createWidgetBlock({ type: 'timer' }, { title: '7-String Permutations', durationMin: 20 });
const displacement = createWidgetBlock({ type: 'timer' }, { title: '17-step displacement', durationMin: 10 });
const fundamentals = routine('Fundamentals', permutations, displacement);

describe('routine search', () => {
  it('orders exact and partial name matches before content and explains the matching exercise', () => {
    const entries = indexRoutines([fundamentals, routine('A permutations drill'), routine('Permutations')], []);
    const hits = searchRoutines(entries, '  PERMUTATIONS ', 'name', 'en');
    expect(hits.map(({ entry, match }) => [entry.workout.name, match])).toEqual([
      ['Permutations', null],
      ['A permutations drill', null],
      ['Fundamentals', '7-String Permutations'],
    ]);
    expect(searchRoutines(entries, 'fund 17 step', 'recent', 'en')[0]?.match).toBe(displacement.title);
    expect(searchRoutines(entries, 'permutations displacement', 'recent', 'en')[0]?.match)
      .toBe('7-String Permutations · 17-step displacement');
    expect(searchRoutines(entries, 'fund legato', 'recent', 'en')).toEqual([]);
  });

  it.each([
    ['F major', 'F# major', 'F♯ major'],
    ['A minor', 'Ab minor', 'A♭ minor'],
  ])('distinguishes %s from its altered keys and prefers the literal spelling', (natural, ascii, symbol) => {
    const entries = indexRoutines([routine(natural), routine(ascii), routine(symbol)], [], [natural, symbol]);
    const names = (query: string) => searchRoutines(entries, query, 'recent', 'en').map(r => r.entry.workout.name);
    expect(names(ascii)).toEqual([ascii, symbol]);
    expect(names(symbol)).toEqual([symbol, ascii]);
    expect(names(natural)[0]).toBe(natural);
  });

  it('finds an unnamed draft by its localized label without renaming it', () => {
    const draft = { ...routine('Draft'), name: '' };
    const entries = indexRoutines([draft], [], [], 'Rotina sem título');
    expect(searchRoutines(entries, 'sem titulo', 'name', 'pt')[0]?.entry.workout).toBe(draft);
    expect(draft.name).toBe('');
  });

  it('matches ASCII accidentals in exercise titles without changing the display text', () => {
    const block = createWidgetBlock({ type: 'timer' }, { title: 'B♭7 to F♯m' });
    const entries = indexRoutines([routine('Changes', block)], []);
    expect(searchRoutines(entries, 'Bb7 F#m', 'name', 'en')[0]?.match).toBe(block.title);
  });

  it('matches renamed songs, sections and artists without losing accented or non-Latin titles', () => {
    const song = createWidgetBlock({
      type: 'song', artist: 'João Gilberto', songTitle: 'Desafinado', sectionQuery: 'Ponte',
    }, { title: 'Bossa' });
    const classic = createWidgetBlock({ type: 'timer' }, { title: 'Verse', songId: 'holy-diver' });
    const entries = indexRoutines([routine('Canções', song), routine('練習', classic)], []);
    expect(searchRoutines(entries, 'cancoes joao desafinado ponte', 'recent', 'pt')[0]?.match)
      .toBe('Bossa · Desafinado · João Gilberto · Ponte');
    expect(searchRoutines(entries, '練習 dio', 'name', 'ja')[0]?.match).toBe('Verse · Holy Diver · Dio');
  });

  it('keeps distinct Japanese and Hindi words distinct', () => {
    const entries = indexRoutines(['カ', 'ガ', 'ताल', 'तल'].map(name => routine(name)), []);
    expect(searchRoutines(entries, 'ガ', 'name', 'ja').map(r => r.entry.workout.name)).toEqual(['ガ']);
    expect(searchRoutines(entries, 'ताल', 'name', 'hi').map(r => r.entry.workout.name)).toEqual(['ताल']);
  });

  it('pins within the same match rank and ignores the legacy Today fallback', () => {
    const entries = indexRoutines([
      { ...routine('B'), isPinned: true },
      routine('A'),
      fundamentals,
      routine('7-string permutations'),
    ], [], [fundamentals.id]);
    expect(searchRoutines(entries, '', 'name', 'en').map(r => r.entry.workout.name))
      .toEqual(['Fundamentals', '7-string permutations', 'A', 'B']);
    expect(searchRoutines(entries, 'permutations', 'name', 'en')[0]?.entry.workout.name)
      .toBe('7-string permutations');
  });

  it('groups sessions by ID and sorts unplayed routines after played ones by edit date', () => {
    const recent = '2026-12-05T10:00:00Z';
    const entries = indexRoutines(
      [routine('Draft'), fundamentals, { ...routine('New'), updatedAt: recent }, routine('Short')],
      [session('Fundamentals', recent), session('Short', '2026-12-04'), session('Fundamentals', '2026-12-01'),
        session('Deleted', '2026-12-09')],
    );
    const hits = searchRoutines(entries, '  ', 'recent', 'en');
    expect(hits.map(({ entry }) => entry.workout.name)).toEqual(['Fundamentals', 'Short', 'New', 'Draft']);
    expect(hits[0]?.entry).toMatchObject({ durationMin: 30, playCount: 2, lastPlayedIso: recent });
    expect(hits[2]?.entry).toMatchObject({ durationMin: 0, playCount: 0, lastPlayedIso: null });
  });

  it('sorts names naturally and durations numerically without reordering the index', () => {
    const entries = indexRoutines([routine('Set 10', displacement), routine('Set 2', permutations)], []);
    const names = (sort: RoutineSort) => searchRoutines(entries, '', sort, 'en').map(({ entry }) => entry.workout.name);
    expect(names('name')).toEqual(['Set 2', 'Set 10']);
    expect(names('short')).toEqual(['Set 10', 'Set 2']);
    expect(names('long')).toEqual(['Set 2', 'Set 10']);
    expect(entries[0]?.workout.name).toBe('Set 10');
  });

  it('omits empty block titles and case-variant duplicate details from match labels', () => {
    const untitledSong = createWidgetBlock(
      { type: 'song', songTitle: 'Corcovado', artist: 'Jobim', sectionQuery: 'jobim' },
      { title: '   ' },
    );
    const casedSong = createWidgetBlock(
      { type: 'song', songTitle: 'corcovado', artist: 'Antonio Carlos Jobim', sectionQuery: 'BRIDGE' },
      { title: 'Corcovado — Bridge' },
    );
    const entries = indexRoutines([routine('Set A', untitledSong), routine('Set B', casedSong)], []);
    expect(searchRoutines(entries, 'corcovado', 'name', 'en').map((r) => r.match)).toEqual([
      'Corcovado · Jobim',
      'Corcovado — Bridge · Antonio Carlos Jobim',
    ]);
  });

  it('ignores invalid lastPlayedIso dates when sorting by recent', () => {
    const validIso = '2026-12-05T10:00:00Z';
    const entries = indexRoutines(
      [routine('Corrupt Date'), routine('Played')],
      [session('Corrupt Date', 'not-a-date'), session('Played', validIso)],
    );
    const hits = searchRoutines(entries, '', 'recent', 'en');
    expect(hits.map(({ entry }) => entry.workout.name)).toEqual(['Played', 'Corrupt Date']);
    expect(hits[1]?.entry.lastPlayedIso).toBeNull();
  });

  it('guards against missing or non-finite block durations when indexing and sorting', () => {
    const brokenBlock = { ...permutations, id: 'broken', durationMin: Number.NaN };
    const missingBlock = { ...displacement, id: 'missing', durationMin: undefined as unknown as number };
    const entries = indexRoutines(
      [routine('Broken', brokenBlock, missingBlock), routine('Valid', displacement)],
      [],
    );
    expect(entries[0]?.durationMin).toBe(0);
    expect(entries[1]?.durationMin).toBe(10);
    expect(searchRoutines(entries, '', 'short', 'en').map(({ entry }) => entry.workout.name)).toEqual([
      'Broken',
      'Valid',
    ]);
    expect(searchRoutines(entries, '', 'long', 'en').map(({ entry }) => entry.workout.name)).toEqual([
      'Valid',
      'Broken',
    ]);
  });
});
