import { migrateExerciseCategories } from './exerciseOrganization';
import type { TranslateFn } from '../i18n/useI18n';
import type { InstrumentFamily, ResolvedWorkspaceMode } from './modes/types';
import type { MetronomeSound, PracticeData } from './types';
import { DEFAULT_ADVANCED_HEATMAP } from './advancedHeatmap';
import { displacedRiff } from './studyPatterns';
import { studyProgression } from './studyProgressions';
import { DEFAULT_GUIDE_TONES } from './guideTones';
import { getDefaultTuningForInstrument } from './tuning';
import type { ChordSequence } from './chordSequence';
import type { Material, Study, StudyLibrary, StudyRevision, Pulse, TabMaterial, RhythmMaterial, HarmonyMaterial, MetronomeMaterial, SongMaterial, Fraction } from './studyTypes';
import { validateMaterial, validateStudy } from './studyValidation';

export * from './studyTypes';
export { validateMaterial, validateStudy };

export function newId(prefix = 'custom'): string {
  return prefix + '-' + (crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-'));
}

export function materialHeader(instrument: InstrumentFamily, title: string, id = newId('material')) {
  return { version: 1 as const, instrument, title, id, revision: id + '-v1' };
}

export function newStudy(instrument: InstrumentFamily, id = newId()): Study {
  const tuning = getDefaultTuningForInstrument(instrument);
  return {
    ...materialHeader(instrument, '', id), kind: 'study', cues: '', category: '', template: false,
    tuning, strings: tuning.midiNotes.map((_, i) => i + 1), frets: [0, 24], tones: [],
    meters: [{ beats: 4, unit: 4, groups: [1, 1, 1, 1] }],
    bpm: 80, beat: [1, 4], countIn: 1, click: true, backing: true, loop: true, echo: false,
    repeats: 1, transpose: 0, rotation: 0, random: false, advancePosition: false, displacement: 0,
    views: ['grid'],
  };
}

export function makeRhythm(study: Study, title: string, count = 8, duration: Fraction = [1, 8]): RhythmMaterial {
  return { ...materialHeader(study.instrument, title), kind: 'rhythm',
    steps: Array.from({ length: count }, () => ({ duration, action: 'play' })) };
}

export const STUDY_MATERIAL_KINDS = ['rhythm', 'harmony', 'melody', 'scale', 'tab', 'metronome', 'song'] as const;

export function makeSong(instrument: InstrumentFamily, title: string): SongMaterial {
  return {
    ...materialHeader(instrument, title),
    kind: 'song',
    playbackRate: 1,
    autoLoop: false,
    autoCountIn: false,
  };
}

export function makeMetronome(instrument: InstrumentFamily, title: string, sound: MetronomeSound, accentSound?: MetronomeSound): MetronomeMaterial {
  return { ...materialHeader(instrument, title), kind: 'metronome', note: 'beat', accent: 'group', sound, accentSound, overrides: {} };
}

export function fromSequence(study: Study, sequence: ChordSequence, previous?: HarmonyMaterial): HarmonyMaterial {
  return {
    ...materialHeader(study.instrument, sequence.name), kind: 'harmony', sequence, source: sequence,
    durations: sequence.chords.map((_, i) => {
      const bar = study.meters[i % study.meters.length]!;
      return previous?.durations[i] ?? [bar.beats, bar.unit];
    }),
  };
}

// Revisions are immutable. Conflicting offline edits both survive, even when one wins the head.
export function mergeStudies(a: StudyLibrary, b: StudyLibrary): StudyLibrary {
  const byRevision = new Map(a.map(record => [record.revision, record]));
  for (const row of b) if (!byRevision.has(row.revision)) byRevision.set(row.revision, row);
  if (byRevision.size === a.length) return a;
  return [...byRevision.values()].sort((left, right) => {
    const x = left.updatedAtIso + left.revision;
    const y = right.updatedAtIso + right.revision;
    return x === y ? 0 : x < y ? 1 : -1;
  });
}

function nextRevision(id: string, library: StudyLibrary) {
  const last = library.find(entry => entry.id === id);
  const time = Math.max(Date.now(), last ? Date.parse(last.updatedAtIso) + 1 : 0);
  return { id, revision: newId('rev'), updatedAtIso: new Date(time).toISOString() };
}

export function reviseStudy(value: Study | Material, library: StudyLibrary = []): StudyRevision {
  if (!validateStudy(value) && !validateMaterial(value)) throw new Error('Invalid study or musical material');
  const row = nextRevision(value.id, library);
  const snapshot = structuredClone({ ...value, title: value.title.trim(), revision: row.revision });
  if (snapshot.kind === 'study') {
    const prior = library.find(entry => entry.revision === value.revision)?.value;
    for (const kind of STUDY_MATERIAL_KINDS) {
      const pin = snapshot[kind];
      if (!pin) continue;
      const saved = library.find(entry => entry.id === pin.id && entry.revision === pin.revision)?.value;
      const previous = saved ?? (prior?.kind === 'study' ? prior[kind] : undefined);
      // Portable snapshots can arrive without their source library. Keep those
      // issued revisions intact, but stamp fresh inline material on first save.
      if (!previous && pin.revision !== pin.id + '-v1') continue;
      if (previous && JSON.stringify(previous) === JSON.stringify(pin)) continue;
      if (saved) pin.basedOnRevision = saved.revision;
      pin.revision = row.revision + '-' + kind;
    }
  } else {
    delete snapshot.basedOnRevision;
  }
  return { ...row, value: snapshot };
}

export function deleteStudy(id: string, library: StudyLibrary = []): StudyRevision {
  return { ...nextRevision(id, library), value: null };
}

export function duplicateStudy<T extends Study | Material>(value: T, title: string): T {
  const copy = {
    ...structuredClone(value),
    ...materialHeader(value.instrument, title, newId(value.kind === 'study' ? 'custom' : 'material')),
  };
  if (copy.kind === 'study') {
    for (const kind of STUDY_MATERIAL_KINDS) {
      const pin = copy[kind];
      if (!pin) continue;
      // Inline revisions (stamped `rev-...-<kind>` by reviseStudy) belong to the source study;
      // reset them to `-v1` on the clone so edits inside the duplicate receive a distinct revision.
      if (pin.revision.endsWith(`-${kind}`)) {
        pin.revision = `${pin.id}-v1`;
      }
    }
  }
  return copy;
}

export function normalizeStudies(raw: unknown): StudyLibrary {
  if (!Array.isArray(raw)) return [];
  const records: StudyRevision[] = [];
  for (const row of raw) {
    if (!row || typeof row.id !== 'string' || !row.id || typeof row.revision !== 'string' || !row.revision
      || typeof row.updatedAtIso !== 'string' || !Number.isFinite(Date.parse(row.updatedAtIso))) continue;
    const { id, revision, value } = row;
    if (value !== null && (!(validateStudy(value) || validateMaterial(value)) || value.id !== id || value.revision !== revision)) continue;
    records.push({ id, revision, value, updatedAtIso: new Date(row.updatedAtIso).toISOString() });
  }
  return mergeStudies([], records);
}

function heads(library: StudyLibrary) {
  const current = new Map<string, Study | Material | null>();
  for (const row of library) if (!current.has(row.id)) current.set(row.id, row.value);
  return current;
}

export function getMaterials(library: StudyLibrary, instrument: InstrumentFamily): Material[] {
  return [...heads(library).values()].filter((v): v is Material => v?.instrument === instrument && v.kind !== 'study');
}

export function getStudies(library: StudyLibrary, mode: ResolvedWorkspaceMode, t: TranslateFn): Study[] {
  const instrument = mode.instrument.id;
  const current = heads(library);
  const defaults = mode.profile.id === 'advanced' ? studyCollection(instrument, t).map(study => {
    const override = current.get(study.id);
    return override?.kind === 'study' && override.instrument === instrument ? override : study;
  }) : [];
  return [...defaults, ...[...current.values()].filter((v): v is Study => v?.kind === 'study'
    && v.instrument === instrument && v.id.startsWith('custom-'))];
}

export function studyAlias(id: string, instrument: InstrumentFamily): string {
  const aliases: Record<string, string> = {
    'scale-heatmap': 'heatmap', 'heatmap-bass': 'heatmap', 'guide-tones': 'guide',
    'rhythmic-displacement': 'displacement', 'gallop-sync': 'displacement', 'call-response': 'displacement',
    'open-chords': 'comping', 'barre-chords': 'comping', strumming: 'comping', legato: 'articulation',
    'bass-3nps': 'positions', 'bass-berklee': 'positions', 'bass-horizontal': 'positions',
    'bass-patterns': 'intervals', 'bass-arpeggios': 'guide',
  };
  return Object.hasOwn(aliases, id) ? 'study-' + instrument + '-' + aliases[id] : id;
}

export function studyCollection(instrument: InstrumentFamily, t: TranslateFn, edition: 1 | 2 = 2): Study[] {
  const bass = instrument === 'bass';
  const base = (slug: string, title: string): Study => ({
    ...newStudy(instrument, 'study-' + instrument + '-' + slug), title, template: true,
  });
  const header = (name: string) => materialHeader(instrument, name, 'material-' + instrument + '-' + name);
  const guide = base('guide', t('exercises.tab.guideTones'));
  const { tuning } = guide;
  const harmony: HarmonyMaterial = {
    ...header('ii-V-I'), kind: 'harmony', durations: [[7, 8], [3, 8], [4, 8]],
    sequence: { id: 'ii-V-I', name: 'ii–V–I', key: null, tuning,
      chords: DEFAULT_GUIDE_TONES.chords.map(({ spec }, i) => ({ id: String(i), spec, frets: null, overlay: null })) },
  };
  const pulse = (pattern: string, strum = false): RhythmMaterial => ({
    ...header(strum ? 'comping' : 'pulse-' + pattern.length), kind: 'rhythm',
    steps: [...pattern].map((v, i): Pulse => ({ duration: [1, 8], action: v === '-' ? 'rest' : 'play',
      accent: v === '>', direction: strum ? i % 2 ? 'up' : 'down' : undefined })),
  });
  const scale = { ...header('scale'), kind: 'scale' as const, settings: DEFAULT_ADVANCED_HEATMAP };
  const tab: TabMaterial = {
    ...header('phrase'), kind: 'tab', tuning, capo: 0, bpm: 80,
    bars: [{ index: 0, stepsPerBar: 8, columns: [5, 7, 8, 7, 5, 8, 7, 5].map((fret, i) => {
      const stringIndex = i < 4 ? 2 : 1;
      return { id: String(i), barIndex: 0, stepInBar: i, pickStroke: i % 4 === 0 ? i ? 'up' : 'down' : undefined,
        notes: [{ stringIndex, fret, durationSteps: 1, midiNote: tuning.midiNotes[stringIndex]! + fret,
          finger: fret === 5 ? '1' : fret === 7 ? '3' : '4',
          technique: i % 4 === 0 ? undefined : [1, 2, 5].includes(i) ? 'h' : 'p' }] };
    }) }],
  };
  const meters = Array.from({ length: 2 }, () => ({ beats: 7, unit: 8, groups: [3, 2, 2] }));
  const grips = bass ? [[5, 3, 5, null], [4, 3, null, 3], [4, 2, 3, null]] : [
    [null, 6, 5, 7, 5, null], [null, 3, 4, 3, null, 3], [null, 5, 4, 5, 3, null],
  ];
  const original: Study[] = [
    { ...base('displacement', t('exercises.tab.displacement')), rhythm: pulse('>x->x'), displacement: 1 },
    { ...guide, harmony, meters, rhythm: pulse('>x->x>x>x->x>x'), strings: [2,3,4], frets: [5,12],
      tones: [3,7], rotation: 5, views: ['chart','grid','fretboard'] },
    { ...base('comping', t('study.comping')), rhythm: pulse('>-xx-x>x', true), views: ['chart','grid'],
      harmony: { ...harmony, ...header('voicings'), durations: [[1,1],[1,1],[1,1]],
        sequence: { ...harmony.sequence, chords: harmony.sequence.chords.map((c, i) => ({ ...c, frets: grips[i]! })) } } },
    { ...base('intervals', t('study.intervals')), scale, views: ['grid','fretboard'],
      melody: { ...header('thirds'), kind: 'melody', mode: 'generate', values: [1,3] } },
    { ...base('articulation', t('study.articulation')), tab, views: ['tab'] },
    { ...base('positions', t('study.positions')), advancePosition: true, views: ['fretboard'],
      scale: { ...scale, ...header('positions'), settings: { ...scale.settings, positionMask: bass ? 'horizontal' : '3nps' } } },
    { ...base('heatmap', t('study.heatmap')), harmony, meters, views: ['chart','fretboard'], scale },
  ];
  // Older detached workouts keep their original material and meter.
  if (edition === 1) return original;
  const revised = (slug: string, patch: Partial<Study>) => {
    const study = original.find(s => s.id === 'study-' + instrument + '-' + slug)!;
    Object.assign(study, patch, { revision: study.id + '-v2' });
  };
  revised('displacement', { icon: 'mist', meters: [{ beats: 9, unit: 8, groups: [2,2,2,3] }], bpm: 96 });
  revised('comping', {
    icon: 'key_visualizer', meters: [{ beats: 12, unit: 8, groups: [3,3,3,3] }], bpm: 72, beat: [3,8],
    rhythm: { ...pulse('>-x--x>-x-x-', true), ...header('comping-12-8') },
    harmony: { ...header('comping-bb'), kind: 'harmony', ...studyProgression('ii–V–I in B♭', tuning) },
  });
  revised('intervals', {
    icon: 'graph_3', meters: [{ beats: 5, unit: 4, groups: [3,2] }], bpm: 88,
    scale: { ...scale, ...header('bb-melodic-minor'), settings: {
      ...scale.settings, parentRootPc: 10, family: 'melodic-minor', accidentalStyle: 'flats',
    } },
  });
  revised('articulation', {
    cues: t('study.legatoCue'),
    tab: {
      ...tab, ...header('picked-and-legato'),
      bars: [t('study.pickedBar'), t('study.legatoBar')].map((section, index) => ({
        index, section, stepsPerBar: 8,
        columns: tab.bars[0]!.columns.map((column, step) => {
          const note = column.notes[0]!;
          const next = tab.bars[0]!.columns[step + 1]?.notes[0];
          const slur = index === 1 && next?.stringIndex === note.stringIndex;
          return { ...column, id: index + '-' + step, barIndex: index,
            pickStroke: index === 0 ? step % 2 ? 'up' : 'down' : step % 4 === 0 ? 'down' : undefined,
            notes: [{ ...note, technique: slur ? next.fret > note.fret ? 'h' : 'p' : undefined }] };
        }),
      })),
    },
  });
  revised('positions', {
    meters: [{ beats: 6, unit: 8, groups: [3,3] }], bpm: 66, beat: [3,8],
    scale: { ...scale, ...header('eb-lydian'), settings: {
      ...scale.settings, parentRootPc: 10, modeDegree: 4, accidentalStyle: 'flats',
      positionMask: bass ? 'horizontal' : '3nps',
    } },
  });
  return [...original, {
    ...base('giant-steps', t('study.giantSteps')), bpm: 84, views: ['chart','fretboard'],
    harmony: { ...header('giant-steps'), kind: 'harmony', ...studyProgression('Giant Steps', tuning) },
  }, {
    ...base('meshuggah', t('study.meshuggah')), icon: 'earthquake', cues: t('study.meshuggahCue'),
    bpm: 88, meters: [{ beats: 4, unit: 4, groups: [4] }], views: ['grid', 'tab'],
    tab: { ...header('17-step-cycle'), kind: 'tab', tuning, capo: 0, bpm: 88, bars: displacedRiff(tuning) },
  }, {
    ...base('five-against-three', t('study.fiveAgainstThree')), icon: '360', cues: t('study.fiveCue'),
    bpm: 54, meters: [{ beats: 3, unit: 4, groups: [3] }], views: ['grid', 'fretboard'],
    echo: true, rotation: 1,
    scale: { ...scale, ...header('whole-tone'), settings: {
      ...scale.settings, category: 'symmetric', symmetricVariant: 'whole-tone', symmetricCollection: 0, symmetricRootPc: 0,
    } },
    rhythm: { ...header('5-against-3'), kind: 'rhythm',
      steps: Array.from({ length: 15 }, (_, i) => ({ action: 'play', duration: [1,20], accent: i % 3 === 0 })) },
    melody: { ...header('whole-tone-cells'), kind: 'melody', mode: 'degrees',
      values: [1,3,2, 2,4,3, 3,5,4, 4,6,5, 5,7,6] },
  }];
}

/** Upgrade editable branch copies once. The old library remains available for legacy history. */
export function migrateStudies(data: PracticeData): PracticeData {
  const added: StudyRevision[] = [];
  const visibility = [...data.exerciseVisibility];
  for (const source of data.exerciseVisibility) {
    if (!['guide-tones', 'rhythmic-displacement', 'scale-heatmap'].includes(source.id)) continue;
    const id = studyAlias(source.id, 'guitar');
    if (!visibility.some(v => v.id === id)) visibility.push({ ...source, id });
  }
  for (const row of data.exerciseLibrary) {
    const def = row.definition;
    if (!def || !['guide-tones', 'rhythmic-displacement', 'scale-heatmap'].includes(def.trainer)) continue;
    const id = studyAlias(def.id, 'guitar');
    if (data.studies?.some(v => v.id === id)) continue;
    const revision = 'legacy-' + id + '-' + Date.parse(row.updatedAtIso);
    const study = { ...newStudy('guitar', id), revision, title: def.title, cues: def.cues };
    const pin = materialHeader('guitar', def.title, 'material-' + revision);
    if (def.trainer === 'guide-tones') {
      const { chords, transpose, name, sequenceId } = def.settings;
      study.harmony = { ...pin, kind: 'harmony', sequence: { id: sequenceId ?? id, name, tuning: study.tuning,
        key: null, chords: chords.map(({ spec }, i) => ({ id: String(i), spec, frets: null, overlay: null })) },
        durations: chords.map(() => [1,1]) };
      study.transpose = transpose;
      study.tones = [3,7];
      study.views = ['chart','fretboard'];
    } else if (def.trainer === 'rhythmic-displacement') {
      const { meter, bars, grouping, steps, mode } = def.settings;
      study.meters = Array.from({ length: bars }, () => meter === '4/4' ? study.meters[0]! :
        { beats: Number(meter[0]), unit: 8, groups: grouping.split('+').map(Number) });
      study.rhythm = { ...pin, kind: 'rhythm', steps: steps.map(step => ({
        duration: [1,16], action: step ? 'play' : 'rest', accent: step === 2,
      })) };
      study.echo = mode === 'echo';
    } else if (def.trainer === 'scale-heatmap') {
      study.scale = { ...pin, kind: 'scale', settings: def.settings };
      study.views = ['fretboard'];
    }
    added.push({ id, revision, value: study, updatedAtIso: row.updatedAtIso });
  }
  return migrateExerciseCategories(!added.length && visibility.length === data.exerciseVisibility.length
    ? data : { ...data, exerciseVisibility: visibility, studies: mergeStudies(data.studies ?? [], added) });
}
