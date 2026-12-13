import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { validateMaterial, type TabMaterial } from '../../domain/studies';
import { retuneTab } from '../../domain/studyTuning';
import { recomputeBarsMidiForTuning } from '../../domain/tabModel';
import { audition, fillGaps } from '../../domain/transcription';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/locales/en';
import { useNavigationGuard } from '../../state/navigationGuard';
import {
  canSuggestTab, MAX_SUGGESTION_BARS, MAX_SUGGESTION_SECONDS, suggestTab, TranscriptionEngineUnavailable,
} from '../../tracks/transcriptionExtractor';
import { TabTuningControl } from '../tabs/TabTuningControl';
import { Button, ModalDialog } from '../ui/Primitives';
import styles from './Transcription.module.css';

const TabBuilderEditor = lazy(() => import('../tabBuilder/TabBuilderEditor').then(m => ({default:m.TabBuilderEditor})));

export function ScoreEditor({tab, anchors, update, review}: {
  tab: TabMaterial; anchors?: Record<number, number>; review?: boolean;
  update: (tab: TabMaterial, anchors?: Record<number, number>) => void;
}) {
  const {t} = useI18n();
  const [warning, setWarning] = useState<TranslationKey>();
  function apply(next?: TabMaterial, nextAnchors = anchors) {
    if (!next) return setWarning('study.tabNeedsStrings');
    if (!validateMaterial(next)) return setWarning('study.invalid');
    setWarning(undefined);
    // Undo and clipboard snapshots can predate a tuning change. Keep the frets.
    const stalePitch = next.bars.some(bar => bar.columns.some(col => col.notes.some(note =>
      note.midiNote !== next.tuning.midiNotes[note.stringIndex]! + note.fret)));
    update(stalePitch ? {...next, bars:recomputeBarsMidiForTuning(next.bars, next.tuning)} : next, nextAnchors);
  }
  return <div className={styles.stack}>
    {!review && <TabTuningControl value={tab.tuning} instrument={tab.instrument} lockInstrument
      onChange={tuning => apply(retuneTab(tab, tuning))}/>}
    {warning && <p role="alert">{t(warning)}</p>}
    <TabBuilderEditor key={tab.tuning.stringCount} compact="study" bars={tab.bars} barAnchors={anchors}
      activeTrackInstrument={tab.instrument}
      capo={tab.capo} bpm={tab.bpm} tuning={tab.tuning}
      onChangeBars={(bars, _score, pins) => apply({...tab, bars}, pins)}
      onChangeBpm={bpm => apply({...tab, bpm})}
      onChangeCapo={review ? undefined : capo => apply({...tab, capo})}/>
  </div>;
}

interface SuggestionProps {
  buffer: AudioBuffer | null;
  tab: TabMaterial;
  times: number[];
  editedAt: string;
  pause: () => void;
  accept: (next: TabMaterial) => void;
}

export function Suggestions({buffer, tab, times, editedAt, pause, accept}: SuggestionProps) {
  const {t} = useI18n();
  const [open, setOpen] = useState(false);
  if (!canSuggestTab() || !buffer) return null;
  return <>
    <Button size="sm" icon="auto_awesome" onClick={() => { pause(); setOpen(true); }}>{t('transcription.suggest')}</Button>
    {open && <Review tab={tab} times={times} editedAt={editedAt} buffer={buffer} accept={accept} close={() => setOpen(false)}/>}
  </>;
}

