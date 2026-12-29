import { normalizeAdvancedHeatmapSettings } from './advancedHeatmap';
import { validBeatGroups } from './beatGroups';
import { normalizeChordSequences, parseChordSpec } from './chordSequence';
import { inferTuningInstrument, type GuitarTuningConfig } from './tuning';
import { validVoicingOptions } from './sequenceVoicings';
import { isStudyIcon } from './studyIcons';
import { STUDIO_ACCENT_INTERVALS, STUDIO_NOTES, STUDIO_TICKS_PER_WHOLE } from './studioMetronome';
import { MAX_TAB_ANNOTATION_LENGTH, TAB_BEAT_TYPES } from './tabModel';
import { MAX_SONG_PLAYBACK_RATE, MIN_SONG_PLAYBACK_RATE } from './trackStudioPrefs';
import { METRONOME_SOUNDS } from './types';
import { WHOLE, type Fraction, type Material, type Meter, type MetronomeMaterial, type Study, type StudyTempoRamp, type TabMaterial } from './studyTypes';

function int(value: unknown, low: number, high: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= low && value <= high;
}

function fraction(value: Fraction) {
  return Array.isArray(value) && value.length === 2 && int(value[0], 1, 128)
    && int(value[1], 1, 1024) && WHOLE % value[1] === 0;
}

function header(v: Study | Material) {
  return v?.version === 1 && typeof v.title === 'string' && !!v.title.trim() && v.title.length <= 200
    && typeof v.id === 'string' && !!v.id && typeof v.revision === 'string' && !!v.revision
    && (v.instrument === 'guitar' || v.instrument === 'bass');
}

function tuning(t: GuitarTuningConfig, instrument: string) {
  return int(t?.stringCount, 4, 8) && Array.isArray(t.midiNotes) && t.stringCount === t.midiNotes.length
    && t.midiNotes.every(midi => int(midi, 21, 76)) && typeof t.presetId === 'string'
    && inferTuningInstrument(t) === instrument;
}

function optionalText(value: unknown, maxLen: number): boolean {
  return value === undefined || (typeof value === 'string' && value.length <= maxLen);
}

