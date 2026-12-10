import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChordEditor } from '../components/chords/ChordEditor';
import { ChordScaleOverlay } from '../components/chords/ChordScaleOverlay';
import { TabTuningControl } from '../components/tabs/TabTuningControl';
import { Button, ModalDialog } from '../components/ui/Primitives';
import type { ChordSequence, SequenceChord } from '../domain/chordSequence';
import { chordNeckFrets, createSequenceChord, newChordId, retuneSequence, startSequence, type StartingSequence } from '../domain/chordSequenceDraft';
import { CHORD_NOTE_NAMES, DEFAULT_CHORD_SPEC, formatChordSymbol } from '../domain/chordVoicings';
import { resolveHarmonicCollection } from '../domain/scaleCatalog';
import { useI18n } from '../i18n/useI18n';
import { useNavigationGuard } from '../state/navigationGuard';
import { usePractice } from '../state/store';
import styles from './ChordsPage.module.css';

export default function ChordsPage() {
  const { data } = usePractice();
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const defaultFrets = chordNeckFrets(data, data.guitarTuning);
  const initialDraft = useMemo(() => ({
    ...startSequence('dm-f', data.guitarTuning, 'Dm/F', defaultFrets),
    key: null,
  }), [data.guitarTuning, defaultFrets]);
  const [starter, setStarter] = useState<ChordSequence | null>(null);
  const library = data.chordSequences;
  const selectedId = params.get('sequence');
  const saved = library.find((item) => item.id === selectedId) ?? (!selectedId ? library[0] : undefined);
  const source = saved ?? starter ?? initialDraft;

  function begin(kind: StartingSequence) {
    const name = kind === 'dm-f' ? 'Dm/F' : kind === 'minor-ii-v' ? 'F♯m · iiø–V' : t('chords.untitled');
    const next = startSequence(kind, data.guitarTuning, name, defaultFrets);
    setStarter(next);
    select(next.id);
  }

  const select = useCallback((id: string) => {
    setParams({ sequence: id }, { replace: true });
  }, [setParams]);

  return <SequenceWorkspace key={source.id} source={source} saved={!!saved} begin={begin} select={select} />;
}

interface WorkspaceProps {
  source: ChordSequence;
  saved: boolean;
  begin: (kind: StartingSequence) => void;
  select: (id: string) => void;
}

