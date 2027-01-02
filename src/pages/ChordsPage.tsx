import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SequenceVoicings } from '../components/chords/SequenceVoicings';
import { ChordEditor } from '../components/chords/ChordEditor';
import { ChordGripPicker, FindShapeButton } from '../components/chords/ChordGripPicker';
import { ChordScaleOverlay } from '../components/chords/ChordScaleOverlay';
import { ChordSequenceBar } from '../components/chords/ChordSequenceBar';
import { useSequenceTranspose } from '../components/chords/useSequenceTranspose';
import { Button, ModalDialog } from '../components/ui/Primitives';
import type { ChordSequence, SequenceChord } from '../domain/chordSequence';
import {
  chordNeckFrets,
  createSequenceChord,
  newChordId,
  retuneSequence,
  startSequence,
  type StartingSequence,
} from '../domain/chordSequenceDraft';
import { nearbyChordAlternatives, withChordShape } from '../domain/chordTranspose';
import { DEFAULT_CHORD_SPEC, type ChordShape } from '../domain/chordVoicings';
import { useI18n } from '../i18n/useI18n';
import { useNavigationGuard } from '../state/navigationGuard';
import { usePractice } from '../state/store';
import { PageHeader } from '../components/ui/PageHeader';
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
  // Saving a proposal prepends a library entry. Keep the current draft mounted,
  // while falling back cleanly if initialId was deleted or library hydrates asynchronously.
  const [initialId] = useState(() => library[0]?.id);
  const [savedCopyIds, setSavedCopyIds] = useState<ReadonlySet<string>>(() => new Set());
  const fallback = (initialId ? library.find((item) => item.id === initialId) : undefined)
    ?? library.find((item) => !savedCopyIds.has(item.id));
  const saved = selectedId ? library.find((item) => item.id === selectedId) : fallback;
  const source = saved ?? starter ?? initialDraft;

  useEffect(() => {
    if (!selectedId || saved || starter?.id === selectedId) return;
    const next = new URLSearchParams(params);
    next.delete('sequence');
    setParams(next, { replace: true });
  }, [params, saved, selectedId, setParams, starter?.id]);

  const select = useCallback((id: string) => {
    setParams({ sequence: id }, { replace: true });
  }, [setParams]);

  function begin(kind: StartingSequence) {
    const name = kind === 'dm-f' ? 'Dm/F' : kind === 'minor-ii-v' ? 'F♯m · iiø–V' : t('chords.untitled');
    const next = startSequence(kind, data.guitarTuning, name, defaultFrets);
    setStarter(next);
    select(next.id);
  }

  const noteSavedCopy = useCallback((id: string) => {
    setSavedCopyIds((prev) => new Set(prev).add(id));
  }, []);

  return <SequenceWorkspace key={source.id} source={source} saved={!!saved} begin={begin} select={select} onSavedCopy={noteSavedCopy} />;
}

interface WorkspaceProps {
  readonly source: ChordSequence;
  readonly saved: boolean;
  readonly begin: (kind: StartingSequence) => void;
  readonly select: (id: string) => void;
  readonly onSavedCopy: (id: string) => void;
}

