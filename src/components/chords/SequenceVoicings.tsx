import { useRef, useState, type CSSProperties } from 'react';
import { flushSync } from 'react-dom';
import type { ChordSequence } from '../../domain/chordSequence';
import { chordNeckFrets } from '../../domain/chordSequenceDraft';
import { compactVoicingOptions, solveVoicings, type VoicingOptions } from '../../domain/sequenceVoicings';
import { fromSequence, newStudy, type Study } from '../../domain/studies';
import { inferTuningInstrument } from '../../domain/tuning';
import { useIsPhone } from '../../hooks/useIsPhone';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { StudyPlayer, type StudyPlayerControls } from '../studies/StudyPlayer';
import { Button, ModalDialog } from '../ui/Primitives';
import { SaveVariationDialog } from './SaveVariationDialog';
import styles from './SequenceVoicings.module.css';
import { VoicingFilters } from './VoicingFilters';
import { VoicingRow } from './VoicingRow';

interface Props {
  sequence: ChordSequence;
  onApply: (sequence: ChordSequence) => void;
  study?: Study;
  onOptionsChange?: (options?: VoicingOptions) => void;
  onOpen?: () => void;
  onSavedCopy?: (id: string) => void;
}

function toggle<T>(list: readonly T[] = [], item: T) {
  return list.includes(item) ? list.filter(v => v !== item) : [...list, item];
}

function resolveEffectiveBounds(options: VoicingOptions, numFrets: number, stringCount: number) {
  const from = Math.max(0, Math.min(options.range?.[0] ?? 0, numFrets));
  const to = Math.max(from, Math.min(options.range?.[1] ?? numFrets, numFrets));
  const validStrings = options.strings?.filter(n => n >= 1 && n <= stringCount);
  const effectiveStrings = validStrings?.length ? validStrings : undefined;
  const effectiveOptions: VoicingOptions = { ...options, range: [from, to], strings: effectiveStrings };
  return { from, to, effectiveStrings, effectiveOptions };
}

function comparisonStudy(row: ChordSequence, options: VoicingOptions, study?: Study): Study {
  const cleaned = compactVoicingOptions(options);
  if (study?.harmony) {
    const harmony = { ...study.harmony, sequence: row, variationCycles: undefined };
    if (cleaned) harmony.voicingOptions = cleaned;
    else delete harmony.voicingOptions;
    return {
      ...study,
      harmony,
      views: study.views.includes('chart') ? study.views : [...study.views, 'chart'],
    };
  }
  const base = newStudy(inferTuningInstrument(row.tuning));
  const harmony = { ...fromSequence(base, row), showChordTab: true };
  if (cleaned) harmony.voicingOptions = cleaned;
  return {
    ...base,
    title: row.name,
    tuning: row.tuning,
    strings: row.tuning.midiNotes.map((_, i) => i + 1),
    harmony,
    views: ['chart'],
    click: false,
    countIn: 0,
    loop: options.loop ?? true,
  };
}

interface ComparisonBodyProps {
  sequence: ChordSequence;
  options: VoicingOptions;
  from: number;
  to: number;
  numFrets: number;
  strings: readonly number[];
  effectiveStrings: readonly number[] | undefined;
  phone: boolean;
  results: readonly ChordSequence[];
  selected: number;
  status: string;
  onSelect: (index: number) => void;
  onChange: (patch: VoicingOptions, reset?: boolean) => void;
  onToggleString: (stringNumber: number) => void;
  onSolve: (multiple: boolean) => void;
  onPlay: (row: ChordSequence) => void;
  onApply: (row: ChordSequence) => void;
  onSaveCopy: (row: ChordSequence, title: string) => void;
}

function VoicingComparisonBody({
  sequence, options, from, to, numFrets, strings, effectiveStrings, phone,
  results, selected, status, onSelect, onChange, onToggleString, onSolve, onPlay, onApply, onSaveCopy,
}: ComparisonBodyProps) {
  const { t } = useI18n();
  const { data } = usePractice();
  const { accidentalStyle } = data.exercisePrefs.chords;
  const proposals = results.map((row, index) => {
    const title = t('voicing.proposal', { n: index + 1 });
    const actions = <>
      <Button size="sm" variant="primary" icon="check"
        aria-label={`${t('tabs.applyMeter')} · ${title}`} onClick={() => onApply(row)}>
        {t('tabs.applyMeter')}
      </Button>
      <Button size="sm" icon="bookmark_add"
        aria-label={`${t('voicing.saveAsNew')} · ${title}`} onClick={() => onSaveCopy(row, title)}>
        {t('voicing.saveAsNew')}
      </Button>
    </>;
    return { row, title, actions };
  });
  const paired = phone && proposals[selected];
  const sharedRowProps = {
    tuning: sequence.tuning,
    accidentalStyle,
    leftHanded: !!data.leftHandedMode,
    options,
    onPlay,
    onToggleBassLock: (id: string) => onChange({ lockedBass: toggle(options.lockedBass, id) }),
    onToggleGripLock: (id: string) => onChange({ lockedGrips: toggle(options.lockedGrips, id) }),
  };

  return <>
    <VoicingFilters
      options={options} from={from} to={to} numFrets={numFrets} strings={strings}
      effectiveStrings={effectiveStrings} onChange={onChange} onToggleString={onToggleString}
    />
    <div className={styles.actions}>
      <Button size="sm" variant="primary" icon="auto_awesome" onClick={() => onSolve(false)}>
        {t('voicing.optimize')}
      </Button>
      <Button size="sm" icon="library_music" onClick={() => onSolve(true)}>
        {t('voicing.suggest')}
      </Button>
    </div>
    {paired && <div className={styles.actions}>
      {proposals.length > 1 && <select
        aria-label={`${t('voicing.title')} · ${t('voicing.suggest')}`}
        value={selected}
        onChange={e => onSelect(Number(e.target.value))}
      >
        {proposals.map(({ title }, i) => <option value={i} key={i}>{title}</option>)}
      </select>}
      {paired.actions}
    </div>}
    <p className={styles.status} role="status" aria-live="polite">{status}</p>
    <div className={styles.compare} role="region" aria-label={t('voicing.title')} data-paired={!!paired}
      style={{ '--chords': sequence.chords.length } as CSSProperties}>
      <VoicingRow row={sequence} original title={t('tabs.original')} {...sharedRowProps} />
      {(paired ? [paired] : proposals).map(({ row, title, actions }) => (
        <VoicingRow key={title} row={row} title={title} {...sharedRowProps}>
          {!phone && actions}
        </VoicingRow>
      ))}
    </div>
  </>;
}

