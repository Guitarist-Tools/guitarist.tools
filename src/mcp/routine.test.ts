import { describe, expect, it } from 'vitest';
import { DEFAULT_ADVANCED_HEATMAP } from '../domain/advancedHeatmap';
import { createLinkedBlock } from '../domain/linkedWorkouts';
import { resolveWorkspaceMode } from '../domain/modes/specs';
import { getWorkoutExactDurationMin } from '../domain/routineStats';
import { newStudy } from '../domain/studies';
import { createEmptyBar } from '../domain/tabBuilder';
import type { TabBar } from '../domain/tabModel';
import { DEFAULT_BASS_TUNING_CONFIG, DEFAULT_GUITAR_TUNING_CONFIG } from '../domain/tuning';
import { createInitialPracticeData } from '../state/storage';
import type { TrackJobRecord } from '../tracks/types';
import type { McpLibrary } from './library';
import { getMcpRoutineId, prepareMcpRoutine, prepareMcpRoutineEdit } from './routine';
import { handleTool } from './tools';

const sourceBars: TabBar[] = Array.from({ length: 6 }, (_, index) => ({
  ...createEmptyBar(index, 7, 28),
  beatType: 8,
  ...(index === 0 ? { bpm: 160, tripletFeel: '16th' as const } : {}),
  ...(index === 2 ? { section: 'Solo' } : {}),
  ...(index === 4 ? { bpm: 200 } : {}),
  columns: [{
    id: `note-${index}`,
    barIndex: index,
    stepInBar: 6,
    notes: [{ stringIndex: 1, fret: 12 + index, midiNote: 71 + index, durationSteps: 3, technique: 'b', bendSemitones: 2 }],
  }],
}));
const job: TrackJobRecord = {
  id: 'studio-recording-a',
  original_filename: 'Recording A.wav',
  mode: 'ensemble',
  output_format: 'wav',
  split_guitar: false,
  status: 'completed',
  progress: 1,
  stage_message: '',
  duration_seconds: 155,
  created_at: '',
  updated_at: '',
  error_message: null,
  median_bpm: 160,
  stems: [{
    id: 'bass', label: 'Bass', group: 'bass', filename: 'bass.wav', format: 'wav', size_bytes: 42,
    is_experimental: false, is_sub_stem: false, parent_stem: null,
  }],
};
const library: McpLibrary = {
  tabs: [{
    key: 'tabs:recording-a:lead',
    songId: 'recording-a',
    trackId: 'lead',
    title: 'Recording A',
    artist: 'Artist',
    trackName: 'Lead guitar',
    role: 'lead',
    instrument: 'guitar',
    bpm: 120,
    tuning: DEFAULT_GUITAR_TUNING_CONFIG,
    capo: 2,
    bars: sourceBars,
    source: 'tabs',
  }],
  songs: [{
    job,
    title: 'Recording A',
    artist: 'Artist',
    sections: [{ id: 'solo-marker', label: 'Solo', startTime: 69.24, endTime: 75.92 }],
  }],
  songsStatus: 'available',
};
const context = {
  mode: resolveWorkspaceMode({ instrument: 'guitar', profile: 'classic' }, DEFAULT_GUITAR_TUNING_CONFIG),
  tuning: DEFAULT_GUITAR_TUNING_CONFIG,
  library,
};
const request = {
  requestId: 'practice-2026-12-11:solo',
  name: 'Solo practice',
  blocks: [
    {
      type: 'exercise', exerciseId: 'legato', settings: { drillId: 'hp-roll', baseFret: 9 },
      durationMin: 5.5, bpm: 95, cues: ['Keep each pull-off even.'],
    },
    {
      type: 'tab', tabId: 'tabs:recording-a:lead', section: 'Solo', startBar: 3, endBar: 6,
      durationMin: 9.5, playbackRate: 0.75, cues: ['Release the bend in time.'],
    },
    {
      type: 'song', songId: job.id, section: 'solo-marker', durationMin: 5,
      bpm: 120, cues: ['Keep the piano audible.'],
    },
  ],
};

