import { normalizeChordSequences, type ChordSequence } from '../domain/chordSequence';
import { inferTuningInstrument } from '../domain/tuning';
import { assertArgumentKeys, boundedInteger, creationId, McpToolError, optionalInteger, optionalString } from './arguments';
import type { ToolContext } from './tools';

type Args = Record<string, unknown>;

function activeSequences(context: ToolContext): ChordSequence[] {
  const instrument = context.mode.instrument.id;
  return context.data.chordSequences.filter((seq) => inferTuningInstrument(seq.tuning) === instrument);
}

function findSequence(context: ToolContext, sequenceId: unknown): ChordSequence {
  const id = optionalString(sequenceId, 'sequenceId')?.trim();
  const found = id ? activeSequences(context).find((seq) => seq.id === id) : undefined;
  if (!found) {
    throw new McpToolError('Choose a sequenceId in the active instrument from list_chord_sequences.');
  }
  return found;
}

function summarize(seq: ChordSequence) {
  return {
    sequenceId: seq.id,
    name: seq.name,
    key: seq.key,
    chordCount: seq.chords.length,
    tuning: seq.tuning,
    updatedAt: seq.updatedAt ?? '',
  };
}

function validateSequenceInput(
  raw: { id: string; name: unknown; key: unknown; tuning: unknown; chords: unknown; updatedAt: string },
  instrument: string,
): ChordSequence {
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.trim().length > 160) {
    throw new McpToolError('name must be a non-empty string (maximum 160 characters).');
  }
  if (!Array.isArray(raw.chords) || raw.chords.length === 0 || raw.chords.length > 256) {
    throw new McpToolError('chords must be an array of 1–256 chord entries.');
  }
  const withIds = raw.chords.map((chord, index) => {
    if (!chord || typeof chord !== 'object' || Array.isArray(chord)) {
      throw new McpToolError(`chords[${index}] must be an object.`);
    }
    const entry = chord as Record<string, unknown>;
    return {
      overlay: null,
      ...entry,
      id: typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : `chord-${index}`,
    };
  });
  const normalized = normalizeChordSequences([{ ...raw, name: raw.name.trim(), chords: withIds }])[0];
  if (!normalized || normalized.chords.length !== withIds.length) {
    throw new McpToolError('Invalid chord sequence. Check tuning, key, chord specs, frets, and unique chord IDs.');
  }
  if (inferTuningInstrument(normalized.tuning) !== instrument) {
    throw new McpToolError('Chord sequence tuning must match the active instrument.');
  }
  return normalized;
}

function listSequences(context: ToolContext, args: Args) {
  assertArgumentKeys(args, ['query', 'offset', 'limit']);
  const query = optionalString(args.query, 'query')?.trim().toLowerCase() ?? '';
  const offset = boundedInteger(optionalInteger(args.offset, 'offset') ?? 0, 'offset', 0);
  const limit = boundedInteger(optionalInteger(args.limit, 'limit') ?? 20, 'limit', 1, 50);
  const matches = activeSequences(context).filter((seq) => seq.name.toLowerCase().includes(query));
  const end = Math.min(matches.length, offset + limit);
  return {
    instrument: context.mode.instrument.id,
    total: matches.length,
    nextOffset: end < matches.length ? end : null,
    sequences: matches.slice(offset, end).map(summarize),
  };
}

export async function chordSequenceTool(tool: string, args: Args, context: ToolContext) {
  if (tool === 'list_chord_sequences') return listSequences(context, args);
  if (tool === 'read_chord_sequence') {
    assertArgumentKeys(args, ['sequenceId']);
    return findSequence(context, args.sequenceId);
  }
  const instrument = context.mode.instrument.id;
  if (tool === 'create_chord_sequence') {
    assertArgumentKeys(args, ['requestId', 'name', 'key', 'tuning', 'chords']);
    const id = await creationId(args.requestId, 'seq');
    const existing = context.data.chordSequences.find((seq) => seq.id === id);
    if (existing) {
      if (inferTuningInstrument(existing.tuning) !== instrument) {
        throw new McpToolError('This requestId is unavailable. Choose a new requestId.');
      }
      return existing;
    }
    const sequence = validateSequenceInput({
      id,
      name: args.name,
      key: args.key ?? null,
      tuning: args.tuning ?? context.data.guitarTuning,
      chords: args.chords,
      updatedAt: new Date().toISOString(),
    }, instrument);
    const saved = await context.persistPracticeChange((latest) => {
      if (latest.chordSequences.some((seq) => seq.id === id)) return latest;
      if (latest.workspaceMode !== context.data.workspaceMode) {
        throw new McpToolError('The instrument changed. Refresh and retry.');
      }
      return { ...latest, chordSequences: [sequence, ...latest.chordSequences] };
    });
    const stored = saved.chordSequences.find((seq) => seq.id === id);
    if (!stored || inferTuningInstrument(stored.tuning) !== instrument) {
      throw new McpToolError('This requestId is unavailable. Choose a new requestId.');
    }
    return stored;
  }
  if (tool === 'edit_chord_sequence') {
    assertArgumentKeys(args, ['sequenceId', 'expectedUpdatedAt', 'name', 'key', 'tuning', 'chords']);
    const prior = findSequence(context, args.sequenceId);
    if (typeof args.expectedUpdatedAt !== 'string' || args.expectedUpdatedAt !== (prior.updatedAt ?? '')) {
      throw new McpToolError('The chord sequence changed. Read it again before editing.');
    }
    if (args.name === undefined && args.key === undefined && args.tuning === undefined && args.chords === undefined) {
      throw new McpToolError('Supply at least one field to edit.');
    }
    const now = Date.now();
    const updatedAt = new Date(Math.max(now, (Date.parse(prior.updatedAt ?? '') || 0) + 1)).toISOString();
    const next = validateSequenceInput({
      id: prior.id,
      name: args.name ?? prior.name,
      key: args.key === undefined ? prior.key : args.key,
      tuning: args.tuning ?? prior.tuning,
      chords: args.chords ?? prior.chords,
      updatedAt,
    }, instrument);
    const saved = await context.persistPracticeChange((latest) => {
      const current = latest.chordSequences.find((seq) => seq.id === prior.id);
      if (!current || inferTuningInstrument(current.tuning) !== instrument || (current.updatedAt ?? '') !== (prior.updatedAt ?? '')) {
        throw new McpToolError('The chord sequence changed. Read it again before editing.');
      }
      return {
        ...latest,
        chordSequences: latest.chordSequences.map((seq) => seq.id === prior.id ? next : seq),
      };
    });
    return saved.chordSequences.find((seq) => seq.id === prior.id) ?? next;
  }
  // delete_chord_sequence
  assertArgumentKeys(args, ['sequenceId', 'expectedUpdatedAt']);
  const prior = findSequence(context, args.sequenceId);
  if (typeof args.expectedUpdatedAt !== 'string' || args.expectedUpdatedAt !== (prior.updatedAt ?? '')) {
    throw new McpToolError('The chord sequence changed. Read it again before deleting.');
  }
  await context.persistPracticeChange((latest) => {
    const current = latest.chordSequences.find((seq) => seq.id === prior.id);
    if (!current || inferTuningInstrument(current.tuning) !== instrument || (current.updatedAt ?? '') !== (prior.updatedAt ?? '')) {
      throw new McpToolError('The chord sequence changed. Read it again before deleting.');
    }
    return {
      ...latest,
      chordSequences: latest.chordSequences.filter((seq) => seq.id !== prior.id),
    };
  });
  return { deleted: true, sequenceId: prior.id, name: prior.name };
}
