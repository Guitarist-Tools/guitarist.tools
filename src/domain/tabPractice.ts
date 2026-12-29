import type { TabLoopRange } from '../audio/guitarSynth';
import { revisionTime } from './exerciseLibrary';
import { MAX_EXERCISE_NOTE_LENGTH } from './exerciseNotes';
import type { StudyTempoRamp } from './studyTypes';
import {
  validMeterGroups,
  validStudyClickPattern,
  validStudyTempoRamp,
  type StudyClickPattern,
} from './studyValidation';
import { isTabScoreView, type TabScoreView } from './tabScoreView';
import type { PracticeData } from './types';

export type TabPlaybackRig = 'global' | 'clean' | `preset:${string}`;

const MAX_LOOP_RANGE_TRACKS = 64;
const MAX_LOOP_BAR = 10_000;
const MAX_LOOP_STEP = 4096;
const FORBIDDEN_RECORD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Per-tab settings shared by all parts without revising the saved score. */
export interface TabPracticeSettings {
  scoreView?: TabScoreView;
  click?: boolean;
  backing?: boolean;
  /** Older tabs follow the global rig unless a playback choice is saved. */
  playbackRig?: TabPlaybackRig;
  countIn?: number;
  countInOnLoop?: boolean;
  loop?: boolean;
  loopRangeByTrack?: Readonly<Record<string, TabLoopRange>>;
  bpm?: number;
  speed?: number;
  ramp?: StudyTempoRamp;
  metronome?: StudyClickPattern;
  groupsByMeter?: Readonly<Record<string, number[]>>;
  notes?: string;
}

interface TabPracticeRecord {
  readonly updatedAtIso: string;
  /** Keep a reset so that an offline device cannot restore stale settings. */
  readonly settings: TabPracticeSettings | null;
}

export type TabPracticeById = Readonly<Record<string, TabPracticeRecord>>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isPlaybackRig(value: unknown): value is TabPlaybackRig {
  if (value === 'global' || value === 'clean') return true;
  if (typeof value !== 'string' || !value.startsWith('preset:')) return false;
  // Match Rust's Unicode whitespace check and preserve the original preset ID.
  return /\P{White_Space}/u.test(value.slice('preset:'.length));
}

function readLoopRange(raw: unknown): TabLoopRange | undefined {
  if (!isRecord(raw)) return undefined;
  const { startBar, startStep, endBar, endStep } = raw;
  if (
    typeof startBar !== 'number' || !Number.isInteger(startBar) || startBar < 0 || startBar > MAX_LOOP_BAR ||
    typeof endBar !== 'number' || !Number.isInteger(endBar) || endBar < startBar || endBar > MAX_LOOP_BAR ||
    typeof startStep !== 'number' || !Number.isInteger(startStep) || startStep < 0 || startStep > MAX_LOOP_STEP ||
    typeof endStep !== 'number' || !Number.isInteger(endStep) || endStep < 0 || endStep > MAX_LOOP_STEP ||
    (endBar === startBar && endStep < startStep)
  ) {
    return undefined;
  }
  return { startBar, startStep, endBar, endStep };
}