function pulseOverrides(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(([key, overrides]) => {
    const [beats, unit] = key.split('/').map(Number);
    if (!beats || !unit || key !== beats + '/' + unit || !int(beats, 1, 128) ||
      !TAB_BEAT_TYPES.some(n => n === unit) || !overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return false;
    const length = beats * STUDIO_TICKS_PER_WHOLE / unit;
    return Object.entries(overrides).every(([tick, state]) =>
      String(Number(tick)) === tick && int(Number(tick), 0, length - 1) &&
      (state === 'off' || state === 'normal' || state === 'accent' || state === 'on'));
  });
}

export type StudyClickPattern = Pick<MetronomeMaterial, 'sound' | 'accentSound' | 'note' | 'accent' | 'overrides'>;

export function validStudyClickPattern(raw: unknown): raw is StudyClickPattern {
  const v = raw as StudyClickPattern;
  return !!v && (v.note === 'beat' || STUDIO_NOTES.includes(v.note))
    && (v.accent === 'group' || v.accent === 'bar' || v.accent === 'none' || STUDIO_ACCENT_INTERVALS.includes(v.accent))
    && METRONOME_SOUNDS.includes(v.sound)
    && (v.accentSound === undefined || METRONOME_SOUNDS.includes(v.accentSound))
    && pulseOverrides(v.overrides);
}

function tab(v: TabMaterial) {
  const source = v.source;
  const maxNotesPerCol = v.tuning.stringCount * 2;
  return tuning(v.tuning, v.instrument) && int(v.bpm, 1, 999) && int(v.capo, 0, 12)
    && (!source || (typeof source.id === 'string' && int(source.from, 1, Number.MAX_SAFE_INTEGER)
      && int(source.to, source.from, Number.MAX_SAFE_INTEGER) && typeof source.updatedAt === 'string'))
    && Array.isArray(v.bars) && v.bars.length > 0 && v.bars.every((bar, barIdx) => bar?.index === barIdx
      && int(bar.stepsPerBar, 1, 4096)
      && int(bar.beats ?? 4, 1, 128) && TAB_BEAT_TYPES.includes(bar.beatType ?? 4)
      && (bar.bpm === undefined || int(bar.bpm, 1, 999))
      && optionalText(bar.section, 120) && optionalText(bar.keySignature, 32)
      && Array.isArray(bar.columns) && bar.columns.length === bar.stepsPerBar
      && bar.columns.every((col, step) => col?.stepInBar === step
        && (col.restDurationSteps === undefined || int(col.restDurationSteps, 1, 4096))
        && optionalText(col.annotation, MAX_TAB_ANNOTATION_LENGTH) && optionalText(col.chordName, 64)
        && (col.chordSpec === undefined || !!parseChordSpec(col.chordSpec))
        && optionalText(col.dynamic, 16)
        && Array.isArray(col.notes) && col.notes.length <= maxNotesPerCol
        && col.notes.every(note => int(note?.stringIndex, 0, v.tuning.stringCount - 1)
          && int(note.fret, 0, 36) && int(note.midiNote, 0, 127)
          && (note.trillFret === undefined || int(note.trillFret, 0, 36))
          && (note.durationSteps === undefined || int(note.durationSteps, 1, 4096))
          && (note.finger === undefined || ['1','2','3','4','T'].includes(note.finger))
          && (note.technique === undefined || ['h','p','s','b','v','pm'].includes(note.technique)))));
}

export function validStudyTempoRamp(raw: unknown): raw is StudyTempoRamp {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const ramp = raw as Partial<StudyTempoRamp>;
  return int(ramp.startBpm, 20, 399)
    && int(ramp.targetBpm, ramp.startBpm + 1, 400)
    && int(ramp.stepBpm, 1, 380)
    && int(ramp.every, 1, 32)
    && (ramp.unit === 'bars' || ramp.unit === 'loops');
}

export function validateMaterial(raw: unknown): raw is Material {
  const v = raw as Material;
  if (!header(v) || (v.basedOnRevision !== undefined && typeof v.basedOnRevision !== 'string')) return false;
  switch (v.kind) {
    case 'tab': return tab(v);
    case 'metronome': {
      if (v.ramp !== undefined && !validStudyTempoRamp(v.ramp)) return false;
      return validStudyClickPattern(v) && (v.groupsByMeter === undefined ||
        (!!v.groupsByMeter && typeof v.groupsByMeter === 'object' && !Array.isArray(v.groupsByMeter)
          && Object.entries(v.groupsByMeter).every(([key, groups]) => validMeterGroups(key, groups))));
    }
    case 'scale': {
      if (!v.settings || typeof v.settings !== 'object') return false;
      const normalized = normalizeAdvancedHeatmapSettings(v.settings);
      return Object.entries(normalized).every(([key, value]) =>
        JSON.stringify(value) === JSON.stringify(v.settings[key as keyof typeof normalized]));
    }
    case 'rhythm':
      return Array.isArray(v.steps) && v.steps.length > 0 && v.steps.every(s =>
        fraction(s?.duration) && ['play','rest','tie'].includes(s.action)
        && (s.direction === undefined || ['up','down','mute'].includes(s.direction))
        && (s.accent === undefined || typeof s.accent === 'boolean'));
    case 'melody':
      return ['notes','degrees','intervals','generate'].includes(v.mode)
        && Array.isArray(v.values) && v.values.length > 0 && v.values.length <= 4096 && v.values.every(n =>
          v.mode === 'notes' ? int(n, 0, 127) : v.mode === 'intervals' ? int(n, -48, 48) : int(n, 1, 64));
    case 'harmony': {
      const seq = normalizeChordSequences([v.sequence])[0];
      return !!seq && seq.chords.length > 0 && seq.chords.length === v.sequence.chords.length
        && tuning(v.sequence.tuning, v.instrument)
        && (v.voicingOptions === undefined || validVoicingOptions(v.voicingOptions, seq.tuning.stringCount))
        && (v.showChordTab === undefined || typeof v.showChordTab === 'boolean')
        && (v.variationCycles === undefined || int(v.variationCycles, 1, 999))
        && (!v.source || !!normalizeChordSequences([v.source])[0])
        && seq.chords.every((c, i) => JSON.stringify(c.frets) === JSON.stringify(v.sequence.chords[i]?.frets))
        && Array.isArray(v.durations) && seq.chords.length === v.durations.length && v.durations.every(fraction);
    }
    case 'song': {
      const range = v.sectionRange;
      const validRange = range === undefined || (
        typeof range === 'object' && range !== null &&
        typeof range.startTime === 'number' && typeof range.endTime === 'number' &&
        Number.isFinite(range.startTime) && Number.isFinite(range.endTime) &&
        range.startTime >= 0 && range.endTime > range.startTime
      );
      return typeof v.playbackRate === 'number' && Number.isFinite(v.playbackRate)
        && v.playbackRate >= MIN_SONG_PLAYBACK_RATE && v.playbackRate <= MAX_SONG_PLAYBACK_RATE
        && typeof v.autoLoop === 'boolean' && typeof v.autoCountIn === 'boolean'
        && optionalText(v.trackJobId, 300) && optionalText(v.songTitle, 300)
        && optionalText(v.artist, 300) && optionalText(v.sectionQuery, 300)
        && (v.strictTrackJobId === undefined || typeof v.strictTrackJobId === 'boolean')
        && (v.sourceBpm === undefined || (typeof v.sourceBpm === 'number' && Number.isFinite(v.sourceBpm) && v.sourceBpm > 0 && v.sourceBpm <= 400))
        && validRange;
    }
    default: return false;
  }
}

export function validMeter(m: Meter) {
  return int(m?.beats, 1, 128) && TAB_BEAT_TYPES.some(unit => unit === m.unit) && validBeatGroups(m.groups, m.beats);
}

export function validMeterGroups(key: string, groups: unknown): groups is number[] {
  const [beats, unit] = key.split('/').map(Number);
  return !!beats && !!unit && key === beats + '/' + unit && Array.isArray(groups)
    && validMeter({ beats, unit, groups });
}

export const MAX_STUDY_EVENTS = 250_000;

// A tiny looping phrase underneath a long progression can expand into millions
// of playback events. Bound the expansion before allocating the timeline.
function fitsTimeline(s: Study) {
  const duration = ([n,d]: Fraction) => n / d;
  const rhythm = s.rhythm?.steps.map(step => duration(step.duration)) ?? [];
  const harmony = s.harmony?.durations.map(duration) ?? [];
  const total = (ns: number[]) => ns.reduce((a,b) => a+b, 0);
  const meters = s.meters.map(m => m.beats / m.unit);
  const barCycle = total(meters);
  const cycles = Math.ceil(Math.max(barCycle, total(harmony), total(rhythm)) / barCycle);
  const length = s.tab ? total(s.tab.bars.map(b => (b.beats ?? 4) / (b.beatType ?? 4))) : cycles * barCycle;
  const beats = s.tab ? total(s.tab.bars.map(b => (b.beats ?? 4) + b.stepsPerBar))
    : cycles * total(s.meters.map(m => m.beats));
  const events = (ns: number[]) => ns.length ? ns.length * Math.ceil(length / total(ns)) : 0;
  return beats + events(harmony) + events(rhythm.length || !s.melody ? rhythm : [1/8]) <= MAX_STUDY_EVENTS;
}

export function validateStudy(raw: unknown): raw is Study {
  const v = raw as Study;
  if (!header(v) || v.kind !== 'study' || !/^(custom|study)-[a-z0-9-]{1,64}$/.test(v.id)) return false;
  if (v.icon !== undefined && !isStudyIcon(v.icon)) return false;
  if (!tuning(v.tuning, v.instrument) || typeof v.category !== 'string' || typeof v.cues !== 'string') return false;
  if (![v.template, v.click, v.backing, v.loop, v.echo, v.random, v.advancePosition].every(x => typeof x === 'boolean')) return false;
  if (!Array.isArray(v.meters) || !v.meters.length || !v.meters.every(validMeter)) return false;
  if (!int(v.bpm, 20, 400) || !fraction(v.beat) || v.beat[0] > v.beat[1] || v.beat[1] > 128 * v.beat[0]
    || !int(v.countIn, 0, 8) || !int(v.repeats, 1, 999)
    || !int(v.displacement, -4096, 4096) || !int(v.rotation, -12, 12) || !int(v.transpose, -24, 24)) return false;
  if (!Array.isArray(v.frets) || v.frets.length !== 2 || !int(v.frets[0], 0, 24) || !int(v.frets[1], v.frets[0], 24)
    || !Array.isArray(v.strings) || !v.strings.length || v.strings.length > v.tuning.stringCount
    || !v.strings.every(n => int(n, 1, v.tuning.stringCount))
    || !Array.isArray(v.tones) || v.tones.length > 13 || !v.tones.every(n => int(n, 1, 13))
    || !Array.isArray(v.views) || v.views.length > 4
    || !v.views.every(x => ['chart','grid','fretboard','tab'].includes(x))) return false;
  return (['harmony','melody','rhythm','scale','tab','metronome','song'] as const).every(kind => {
    const material = v[kind];
    return material === undefined || (validateMaterial(material) && material.kind === kind && material.instrument === v.instrument);
  }) && fitsTimeline(v);
}
