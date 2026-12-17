import { useCallback, useEffect, useMemo, useState } from 'react';
import { initialBeatGrid, nearestPulse } from './beatGridEdits';
import { previewBeatGrid, saveBeatGrid, type GridPreview } from './tracksApi';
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
  const [reanalyze, setReanalyze] = useState(false);
  const [compare, setCompare] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const { past, entry, future } = history;
  const request = entry.grid;
  const [revision] = useState(original.revision ?? 0);
  const dirty = request !== initial;
  const response = reanalyze ? proposal : rendered;
  const current = response?.request === request ? response : undefined;

  useEffect(() => {
    // A quick undo/redo may restore the last rendered draft. Do not race a
    // delayed, redundant preview against Apply (which increments the revision).
    if (current) return;
    const controller = new AbortController();
    const deliver = reanalyze ? setProposal : setRendered;
    const timer = window.setTimeout(() => {
      void previewBeatGrid(apiBaseUrl, jobId, { grid: request, revision }, reanalyze, controller.signal)
        .then(result => {
          if (!controller.signal.aborted) deliver({ request, result });
        })
        .catch((error: Error) => {
          if (!controller.signal.aborted) deliver({ request, error: error.message });
        });
    }, reanalyze ? 0 : 50);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [apiBaseUrl, jobId, request, reanalyze, revision, current]);

  const result = current?.result;
  const conflicts = result?.conflicts ?? [];
  const base = rendered?.request === request ? rendered.result?.map : undefined;
  // Keep playing the last rendered grid while the local engine projects a new edit.
  const map = (compare ? base : result?.map) ?? rendered?.result?.map ?? original;
  const grid = (compare ? base : result?.map)?.grid ?? base?.grid ?? request;
  const ready = Boolean(result && !conflicts.length && !saving);
  const previous = base?.grid?.pulses ?? request.pulses;
  const changes = useMemo(() => reanalyze ? result?.map.grid?.pulses.flatMap((p, i) =>
    p.downbeat === previous[i]?.downbeat ? [] : [i]) ?? [] : [], [reanalyze, result, previous]);

  const select = useCallback((selected: number) => {
    setHistory(state => ({ ...state, entry: { ...state.entry, selected } }));
    setMessage('');
  }, []);

  function cancelProposal() {
    setReanalyze(false);
    setProposal(undefined);
    setCompare(false);
    setMessage('');
  }

  function edit(next: BeatGrid, selected = entry.selected) {
    if (saving || reanalyze || next === grid) return;
    setMessage('');
    setHistory({
      past: [...past.slice(-99), entry], entry: { grid: next, selected }, future: [],
    });
  }

  function keepProposal() {
    if (!ready || !result?.map.grid || !reanalyze) return;
    const next = result.map.grid;
    setHistory({
      past: [...past.slice(-99), entry], entry: { grid: next, selected: entry.selected }, future: [],
    });
    cancelProposal();
  }

  function step(direction: -1 | 1) {
    if (saving || reanalyze) return;
    setMessage('');
    if (direction === -1 && past.length) {
      setHistory({ past: past.slice(0, -1), entry: past.at(-1)!, future: [entry, ...future] });
    } else if (direction === 1 && future.length) {
      setHistory({ past: [...past, entry], entry: future[0]!, future: future.slice(1) });
    }
  }

  async function save() {
    if (!dirty || reanalyze || !ready) return false;
    setSaving(true);
    setMessage('');
    try {
      const saved = await saveBeatGrid(apiBaseUrl, jobId, { revision, grid });
      onSave(saved);
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
      setSaving(false);
      return false;
    }
  }

  return {
    grid, map, previous, changes, before: base, after: result?.map, compare, setCompare, saving, reanalyze, select,
    selected: entry.selected, canUndo: !!past.length, canRedo: !!future.length, step, edit,
    dirty, save, ready, keepProposal, cancelProposal,
    analyze: () => { setMessage(''); setReanalyze(true); },
    error: current?.error, retry: () => reanalyze ? setProposal(undefined) : setRendered(undefined),
    pending: !current, conflicts, message, setMessage,
  };
}
