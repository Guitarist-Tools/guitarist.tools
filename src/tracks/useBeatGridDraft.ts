import { useCallback, useEffect, useMemo, useState } from 'react';
import { initialBeatGrid, nearestPulse } from './beatGridEdits';
import { beatGridChanges } from './beatGridReview';
import { BeatMapConflictError, previewBeatGrid, saveBeatGrid, type BeatGridExample, type GridPreview } from './tracksApi';
import type { SongPracticeMap } from './songMarkersMath';
import type { BeatGrid, BeatMap } from './types';

interface Snapshot {
  grid: BeatGrid;
  selected: number;
}

interface History {
  past: Snapshot[];
  entry: Snapshot;
  future: Snapshot[];
}

interface ResponseState {
  request: BeatGrid;
  result?: GridPreview;
  example?: BeatGridExample;
  error?: string;
}

/** Only Apply writes to the engine. A proposal is a temporary layer on top of undo history. */
export function useBeatGridDraft(
  apiBaseUrl: string, jobId: string, original: BeatMap, practice: SongPracticeMap,
  start: number, onSave: (map: BeatMap) => void,
) {
  const [initial] = useState(() => initialBeatGrid(original, practice));
  const [history, setHistory] = useState<History>(() => ({
    past: [], entry: { grid: initial, selected: nearestPulse(initial.pulses, start) }, future: [],
  }));
  const [rendered, setRendered] = useState<ResponseState>();
  const [proposal, setProposal] = useState<ResponseState>();
  const [reviewTime, setReviewTime] = useState<number>();
  const [compare, setCompare] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const { past, entry, future } = history;
  const request = entry.grid;
  const [revision] = useState(original.revision ?? 0);
  // Keep the stale draft intact until the user explicitly discards it.
  const [stale, setStale] = useState(false);
  const dirty = request !== initial;
  const current = rendered?.request === request ? rendered : undefined;
  const analysis = proposal?.request === request ? proposal : undefined;
  const example = analysis?.example;
  const analyzing = !!analysis && !analysis.result && analysis.error === undefined;

  useEffect(() => {
    // A quick undo/redo may restore the last rendered draft. Do not race a
    // delayed, redundant preview against Apply (which increments the revision).
    if (current && !analyzing) return;
    const controller = new AbortController();
    const deliver = analyzing ? setProposal : setRendered;
    const timer = window.setTimeout(() => {
      void previewBeatGrid(apiBaseUrl, jobId, { grid: request, revision }, analyzing, controller.signal, example)
        .then(result => {
          if (!controller.signal.aborted) deliver({ request, result, example });
        })
        .catch((error: Error) => {
          if (controller.signal.aborted) return;
          if (error instanceof BeatMapConflictError) setStale(true);
          deliver({ request, error: error.message });
        });
    }, analyzing ? 0 : 50);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [apiBaseUrl, jobId, request, analyzing, revision, current, example]);

  // Only a usable proposal opens read-only comparison. An empty result or an
  // analysis error must leave the editable draft, its audio and history intact.
  const base = current?.result?.map;
  const result = analysis?.result;
  const changes = useMemo(() => base && result?.map.grid && !result.conflicts.length
    ? beatGridChanges(base, result.map) : [], [base, result]);
  const reviewing = changes.length > 0;
  const noChanges = !!result && !result.conflicts.length && !reviewing;
  const proposed = reviewing && !compare ? result?.map : undefined;
  const map = proposed ?? rendered?.result?.map ?? original;
  const grid = proposed?.grid ?? base?.grid ?? request;
  // Keep the review cursor in song seconds. The original grid may have no pulse at this time.
  const cursor = reviewing && reviewTime != null ? reviewTime : request.pulses[entry.selected]!.time;
  const selected = useMemo(() => reviewing ? nearestPulse(grid.pulses, cursor) : entry.selected,
    [reviewing, grid.pulses, cursor, entry.selected]);
  const conflicts = current?.result?.conflicts ?? [];
  const ready = Boolean(base && !conflicts.length && !analyzing && !saving);

  const select = useCallback((selected: number) => {
    if (reviewing) setReviewTime(grid.pulses[selected]!.time);
    else setHistory(state => ({ ...state, entry: { ...state.entry, selected } }));
    setMessage('');
  }, [reviewing, grid.pulses]);

  function cancelProposal() {
    setProposal(undefined);
    setReviewTime(undefined);
    setCompare(false);
    setMessage('');
  }

  function edit(next: BeatGrid, selected = entry.selected) {
    if (saving || reviewing || next === grid) return;
    cancelProposal();
    setHistory({
      past: [...past.slice(-99), entry], entry: { grid: next, selected }, future: [],
    });
  }

  function keepProposal() {
    if (!ready || !result?.map.grid || !reviewing || compare) return;
    const next = result.map.grid;
    setHistory({
      past: [...past.slice(-99), entry], entry: { grid: next, selected }, future: [],
    });
    cancelProposal();
  }

  function step(direction: -1 | 1) {
    if (saving || reviewing) return;
    cancelProposal();
    if (direction === -1 && past.length) {
      setHistory({ past: past.slice(0, -1), entry: past.at(-1)!, future: [entry, ...future] });
    } else if (direction === 1 && future.length) {
      setHistory({ past: [...past, entry], entry: future[0]!, future: future.slice(1) });
    }
  }

  async function save() {
    if (!dirty || reviewing || !ready) return false;
    cancelProposal();
    setSaving(true);
    try {
      const saved = await saveBeatGrid(apiBaseUrl, jobId, { revision, grid });
      onSave(saved);
      return true;
    } catch (error) {
      if (error instanceof BeatMapConflictError) setStale(true);
      setMessage(error instanceof Error ? error.message : String(error));
      setSaving(false);
      return false;
    }
  }

  return {
    grid, map, changes, cursor, setReviewTime, compare, setCompare, saving, reviewing, select,
    selected, canUndo: !!past.length, canRedo: !!future.length, step, edit,
    dirty, save, ready, stale, keepProposal, cancelProposal,
    analyze: (example?: BeatGridExample) => {
      if (!ready || reviewing) return;
      setMessage('');
      setProposal({ request, example });
    },
    exampleUsed: example && result ? !!result.example_used : undefined,
    analyzing, noChanges, analysisError: analysis?.error || result?.conflicts[0],
    error: current?.error, retry: () => setRendered(undefined),
    conflicts, message, setMessage,
  };
}