describe('MCP routine creation', () => {
  it('preserves original excerpt notes, meter and tempo changes at the requested practice speed', () => {
    const workout = prepareMcpRoutine(request, context);
    expect(workout.id).toBe(getMcpRoutineId(request));
    expect(getWorkoutExactDurationMin(workout)).toBe(20);
    expect(workout.blocks.map((block) => block.widget?.type)).toEqual(['legato', 'timer', 'song']);
    expect(workout.blocks[0]).toMatchObject({ defaultBpm: 95, widget: { drillId: 'hp-roll', baseFret: 9 } });

    const excerpt = workout.blocks[1];
    expect(excerpt).toMatchObject({
      defaultBpm: 120, tabSourceBpm: 160, tabTuning: DEFAULT_GUITAR_TUNING_CONFIG, tabCapo: 2,
      cues: ['Release the bend in time.'],
    });
    expect(excerpt?.tabBars?.map((bar) => bar.barNumber)).toEqual([3, 4, 5, 6]);
    expect(excerpt?.tabBars?.[0]).toMatchObject({
      index: 0, beats: 7, beatType: 8, tripletFeel: '16th',
      columns: [{ barIndex: 0, stepInBar: 6, notes: sourceBars[2]!.columns[0]!.notes }],
    });
    expect(excerpt?.tabBars?.[2]?.bpm).toBe(200);
    expect(excerpt?.tabBars?.[0]?.columns[0]?.notes[0]).not.toBe(sourceBars[2]?.columns[0]?.notes[0]);
    expect(workout.blocks[2]?.widget).toMatchObject({
      trackJobId: job.id, strictTrackJobId: true, playbackRate: 0.75,
      sectionRange: { startTime: 69.24, endTime: 75.92 },
    });
  });

  it('rejects an unavailable preset, invalid range and ambiguous tempo inputs', () => {
    const bassContext = {
      ...context,
      mode: resolveWorkspaceMode({ instrument: 'bass', profile: 'advanced' }, DEFAULT_BASS_TUNING_CONFIG),
      tuning: DEFAULT_BASS_TUNING_CONFIG,
    };
    expect(() => prepareMcpRoutine({
      ...request, blocks: [{ type: 'exercise', exerciseId: 'bending', durationMin: 5 }],
    }, bassContext)).toThrow(/unavailable in the current workspace/);
    expect(() => prepareMcpRoutine({
      ...request, blocks: [{ ...request.blocks[1], endBar: 7 }],
    }, context)).toThrow(/Block 1: endBar/);
    expect(() => prepareMcpRoutine({
      ...request, blocks: [{ ...request.blocks[1], bpm: 80 }],
    }, context)).toThrow(/Supply bpm or playbackRate/);
  });
});

