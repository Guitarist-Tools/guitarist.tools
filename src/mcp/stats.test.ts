import { describe, expect, it, vi } from 'vitest';
import { resolveWorkspaceMode } from '../domain/modes/specs';
import { DEFAULT_GUITAR_TUNING_CONFIG as tuning } from '../domain/tuning';
import type { PracticeData } from '../domain/types';
import { en } from '../i18n/locales/en';
import { createInitialPracticeData } from '../state/storage';
import { handleTool, type ToolContext } from './tools';

vi.mock('../state/tabLibraryDb', () => ({
  loadTabLibrary: async () => ({ version: 1, tabs: [], folders: [] }),
}));

const mode = resolveWorkspaceMode({ instrument: 'guitar', profile: 'advanced' }, tuning);
const t: NonNullable<ToolContext['t']> = (key) => en[key];

function harness(initial: Partial<PracticeData> = {}) {
  let data: PracticeData = { ...createInitialPracticeData(), workspaceMode: mode.state, guitarTuning: tuning, ...initial };
  const run = async <T = Record<string, unknown>>(tool: string, args: Record<string, unknown> = {}) => {
    const response = await handleTool({ tool, id: 'call', arguments: args }, {
      data, mode, t, editingBlock: () => undefined, openRoutine: async () => false,
      persistPracticeChange: async (apply) => data = apply(data),
    });
    if ('error' in response) throw new Error(response.error);
    return response.data as T;
  };
  return { run };
}

describe('MCP practice stats and history', () => {
  it('summarizes stats and paginates filtered history scoped to the active instrument', async () => {
    const now = Date.now();
    const recent = new Date(now - 2 * 60 * 60 * 1000).toISOString();
    const older = new Date(now - 24 * 60 * 60 * 1000).toISOString();
    const { run } = harness({
      sessions: [
        { id: 's1', workoutId: 'w1', workoutName: 'Daily', dateIso: recent, durationSec: 900, completedBlockIds: ['b1'], instrument: 'guitar' },
        { id: 's2', workoutId: 'w2', workoutName: 'Bass', dateIso: recent, durationSec: 600, completedBlockIds: ['b1'], instrument: 'bass' },
      ],
      practiceActivities: [
        {
          id: 'a1', source: 'exercise', category: 'rhythm', itemId: 'gallop-sync', title: 'Gallop Sync',
          exerciseType: 'gallop-sync', instrument: 'guitar', startedAtIso: recent, endedAtIso: recent, durationSec: 600,
          metrics: { bpm: 120, accuracyPct: 92, missedTargets: { 'beat 2': 3 } },
        },
        {
          id: 'a2', source: 'exercise', category: 'chords', itemId: 'triad-study', title: 'Spread Triads',
          instrument: 'guitar', startedAtIso: older, endedAtIso: older, durationSec: 300,
          metrics: { bpm: 60, accuracyPct: 85 },
        },
        {
          id: 'a3', source: 'exercise', category: 'rhythm', itemId: 'bass-rhythm', title: 'Bass Groove',
          instrument: 'bass', startedAtIso: recent, endedAtIso: recent, durationSec: 300,
          metrics: { bpm: 95, accuracyPct: 90 },
        },
      ],
      bpmLogs: [
        { id: 'l1', exerciseId: 'gallop-sync', bpm: 110, subdivision: 4, dateIso: older },
        { id: 'l2', exerciseId: 'gallop-sync', bpm: 120, subdivision: 4, dateIso: recent },
      ],
    });

    const stats = await run<{
      instrument: string; streakDays: number; weeklyMinutes: number; periodMinutes: number;
      sessionCount: number; activityCount: number; weakSpots: { target: string }[];
      bpmRecords: { exerciseId: string; bestBpm: number; latestBpm: number }[];
      frontier: { pointCount: number; cleanCeilingBpm: number | null };
    }>('get_practice_stats', { days: 7 });
    expect(stats.instrument).toBe('guitar');
    expect(stats.streakDays).toBe(1);
    expect(stats.weeklyMinutes).toBe(15);
    expect(stats.periodMinutes).toBe(15);
    expect(stats.sessionCount).toBe(1);
    expect(stats.activityCount).toBe(2);
    expect(stats.weakSpots[0]?.target).toBe('beat 2');
    expect(stats.bpmRecords[0]).toMatchObject({ exerciseId: 'gallop-sync', bestBpm: 120, latestBpm: 120 });
    expect(stats.frontier.pointCount).toBe(2);

    const page1 = await run<{ total: number; nextOffset: number | null; entries: { id: string }[] }>(
      'list_practice_history',
      { limit: 1 },
    );
    expect(page1).toMatchObject({ total: 2, nextOffset: 1, entries: [{ id: 'a1' }] });
    const page2 = await run<{ total: number; nextOffset: number | null; entries: { id: string }[] }>(
      'list_practice_history',
      { offset: 1, limit: 1 },
    );
    expect(page2).toMatchObject({ total: 2, nextOffset: null, entries: [{ id: 'a2' }] });
    const rhythmOnly = await run<{ total: number; entries: { id: string }[] }>(
      'list_practice_history',
      { category: 'rhythm', query: 'gallop' },
    );
    expect(rhythmOnly.total).toBe(1);
    expect(rhythmOnly.entries[0]?.id).toBe('a1');
  });
});