function Review({buffer, tab, times, editedAt, close, accept}: Omit<SuggestionProps, 'pause'|'buffer'> & {
  close: () => void; buffer: AudioBuffer;
}) {
  const {t} = useI18n();
  const { setGuard } = useNavigationGuard();
  const [request, setRequest] = useState<AbortController>();
  const [draft, setDraft] = useState<TabMaterial>();
  const [error, setError] = useState<TranslationKey>();
  // Sync deserializes fresh objects even when only the playhead changed.
  const [source] = useState({editedAt, times, buffer});
  const stale = source.editedAt !== editedAt || source.buffer !== buffer || source.times.length !== times.length ||
    source.times.some((value,i) => times[i] !== value);
  const tooLong = times.at(-1)! - times[0]! > MAX_SUGGESTION_SECONDS || tab.bars.length > MAX_SUGGESTION_BARS
    || tab.bars.reduce((n,b) => n + b.stepsPerBar, 0) > 4096;
  const sameGrid = Boolean(draft && draft.bars.length === tab.bars.length && draft.bars.every((bar,i) => {
    const original = tab.bars[i]!;
    return bar.stepsPerBar === original.stepsPerBar && (bar.beats ?? 4) === (original.beats ?? 4)
      && (bar.beatType ?? 4) === (original.beatType ?? 4);
  }));
  const merged = useMemo(
    () => (draft && sameGrid ? fillGaps(tab, draft.bars) : undefined),
    [draft, sameGrid, tab],
  );
  const changed = Boolean(merged?.bars.some((bar,i) => bar !== tab.bars[i]));
  const dismiss = useCallback(() => {
    setGuard(null);
    close();
  }, [close, setGuard]);
  useEffect(() => () => request?.abort(), [request]);
  useEffect(() => {
    if (!draft) {
      setGuard(null);
      return;
    }
    setGuard({
      isDirty: true,
      title: t('transcription.suggest'),
      message: t('guard.message'),
      keepLabel: t('guard.keepEditing'),
      discardLabel: t('tabs.discard'),
      onSave: merged && changed && !stale
        ? () => {
            accept(merged);
            setGuard(null);
            close();
            return true;
          }
        : null,
      onDiscard: dismiss,
    });
    return () => setGuard(null);
  }, [accept, changed, close, dismiss, draft, merged, setGuard, stale, t]);
  const generate = async () => {
    const controller = new AbortController();
    setRequest(controller);
    setError(undefined);
    try {
      const bars = await suggestTab(buffer, tab, times, controller.signal);
      if (!controller.signal.aborted) {
        if (!bars.some(bar => bar.columns.some(c => c.notes.length))) setError('transcription.noNotes');
        else setDraft(audition(tab, bars, times));
      }
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof TranscriptionEngineUnavailable
        ? 'transcription.unavailable' : 'transcription.failed');
    } finally {
      if (!controller.signal.aborted) setRequest(undefined);
    }
  };
  return <ModalDialog open size="xl" title={t('transcription.suggest')} dismissible={!draft && !request}
    onClose={() => { if (!draft && !request) dismiss(); }} footer={<>
    <Button onClick={dismiss}>{t(draft ? 'tabs.discard' : 'common.cancel')}</Button>
    {draft
      ? <Button variant="primary" disabled={stale || !changed} onClick={() => {
          if (merged && changed && !stale) { accept(merged); dismiss(); }
        }}>{t('transcription.accept')}</Button>
      : <Button variant="primary" disabled={stale || !!request || tooLong} onClick={() => void generate()}>
        {t(request ? 'common.loading' : 'transcription.generate')}
      </Button>}
  </>}>
    <div className={styles.stack}>
      {stale ? <p role="alert">{t('study.stale')}</p> : tooLong
        ? <p role="alert">{t('transcription.limit')}</p>
        : <p>{t(draft ? 'transcription.review' : 'transcription.assist')}</p>}
      {error && <p role="alert">{t(error)}</p>}
      {draft && !stale && <Suspense fallback={<p role="status">{t('common.loading')}</p>}>
        <ScoreEditor tab={draft} update={setDraft} review />
        {!sameGrid ? <p role="alert">{t('transcription.grid')}</p>
          : !changed && <p role="status">{t('transcription.noGaps')}</p>}
      </Suspense>}
    </div>
  </ModalDialog>;
}