/** Interactive voice-leading comparison, audition, and variation saver for chord progressions. */
export function SequenceVoicings({ sequence, onApply, study, onOptionsChange, onOpen, onSavedCopy }: Props) {
  const { t } = useI18n();
  const { data, saveChordSequence } = usePractice();
  const phone = useIsPhone();
  const numFrets = chordNeckFrets(data, sequence.tuning);
  const [open, setOpen] = useState(false);
  const [local, setLocal] = useState<VoicingOptions>({});
  const options = study?.harmony?.voicingOptions ?? local;
  const [results, setResults] = useState<ChordSequence[]>([]);
  const [selected, setSelected] = useState(0);
  const [status, setStatus] = useState('');
  const [preview, setPreview] = useState<Study>();
  const [copy, setCopy] = useState<ChordSequence>();
  const controls = useRef<StudyPlayerControls>(null);
  const strings = sequence.tuning.midiNotes.map((_, i) => i + 1);
  const { from, to, effectiveStrings, effectiveOptions } = resolveEffectiveBounds(
    options, numFrets, sequence.tuning.stringCount,
  );
  const sequenceName = sequence.name.trim() || t('chords.untitled');

  function change(patch: VoicingOptions, reset = false) {
    const next = reset ? undefined : compactVoicingOptions({ ...options, ...patch });
    if (onOptionsChange) onOptionsChange(next);
    else setLocal(next ?? {});
    setResults([]);
    setStatus('');
  }

  function toggleString(stringNumber: number) {
    const toggled = toggle(effectiveStrings ?? strings, stringNumber);
    change({ strings: !toggled.length || toggled.length === strings.length ? undefined : toggled });
  }

  function solve(multiple: boolean) {
    const { best, proposals, blocked } = solveVoicings(sequence, effectiveOptions, numFrets, data.handSpan);
    setSelected(0);
    const rows = multiple ? proposals : best && best === proposals[0] ? [best] : [];
    setResults(rows);
    setStatus(blocked >= 0 ? t('voicing.blocked', { n: blocked + 1 }) :
      rows.length ? '' : t(multiple ? 'voicing.none' : 'voicing.ideal'));
  }

  function audition(row: ChordSequence, play = true) {
    // Mount before the user gesture ends so Web Audio can unlock on iOS.
    flushSync(() => setPreview(comparisonStudy(row, effectiveOptions, study)));
    if (play) controls.current?.play();
  }

  const disabled = !sequence.chords.length;
  return <>
    <Button size="sm" icon="tune" disabled={disabled} onClick={() => {
      onOpen?.(); setResults([]); setStatus(''); setOpen(true);
    }}>{t('voicing.title')}</Button>
    {!study && <Button size="sm" icon="play_arrow" disabled={disabled}
      onClick={() => audition(sequence, false)}>{t('ui.tonePreview')}</Button>}
    {open && <ModalDialog open size="xl"
      dialogClassName={`${styles.panel} ${sequence.chords.length <= 3 ? styles.compact : styles.expanded}`}
      title={`${t('voicing.title')} · ${sequenceName}`} onClose={() => setOpen(false)}>
      <VoicingComparisonBody
        sequence={sequence} options={options} from={from} to={to} numFrets={numFrets}
        strings={strings} effectiveStrings={effectiveStrings} phone={phone}
        results={results} selected={selected} status={status} onSelect={setSelected}
        onChange={change} onToggleString={toggleString} onSolve={solve}
        onPlay={row => audition(row)} onApply={row => { onApply(row); setOpen(false); }}
        onSaveCopy={(row, title) => setCopy({ ...row, name: `${row.name.trim() || t('chords.untitled')} · ${title}` })}
      />
    </ModalDialog>}
    {preview && <ModalDialog open size="xl" dialogClassName={styles.panel}
      title={preview.title.trim() || t('ui.tonePreview')} onClose={() => setPreview(undefined)}>
      <StudyPlayer study={preview} preview controlsRef={controls} />
    </ModalDialog>}
    {copy && <SaveVariationDialog copy={copy} onChangeName={name => setCopy({ ...copy, name })}
      onSave={saved => { onSavedCopy?.(saved.id); saveChordSequence(saved); }}
      onClose={() => setCopy(undefined)} />}
  </>;
}
