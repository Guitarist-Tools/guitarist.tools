import { describe, expect, it } from 'vitest';
import type { PracticeActivityEntry } from '../domain/practiceActivity';
import type { BpmLogEntry } from '../domain/types';
import {
  evaluateSessionPracticeState,
  SESSION_CYCLES_MIN_SEC,
  SESSION_MEANINGFUL_PRACTICE_SEC,
} from './sessionPracticeSignal';

const startMs = Date.parse('2026-12-28T12:00:00.000Z');

function makeActivity(
  id: string,
  durationSec: number,
  metrics: PracticeActivityEntry['metrics'] = {},
  overrides: Partial<PracticeActivityEntry> = {},
): PracticeActivityEntry {
  return {
    id,
    source: 'tab',
    category: 'tabs',
    itemId: 'tab-1',
    title: 'Tab 1',
    workoutId: 'wk-1',
    startedAtIso: new Date(startMs + 2000).toISOString(),
    endedAtIso: new Date(startMs + (2 + durationSec) * 1000).toISOString(),
    durationSec,
    metrics,
    ...overrides,
  };
}

describe('evaluateSessionPracticeState', () => {
  it('returns none for empty or sub-threshold ungraded visits and captures sub-threshold IDs', () => {
    const empty = evaluateSessionPracticeState({
      workoutId: 'wk-1',
      startedAtMs: startMs,
      completedBlockIds: new Set(),
      activities: [],
      bpmLogs: [],
    });
    expect(empty).toEqual({
      hasMeaningfulPractice: false,
      reason: 'none',
      sessionActivityIds: [],
      totalActiveSec: 0,
      touchedBlockCount: 0,
    });

    const short = evaluateSessionPracticeState({
      workoutId: 'wk-1',
      startedAtMs: startMs,
      completedBlockIds: new Set(),
      activities: [
        makeActivity('act-short', 8, { completedCycles: 1 }),
        makeActivity('act-other-wk', 60, {}, { workoutId: 'wk-other' }),
        makeActivity('act-old', 60, {}, {
          startedAtIso: new Date(startMs - 120_000).toISOString(),
          endedAtIso: new Date(startMs - 60_000).toISOString(),
        }),
      ],
      bpmLogs: [],
    });
    expect(short.hasMeaningfulPractice).toBe(false);
    expect(short.reason).toBe('none');
    expect(short.sessionActivityIds).toEqual(['act-short']);
    expect(short.totalActiveSec).toBe(8);
  });

  it('triggers on completed blocks first', () => {
    const res = evaluateSessionPracticeState({
      workoutId: 'wk-1',
      startedAtMs: startMs,
      completedBlockIds: new Set(['blk-1']),
      activities: [],
      bpmLogs: [],
    });
    expect(res.hasMeaningfulPractice).toBe(true);
    expect(res.reason).toBe('completed');
    expect(res.touchedBlockCount).toBe(1);
  });

  it('triggers on explicit bpm logged during the session', () => {
    const bpmLog: BpmLogEntry = {
      id: 'bpm-1',
      exerciseId: 'tab:tab-1:lead',
      bpm: 92,
      subdivision: 2,
      dateIso: new Date(startMs + 5000).toISOString(),
    };
    const res = evaluateSessionPracticeState({
      workoutId: 'wk-1',
      startedAtMs: startMs,
      completedBlockIds: new Set(),
      activities: [],
      bpmLogs: [bpmLog],
    });
    expect(res.hasMeaningfulPractice).toBe(true);
    expect(res.reason).toBe('bpm-logged');
  });

  it('triggers on graded guitar input (hits, attempts, coverage, or harmonicSummary)', () => {
    const cases: PracticeActivityEntry['metrics'][] = [
      { hits: 3 },
      { attempts: 3 },
      { coverageCompleted: 1 },
      { harmonicSummary: { positions: [{ fret: 5, tones: [{ pc: 9, count: 1 }] }] } as never },
    ];
    for (const metrics of cases) {
      const res = evaluateSessionPracticeState({
        workoutId: 'wk-1',
        startedAtMs: startMs,
        completedBlockIds: new Set(),
        activities: [makeActivity('act-g', 4, metrics)],
        bpmLogs: [],
      });
      expect(res.hasMeaningfulPractice).toBe(true);
      expect(res.reason).toBe('graded-input');
    }
  });

  it('triggers on >= 2 cycles with >= 15s active playback', () => {
    const res = evaluateSessionPracticeState({
      workoutId: 'wk-1',
      startedAtMs: startMs,
      completedBlockIds: new Set(),
      activities: [makeActivity('act-c', SESSION_CYCLES_MIN_SEC, { completedCycles: 2 })],
      bpmLogs: [],
    });
    expect(res.hasMeaningfulPractice).toBe(true);
    expect(res.reason).toBe('cycles');
  });

  it('triggers on cumulative active duration >= 30s', () => {
    const res = evaluateSessionPracticeState({
      workoutId: 'wk-1',
      startedAtMs: startMs,
      completedBlockIds: new Set(),
      activities: [
        makeActivity('act-1', 12),
        makeActivity('act-2', SESSION_MEANINGFUL_PRACTICE_SEC - 12),
      ],
      bpmLogs: [],
    });
    expect(res.hasMeaningfulPractice).toBe(true);
    expect(res.reason).toBe('duration');
    expect(res.sessionActivityIds).toEqual(['act-1', 'act-2']);
  });
});