function readSettings(raw: unknown, prior?: TabPracticeSettings | null): TabPracticeSettings | null | undefined {
  if (raw === null) return null;
  if (!isRecord(raw)) return undefined;
  const result: TabPracticeSettings = {};
  if (isTabScoreView(raw.scoreView)) result.scoreView = raw.scoreView;
  for (const key of ['click', 'backing', 'loop', 'countInOnLoop'] as const) {
    if (typeof raw[key] === 'boolean') result[key] = raw[key];
  }
  if (isPlaybackRig(raw.playbackRig)) result.playbackRig = raw.playbackRig;
  for (const [key, min, max] of [['countIn', 0, 8], ['bpm', 20, 400], ['speed', 25, 150]] as const) {
    const value = raw[key];
    if (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max) result[key] = value;
  }
  if (prior?.loopRangeByTrack && raw.loopRangeByTrack === prior.loopRangeByTrack) {
    result.loopRangeByTrack = prior.loopRangeByTrack;
  } else if (isRecord(raw.loopRangeByTrack)) {
    const valid: Record<string, TabLoopRange> = {};
    let count = 0;
    for (const [trackId, range] of Object.entries(raw.loopRangeByTrack)) {
      if (count >= MAX_LOOP_RANGE_TRACKS) break;
      if (!trackId.trim() || FORBIDDEN_RECORD_KEYS.has(trackId)) continue;
      const clean = readLoopRange(range);
      if (clean) {
        valid[trackId] = clean;
        count += 1;
      }
    }
    if (count > 0) result.loopRangeByTrack = valid;
  }
  if (prior?.ramp && raw.ramp === prior.ramp) {
    result.ramp = prior.ramp;
  } else if (validStudyTempoRamp(raw.ramp)) {
    const { startBpm, targetBpm, stepBpm, every, unit } = raw.ramp;
    result.ramp = { startBpm, targetBpm, stepBpm, every, unit };
  }
  // Keep the reader's pulse cache intact when changing only speed or mix.
  if (prior?.groupsByMeter && raw.groupsByMeter === prior.groupsByMeter) {
    result.groupsByMeter = prior.groupsByMeter;
  } else if (isRecord(raw.groupsByMeter)) {
    const valid: Record<string, number[]> = {};
    for (const [key, groups] of Object.entries(raw.groupsByMeter)) {
      if (validMeterGroups(key, groups)) valid[key] = groups;
    }
    if (Object.keys(valid).length) result.groupsByMeter = valid;
  }
  if (prior?.metronome && raw.metronome === prior.metronome) {
    result.metronome = prior.metronome;
  } else if (validStudyClickPattern(raw.metronome)) {
    const { sound, accentSound, note, accent, overrides } = raw.metronome;
    result.metronome = { sound, note, accent, overrides };
    if (accentSound) result.metronome.accentSound = accentSound;
  }
  if (
    typeof raw.notes === 'string' &&
    raw.notes.length > 0 &&
    raw.notes.length <= MAX_EXERCISE_NOTE_LENGTH &&
    !/\p{Surrogate}/u.test(raw.notes)
  ) {
    result.notes = raw.notes;
  }
  return Object.keys(result).length ? result : undefined;
}

export function normalizeTabPractice(raw: unknown): TabPracticeById | undefined {
  if (!isRecord(raw)) return undefined;
  const records: [string, TabPracticeRecord][] = [];
  for (const [id, row] of Object.entries(raw)) {
    if (!id.trim() || !isRecord(row) || typeof row.updatedAtIso !== 'string') continue;
    const time = Date.parse(row.updatedAtIso);
    if (!Number.isFinite(time)) continue;
    const settings = readSettings(row.settings);
    if (settings !== undefined) records.push([id, { updatedAtIso: new Date(time).toISOString(), settings }]);
  }
  return records.length ? Object.fromEntries(records) : undefined;
}

// Match Rust's sorted JSON even for numeric pulse keys such as "2" and "12".
function sortedJson(value: unknown): string {
  if (!isRecord(value)) return JSON.stringify(value);
  const entries = Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + sortedJson(value[key]));
  return '{' + entries.join(',') + '}';
}

function wins(candidate: TabPracticeRecord, current: TabPracticeRecord): boolean {
  if (candidate.updatedAtIso !== current.updatedAtIso) return candidate.updatedAtIso > current.updatedAtIso;
  if (current.settings === null) return false;
  return candidate.settings === null || sortedJson(candidate.settings) > sortedJson(current.settings);
}

export function applyTabPractice(
  data: PracticeData, id: string, settings: TabPracticeSettings | null, nowMs: number,
): PracticeData {
  const current = data.tabPracticeById ?? {};
  const prior = Object.hasOwn(current, id) ? current[id] : undefined;
  const next = readSettings(settings, prior?.settings);
  if (!id.trim() || next === undefined || (prior && sortedJson(prior.settings) === sortedJson(next))) return data;
  const updatedAtIso = revisionTime(prior, nowMs);
  if (!updatedAtIso) return data;
  return { ...data, tabPracticeById: { ...current, [id]: { updatedAtIso, settings: next } } };
}

/** Preserve unsaved edits made during a sync reload. Keep disk identity when it already won. */
export function mergeTabPractice(data: PracticeData, pending: TabPracticeById | undefined): PracticeData {
  if (!pending) return data;
  const disk = data.tabPracticeById ?? {};
  const changes: [string, TabPracticeRecord][] = [];
  for (const [id, candidate] of Object.entries(pending)) {
    const current = Object.hasOwn(disk, id) ? disk[id] : undefined;
    if (!current || wins(candidate, current)) changes.push([id, candidate]);
  }
  return changes.length ? { ...data, tabPracticeById: { ...disk, ...Object.fromEntries(changes) } } : data;
}