describe('MCP routine edits', () => {
  it('pins explicit study tempos even when they equal the current exercise BPM', () => {
    const study = { ...newStudy('guitar'), title: 'Warmup' };
    const linked = { type: 'exercise', libraryExerciseId: study.id, durationMin: 3 };
    const current = prepareMcpRoutine({
      ...request, blocks: [linked, { ...linked, bpm: study.bpm }, linked],
    }, { ...context, studies: [study] });
    expect(current.blocks).toMatchObject([
      { widget: { tempoMode: 'exercise' } },
      { widget: { tempoMode: 'custom' } },
      { widget: { tempoMode: 'exercise' } },
    ]);
    const edited = prepareMcpRoutineEdit({
      routineId: current.id, expectedUpdatedAt: current.updatedAt,
      blocks: [
        { blockId: current.blocks[0]!.id, bpm: study.bpm },
        { blockId: current.blocks[1]!.id, bpm: 94 },
        { blockId: current.blocks[2]!.id, durationMin: 4 },
      ],
    }, current, context);
    expect(edited.blocks).toMatchObject([
      { defaultBpm: study.bpm, useBlockTempo: true, widget: { tempoMode: 'custom' } },
      { defaultBpm: 94, useBlockTempo: true, widget: { tempoMode: 'custom' } },
      { durationMin: 4, useBlockTempo: false, widget: { tempoMode: 'exercise' } },
    ]);
  });

  it('updates and reorders existing blocks by ID without reading their original source again', () => {
    const current = prepareMcpRoutine(request, context);
    const [legato, excerpt, song] = current.blocks;
    const edit = {
      routineId: current.id,
      expectedUpdatedAt: current.updatedAt,
      name: 'Solo and audio',
      blocks: [
        { blockId: song!.id, playbackRate: 0.85 },
        { blockId: excerpt!.id, durationMin: 8, cues: ['Even attack.'] },
        { type: 'exercise', exerciseId: 'galloping', settings: { patternId: 'reverse-gallop' }, durationMin: 4, bpm: 110 },
      ],
    };
    const edited = prepareMcpRoutineEdit(edit, current, {
      ...context,
      library: { tabs: [], songs: [], songsStatus: 'unavailable' },
    });
    expect(edited.name).toBe('Solo and audio');
    expect(edited.blocks.slice(0, 2).map(({ id }) => id)).toEqual([song!.id, excerpt!.id]);
    expect(edited.blocks[0]?.widget).toMatchObject({
      trackJobId: job.id, playbackRate: 0.85, sectionRange: { startTime: 69.24, endTime: 75.92 },
    });
    expect(edited.blocks[1]?.tabBars).toBe(excerpt?.tabBars);
    expect(edited.blocks[1]).toMatchObject({ defaultBpm: 120, durationMin: 8, cues: ['Even attack.'] });
    expect(edited.blocks[2]?.widget).toMatchObject({ patternId: 'reverse-gallop', bpm: 110 });
    expect(edited.deletedBlockIds).toEqual({ [legato!.id]: edited.updatedAt });
    expect(edited.updatedAt > current.updatedAt).toBe(true);
    expect(() => prepareMcpRoutineEdit(edit, edited, context)).toThrow(/routine has changed/);
  });

  it('reports library links and accepts only workout timing changes on linked exercises', async () => {
    const linked = createLinkedBlock({
      id: 'custom-verse', title: 'Verse', cues: 'Relax.', trainer: 'gallop-sync', settings: { patternId: 'gallop' },
    });
    const current = { ...prepareMcpRoutine(request, context), blocks: [linked] };
    const data = { ...createInitialPracticeData(), customWorkouts: [current] };
    const details = await handleTool({
      id: 'read', tool: 'get_routines', arguments: { routineId: current.id },
    }, {
      data, mode: context.mode, persistPracticeChange: async (apply) => apply(data),
      openRoutine: async () => false, editingBlock: () => undefined,
    });
    expect(details).toMatchObject({ ok: true, data: { blocks: [{ libraryExerciseId: 'custom-verse' }] } });
    const edit = (patch: Record<string, unknown>) => prepareMcpRoutineEdit({
      routineId: current.id, expectedUpdatedAt: current.updatedAt, blocks: [{ blockId: linked.id, ...patch }],
    }, current, context);
    for (const patch of [{ title: 'Chorus' }, { cues: [] }, { settings: { patternId: 'reverse-gallop' } }]) {
      expect(() => edit(patch)).toThrow(/Block 1: .*Configure → Unlink/);
    }
    expect(edit({ title: linked.title, cues: linked.cues, bpm: 93, durationMin: 2.5 }).blocks[0]).toMatchObject({
      libraryExerciseId: linked.libraryExerciseId, defaultBpm: 93, durationMin: 2.5,
      widget: { type: 'gallop', patternId: 'gallop', bpm: 93 },
    });
  });

  it('protects detached advanced Heatmaps and still edits legacy keys and scales', () => {
    const heatmap = createLinkedBlock({
      id: 'scale-heatmap', title: 'Scale Heatmap', cues: '', trainer: 'scale-heatmap',
      settings: { ...DEFAULT_ADVANCED_HEATMAP, family: 'melodic-minor', positionMask: 'horizontal' },
    });
    const detached = { ...heatmap, libraryExerciseId: undefined };
    const current = { ...prepareMcpRoutine(request, context), blocks: [detached] };
    const edit = { routineId: current.id, expectedUpdatedAt: current.updatedAt };
    const settings = { keyIndex: 3, scaleType: 'dorian' };
    const changeScale = { ...edit, blocks: [{ blockId: detached.id, settings }] };
    expect(() => prepareMcpRoutineEdit(changeScale, current, context)).toThrow(/advanced settings.*Configure/);
    const tempo = { ...edit, blocks: [{ blockId: detached.id, bpm: 112 }] };
    const updated = prepareMcpRoutineEdit(tempo, current, context);
    expect(updated.blocks[0]).toMatchObject({ defaultBpm: 112, widget: detached.widget });

    const legacy = { ...detached, widget: { type: 'scale-heatmap' as const, keyIndex: 0, scaleType: 'minor' as const } };
    const edited = prepareMcpRoutineEdit(changeScale, { ...current, blocks: [legacy] }, context);
    expect(edited.blocks[0]?.widget).toMatchObject(settings);
  });

  it('keeps legacy blocks intact and validates edits against the current block IDs', () => {
    const current = { ...prepareMcpRoutine(request, context), updatedAt: '' };
    const edit = { routineId: current.id, expectedUpdatedAt: '' };
    const edited = prepareMcpRoutineEdit({ ...edit, description: 'For rehearsal.' }, current, context);
    expect(edited.blocks).toBe(current.blocks);
    expect(edited.updatedAt).toBeTruthy();
    expect(() => prepareMcpRoutineEdit({ ...edit, blocks: [] }, current, context)).toThrow(/ordered array/);
    expect(() => prepareMcpRoutineEdit({ ...edit, blocks: [{ blockId: 'from-another-routine' }] }, current, context))
      .toThrow(/unavailable in this routine/);
    const sameBlock = { blockId: current.blocks[0]!.id };
    expect(() => prepareMcpRoutineEdit({ ...edit, blocks: [sameBlock, sameBlock] }, current, context))
      .toThrow(/appears more than once/);
  });
});
