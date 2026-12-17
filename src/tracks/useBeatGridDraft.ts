import { useCallback, useEffect, useMemo, useState } from 'react';
import { initialBeatGrid, nearestPulse } from './beatGridEdits';
import { previewBeatGrid, saveBeatGrid, type BeatGridExample, type GridPreview } from './tracksApi';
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
  const [compare, setCompare] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const { past, entry, future } = history;
  const request = entry.grid;
  const [revision] = useState(original.revision ?? 0);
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
          if (!controller.signal.aborted) deliver({ request, error: error.message });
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
  const previous = base?.grid?.pulses ?? request.pulses;
  const changes = useMemo(() => {
    if (!result?.map.grid || result.conflicts.length) return [];
    const next = result.map.grid;
    const indices = next.pulses.flatMap((p, i) => {
      const before = previous[i];
      return p.downbeat !== before?.downbeat ||
        (p.downbeat && (p.inferred_unit ?? 4) !== (before?.inferred_unit ?? 4)) ? [i] : [];
    });
    // Even a fully marked example can finish an unmeasured final bar.
    if (!indices.length && request.rebuild_bars && !next.rebuild_bars) {
      const last = next.pulses.map(p => p.downbeat).lastIndexOf(true);
      if (last >= 0) indices.push(last);
    }
    return indices;
  }, [result, previous, request.rebuild_bars]);
  const reviewing = changes.length > 0;
  const noChanges = !!result && !result.conflicts.length && !reviewing;
  const proposed = reviewing && !compare ? result?.map : undefined;
  const map = proposed ?? rendered?.result?.map ?? original;
  const grid = proposed?.grid ?? base?.grid ?? request;
  const conflicts = current?.result?.conflicts ?? [];
  const ready = Boolean(base && !conflicts.length && !analyzing && !saving);

  const select = useCallback((selected: number) => {
    setHistory(state => ({ ...state, entry: { ...state.entry, selected } }));
    setMessage('');
  }, []);

  function cancelProposal() {
    setProposal(undefined);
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
      past: [...past.slice(-99), entry], entry: { grid: next, selected: entry.selected }, future: [],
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
      setMessage(error instanceof Error ? error.message : String(error));
      setSaving(false);
      return false;
    }
  }

  return {
    grid, map, previous, changes, before: base, after: result?.map, compare, setCompare, saving, reviewing, select,
    selected: entry.selected, canUndo: !!past.length, canRedo: !!future.length, step, edit,
    dirty, save, ready, keepProposal, cancelProposal,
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