function SequenceWorkspace({ source, saved, begin, select }: WorkspaceProps) {
  const { data, saveChordSequence, deleteChordSequence } = usePractice();
  const { guardAction, setGuard } = useNavigationGuard();
  const { t } = useI18n();
  const [edits, setEdits] = useState<ChordSequence | null>(null);
  const [activeId, setActiveId] = useState(source.chords[0]?.id);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const sequence = edits ?? source;
  const sequenceKey = sequence.key;
  const numFrets = chordNeckFrets(data, sequence.tuning);
  const index = Math.max(0, sequence.chords.findIndex((item) => item.id === activeId));
  const step = sequence.chords[index];

  const save = useCallback(() => {
    saveChordSequence({ ...sequence, name: sequence.name.trim() || t('chords.untitled') });
    select(sequence.id);
    setEdits(null);
  }, [saveChordSequence, select, sequence, t]);

  useEffect(() => {
    if (!edits) return;
    setGuard({
      isDirty: true, title: t('chords.unsavedTitle'), message: t('chords.unsavedMessage'),
      onSave: save, onDiscard: () => setEdits(null),
    });
    return () => setGuard(null);
  }, [edits, save, setGuard, t]);

  function updateStep(patch: Partial<SequenceChord>) {
    setEdits({ ...sequence, chords: sequence.chords.map((item) => item.id === step?.id ? { ...item, ...patch } : item) });
  }

  function addStep() {
    const next = step
      ? { ...step, id: newChordId() }
      : createSequenceChord(sequenceKey
        ? { ...DEFAULT_CHORD_SPEC, rootPc: sequenceKey.rootPc, quality: sequenceKey.mode }
        : DEFAULT_CHORD_SPEC, sequence.tuning, numFrets);
    const chords = [...sequence.chords];
    chords.splice(index + 1, 0, next);
    setEdits({ ...sequence, chords });
    setActiveId(next.id);
  }

  function moveStep(offset: number) {
    if (!step || index + offset < 0 || index + offset >= sequence.chords.length) return;
    const chords = [...sequence.chords];
    chords.splice(index, 1);
    chords.splice(index + offset, 0, step);
    setEdits({ ...sequence, chords });
  }

  function removeStep() {
    if (!step || sequence.chords.length < 2) return;
    const chords = sequence.chords.filter((item) => item.id !== step.id);
    setEdits({ ...sequence, chords });
    setActiveId(chords[Math.min(index, chords.length - 1)]?.id);
  }

  function open(value: string) {
    if (value === 'delete') {
      setConfirmDelete(true);
      return;
    }
    guardAction(() => {
      if (value === 'blank' || value === 'dm-f' || value === 'minor-ii-v') begin(value);
      else if (value.startsWith('saved:')) select(value.slice(6));
    });
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1>{t('nav.chords')}</h1>
        <div className={styles.actions}>
          <select aria-label={t('chords.open')} value="" onChange={(event) => open(event.target.value)}>
            <option value="" disabled>{t('chords.open')}…</option>
            <option value="blank">{t('chords.new')}</option>
            {!!data.chordSequences.length && (
              <optgroup label={t('chords.library')}>
                {data.chordSequences.map((item) => <option key={item.id} value={`saved:${item.id}`}>{item.name}</option>)}
              </optgroup>
            )}
            <optgroup label={t('chords.examples')}>
              <option value="dm-f">Dm/F</option>
              <option value="minor-ii-v">F♯m · iiø–V</option>
            </optgroup>
            {saved && <option value="delete">{t('chords.delete')}</option>}
          </select>
          <Button size="sm" variant="primary" icon="save" onClick={save} disabled={saved && !edits}>
            {saved && !edits ? t('common.saved') : t('common.save')}
          </Button>
        </div>
      </header>

      <section className={styles.sequence} aria-label={t('chords.sequence')}>
        <div className={styles.settings}>
          <label className={styles.name}>
            <span>{t('chords.sequence')}</span>
            <input value={sequence.name} onChange={(event) => setEdits({ ...sequence, name: event.target.value })} />
          </label>
          <div className={styles.field}>
            <span>{t('chords.key')}</span>
            <div className={styles.key}>
              <select aria-label={t('chords.key')} value={sequenceKey?.rootPc ?? ''}
                onChange={(event) => {
                  const root = event.target.value;
                  const key = root === '' ? null : { rootPc: Number(root), mode: sequenceKey?.mode ?? 'major' };
                  setEdits({ ...sequence, key });
                }}>
                <option value="">{t('chords.noFixedKey')}</option>
                {CHORD_NOTE_NAMES.map((note, pc) => <option key={pc} value={pc}>{note}</option>)}
              </select>
              {sequenceKey && (
                <select aria-label={t('chords.tonality')} value={sequenceKey.mode}
                  onChange={(event) => setEdits({ ...sequence, key: { ...sequenceKey, mode: event.target.value === 'minor' ? 'minor' : 'major' } })}>
                  <option value="major">{t('chords.major')}</option>
                  <option value="minor">{t('chords.minor')}</option>
                </select>
              )}
            </div>
          </div>
          <div className={styles.field}>
            <span>{t('chords.tuning')}</span>
            <TabTuningControl value={sequence.tuning} tuningLabel={t('chords.tuning')}
              onChange={(tuning) => setEdits(retuneSequence(sequence, tuning, chordNeckFrets(data, tuning)))} />
          </div>
        </div>

        <ol className={styles.steps} aria-label={t('chords.sequence')}>
          {sequence.chords.map((item, i) => (
            <li key={item.id}>
              <button type="button" className={styles.step} aria-current={item.id === step?.id ? 'step' : undefined}
                aria-label={`${i + 1}. ${formatChordSymbol(item.spec)}`} onClick={() => setActiveId(item.id)}>
                <span className={styles.stepHeading}><span>{i + 1}</span><strong>{formatChordSymbol(item.spec)}</strong></span>
                <span className={styles.frets}>{item.frets ? [...item.frets].reverse().map((fret) => fret ?? 'x').join(' ') : t('chords.noShape')}</span>
                {item.overlay && <span className={styles.scaleName}>{resolveHarmonicCollection(item.overlay).displayTitle}</span>}
              </button>
            </li>
          ))}
        </ol>
        <div className={styles.actions}>
          <Button size="sm" icon="add" onClick={addStep}>{t('chords.add')}</Button>
          <Button size="sm" variant="ghost" icon="arrow_back" title={t('chords.earlier')} aria-label={t('chords.earlier')}
            disabled={index <= 0} onClick={() => moveStep(-1)} />
          <Button size="sm" variant="ghost" icon="arrow_forward" title={t('chords.later')} aria-label={t('chords.later')}
            disabled={index >= sequence.chords.length - 1} onClick={() => moveStep(1)} />
          <Button size="sm" variant="ghost" icon="remove" title={t('chords.remove')} aria-label={t('chords.remove')}
            disabled={sequence.chords.length <= 1} onClick={removeStep} />
        </div>
      </section>

      {step && (
        <>
          <ChordEditor key={step.id} sourceFrets={step.sourceFrets} tuning={sequence.tuning} chord={step.spec} frets={step.frets} numFrets={numFrets}
            initialPalette={data.workspaceMode?.profile === 'advanced' ? 'jazz' : 'classic'}
            leftHanded={data.leftHandedMode}
            onChordChange={(spec, frets, sourceFrets) => updateStep({ spec, frets, sourceFrets })}
            onShapeChange={(frets, sourceFrets) => updateStep({ frets, sourceFrets })} />
          <ChordScaleOverlay value={step.overlay} onChange={(overlay) => updateStep({ overlay })}
            rootPc={step.spec.rootPc} tuning={sequence.tuning} frets={step.frets}
            numFrets={numFrets} leftHanded={data.leftHandedMode} />
        </>
      )}
      <ModalDialog open={confirmDelete} title={t('chords.delete')} onClose={() => setConfirmDelete(false)}
        footer={<div className={styles.actions}>
          <Button onClick={() => setConfirmDelete(false)}>{t('common.cancel')}</Button>
          <Button variant="danger" onClick={() => {
            deleteChordSequence(source.id);
            begin('blank');
          }}>{t('common.delete')}</Button>
        </div>}>
        <p>{sequence.name}</p>
      </ModalDialog>
    </div>
  );
}