function SequenceWorkspace({ source, saved, begin, select, onSavedCopy }: WorkspaceProps) {
  const { data, saveChordSequence, deleteChordSequence, updateExercisePrefs } = usePractice();
  const { guardAction, setGuard } = useNavigationGuard();
  const { t } = useI18n();
  const [edits, setEdits] = useState<ChordSequence | null>(null);
  const [activeId, setActiveId] = useState(source.chords[0]?.id);
  const [pickerId, setPickerId] = useState<string>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const sequence = edits ?? source;
  const sequenceKey = sequence.key;
  const { accidentalStyle } = data.exercisePrefs.chords;
  const numFrets = chordNeckFrets(data, sequence.tuning);
  const handSpan = data.handSpan;
  const { preview: previewTranspose, commit: commitTranspose, error: transposeError } =
    useSequenceTranspose(sequence, numFrets, accidentalStyle, setEdits, handSpan);
  const index = Math.max(0, sequence.chords.findIndex((item) => item.id === activeId));
  const step = sequence.chords[index];
  const pickerIndex = sequence.chords.findIndex(item => item.id === pickerId);

  const persist = useCallback(() => {
    saveChordSequence({ ...sequence, name: sequence.name.trim() || t('chords.untitled') });
    setEdits(null);
  }, [saveChordSequence, sequence, t]);

  const save = useCallback(() => {
    persist();
    select(sequence.id);
  }, [persist, select, sequence.id]);

  useEffect(() => {
    if (!edits) return;
    setGuard({
      isDirty: true,
      title: t('chords.unsavedTitle'),
      message: t('chords.unsavedMessage'),
      onSave: persist,
      onDiscard: () => setEdits(null),
    });
    return () => setGuard(null);
  }, [edits, persist, setGuard, t]);

  function updateStep(patch: Partial<SequenceChord>) {
    setEdits({ ...sequence, chords: sequence.chords.map((item) => (item.id === step?.id ? { ...item, ...patch } : item)) });
  }

  function chooseShape(id: string, shape: ChordShape) {
    setEdits({
      ...sequence,
      chords: sequence.chords.map(chord => chord.id === id ? withChordShape(chord, shape, sequence.tuning) : chord),
    });
  }

  function addStep() {
    const next = step
      ? { ...step, id: newChordId() }
      : createSequenceChord(
        sequenceKey ? { ...DEFAULT_CHORD_SPEC, rootPc: sequenceKey.rootPc, quality: sequenceKey.mode } : DEFAULT_CHORD_SPEC,
        sequence.tuning,
        numFrets,
      );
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
      <PageHeader
        title={t('nav.chords')}
        subtitle={t('chords.subtitle')}
        stackActionsOnPhone
        actions={
          <div className={styles.actions}>
            <select aria-label={t('chords.open')} value="" onChange={(event) => open(event.target.value)}>
              <option value="" disabled>{t('chords.open')}…</option>
              <option value="blank">{t('chords.new')}</option>
              {!!data.chordSequences.length && (
                <optgroup label={t('chords.library')}>
                  {data.chordSequences.map((item) => (
                    <option key={item.id} value={`saved:${item.id}`}>{item.name}</option>
                  ))}
                </optgroup>
              )}
              <optgroup label={t('chords.examples')}>
                <option value="dm-f">Dm/F</option>
                <option value="minor-ii-v">F♯m · iiø–V</option>
              </optgroup>
            </select>
            <Button size="sm" variant="primary" icon="save" onClick={save} disabled={saved && !edits}>
              {saved && !edits ? t('common.saved') : t('common.save')}
            </Button>
            {saved && (
              <Button
                size="sm"
                variant="danger"
                icon="delete"
                aria-label={t('chords.delete')}
                onClick={() => setConfirmDelete(true)}
              />
            )}
          </div>
        }
      />

      <ChordSequenceBar
        sequence={sequence}
        accidentalStyle={accidentalStyle}
        leftHanded={data.leftHandedMode === true}
        activeIndex={index}
        activeStepId={step?.id}
        onNameChange={(name) => setEdits({ ...sequence, name })}
        onPreviewTranspose={previewTranspose}
        onConfirmTranspose={commitTranspose}
        transposeError={transposeError}
        getAlternatives={(chord) => nearbyChordAlternatives(chord, sequence.tuning, numFrets, undefined, handSpan)}
        onChooseShape={chooseShape}
        onFindShape={setPickerId}
        onTuningChange={(tuning) => setEdits(retuneSequence(sequence, tuning, chordNeckFrets(data, tuning), handSpan))}
        onAccidentalStyleChange={(style) => updateExercisePrefs('chords', { accidentalStyle: style })}
        onSelectStep={setActiveId}
        onAddStep={addStep}
        onMoveStep={moveStep}
        onRemoveStep={removeStep}
      >
        <SequenceVoicings sequence={sequence} onApply={setEdits} onSavedCopy={onSavedCopy} />
      </ChordSequenceBar>

      {pickerId !== undefined && pickerIndex >= 0 && (
        <ChordGripPicker sequence={sequence} index={pickerIndex} accidentalStyle={accidentalStyle}
          onChoose={shape => chooseShape(pickerId, shape)} close={() => setPickerId(undefined)} />
      )}
      {step && (
        <>
          <ChordEditor
            key={step.id}
            shapeActions={<FindShapeButton onClick={() => setPickerId(step.id)} />}
            sourceFrets={step.sourceFrets}
            tuning={sequence.tuning}
            accidentalStyle={accidentalStyle}
            chord={step.spec}
            frets={step.frets}
            numFrets={numFrets}
            handSpan={handSpan}
            initialPalette={data.workspaceMode?.profile === 'advanced' ? 'jazz' : 'classic'}
            leftHanded={data.leftHandedMode}
            onChordChange={(spec, frets, sourceFrets) => updateStep({ spec, frets, sourceFrets })}
            onShapeChange={(frets, sourceFrets) => updateStep({ frets, sourceFrets })}
          />
          <ChordScaleOverlay
            value={step.overlay}
            onChange={(overlay) => updateStep({ overlay })}
            chord={step.spec}
            accidentalStyle={accidentalStyle}
            tuning={sequence.tuning}
            frets={step.frets}
            numFrets={numFrets}
            leftHanded={data.leftHandedMode}
          />
        </>
      )}
      <ModalDialog
        open={confirmDelete}
        title={t('chords.delete')}
        onClose={() => setConfirmDelete(false)}
        footer={
          <>
            <Button variant="secondary" autoFocus onClick={() => setConfirmDelete(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirmDelete(false);
                deleteChordSequence(source.id);
                begin('blank');
              }}
            >
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p className={styles.modalText}>
          {t('ui.deleteItem', { name: sequence.name })} {t('ui.deleteWarning')}
        </p>
      </ModalDialog>
    </div>
  );
}
