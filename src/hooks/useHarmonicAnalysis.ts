import { useCallback, useRef, useState } from 'react';
import { HarmonicAnalysis, type HarmonicSummary } from '../domain/harmonicAnalysis';
import { useLivePitch } from '../state/useLivePitch';

export function useHarmonicAnalysis(enabled: boolean) {
  const session = useRef(new HarmonicAnalysis());
  const [summary, setSummary] = useState<HarmonicSummary>();
  const { error, isListening } = useLivePitch(enabled, {
    subscribeOnly: true,
    onPickOnset: (ms) => session.current.pick(ms),
    onPitchSample: (midi, ms) => session.current.sample(midi, ms),
  });
  const read = useCallback(() => session.current.read(), []);
  const firstChange = useRef<Parameters<HarmonicAnalysis['chord']>>(undefined);
  const reset = useCallback((resume = false) => {
    session.current = new HarmonicAnalysis();
    if (resume && firstChange.current) session.current.chord(...firstChange.current);
    setSummary(undefined);
  }, []);
  const chord = useCallback((index: number, symbol: string, atMs: number, rootPc?: number) => {
    firstChange.current ??= [index, symbol, atMs, rootPc];
    session.current.chord(index, symbol, atMs, rootPc);
  }, []);
  const stop = useCallback((atMs: number) => {
    firstChange.current = undefined;
    session.current.stop(atMs);
    setSummary(session.current.read());
  }, []);
  return { summary, read, reset, chord, stop, error, isListening };
}
