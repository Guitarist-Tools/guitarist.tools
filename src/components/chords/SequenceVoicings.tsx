import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { formatChordNote, formatChordSymbol, formatFretTab } from '../../domain/chordCatalog';
import type { ChordSequence } from '../../domain/chordSequence';
import { chordNeckFrets, newChordId } from '../../domain/chordSequenceDraft';
import { gripPitches, solveVoicings, type VoicingOptions } from '../../domain/sequenceVoicings';
import { fromSequence, newStudy, type Study } from '../../domain/studies';
import { inferTuningInstrument } from '../../domain/tuning';
import { useIsPhone } from '../../hooks/useIsPhone';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { StudyPlayer, type StudyPlayerControls } from '../studies/StudyPlayer';
import { showAppToast } from '../ui/AppToast';
import { Button, ModalDialog } from '../ui/Primitives';
import { chordDiagram } from './chordDiagram';
import { ChordShapeThumbnail } from './ChordShapeThumbnail';
import styles from './SequenceVoicings.module.css';

interface Props {
  sequence: ChordSequence;
  onApply: (sequence: ChordSequence) => void;
  study?: Study;
  onOptionsChange?: (options: VoicingOptions) => void;
  onOpen?: () => void;
}

function toggle<T>(list: readonly T[] = [], item: T) {
  return list.includes(item) ? list.filter(v => v !== item) : [...list, item];
}

function comparisonStudy(row: ChordSequence, options: VoicingOptions, study?: Study): Study {
  if (study?.harmony) {
    return { ...study, harmony: { ...study.harmony, sequence: row, voicingOptions: options },
      views: study.views.includes('chart') ? study.views : [...study.views, 'chart'] };
  }
  const base = newStudy(inferTuningInstrument(row.tuning));
  return { ...base, title: row.name, tuning: row.tuning, strings: row.tuning.midiNotes.map((_, i) => i + 1),
    harmony: { ...fromSequence(base, row), voicingOptions: options, showChordTab: true }, views: ['chart'],
    click: false, countIn: 0, loop: options.loop ?? true };
}

export function SequenceVoicings({ sequence, onApply, study, onOptionsChange, onOpen }: Props) {
  const { t } = useI18n();
  const { data, saveChordSequence } = usePractice();
  const phone = useIsPhone();
  const { accidentalStyle } = data.exercisePrefs.chords;
  const { tuning } = sequence;
  const numFrets = chordNeckFrets(data, tuning);
  const [open, setOpen] = useState(false);
  const [local, setLocal] = useState<VoicingOptions>({});
  const options = study?.harmony?.voicingOptions ?? local;
  const [results, setResults] = useState<ChordSequence[]>([]);
  const [selected, setSelected] = useState(0);
  const [status, setStatus] = useState('');
  const [preview, setPreview] = useState<Study>();
  const [copy, setCopy] = useState<ChordSequence>();
  const controls = useRef<StudyPlayerControls>(null);
  const strings = tuning.midiNotes.map((_, i) => i + 1);
  const [from, to] = options.range ?? [0, numFrets];

  function change(patch: VoicingOptions, reset = false) {
    const next = reset ? {} : { ...options, ...patch };
    if (onOptionsChange) onOptionsChange(next);
    else setLocal(next);
    setResults([]);
    setStatus('');
  }

  function solve(multiple: boolean) {
    const { best, proposals, blocked } = solveVoicings(sequence, options, numFrets);
    setSelected(0);
    const rows = multiple ? proposals : best && best === proposals[0] ? [best] : [];
    setResults(rows);
    setStatus(blocked >= 0 ? t('voicing.blocked', { n: blocked + 1 }) :
      rows.length ? '' : t(multiple ? 'voicing.none' : 'voicing.ideal'));
  }

  function audition(row: ChordSequence, play = true) {
    // Mount before the user gesture ends so Web Audio can unlock on iOS.
    flushSync(() => setPreview(comparisonStudy(row, options, study)));
    if (play) controls.current?.play();
  }

  function renderRow(row: ChordSequence, n: number) {
    const original = n === 0;
    const title = original ? t('tabs.original') : t('voicing.proposal', { n });
    const lines = row.chords.map(({ spec, frets }) => {
      if (!frets) return ['–', '–'];
      const pitches = gripPitches(frets, tuning);
      return [pitches[0]!, pitches.at(-1)!].map(midi => formatChordNote(midi, accidentalStyle, spec));
    });
    return <section key={n} className={styles.row} aria-label={title} data-original={original}>
      <div className={styles.rowHeader}>
        <strong>{title}</strong>
        {lines.length <= 6 && <div className={styles.lines}>
          <span>{t('settings.workspace.bass')} <b>{lines.map(v => v[0]).join(' → ')}</b></span>
          <span>{t('voicing.top')} <b>{lines.map(v => v[1]).join(' → ')}</b></span>
        </div>}
        <Button size="sm" icon="play_arrow" onClick={() => audition(row)}>{t('common.play')}</Button>
        {!original && <>
          <Button size="sm" variant="primary" icon="check" onClick={() => {
            onApply(row);
            setOpen(false);
          }}>{t('tabs.applyMeter')}</Button>
          <Button size="sm" icon="bookmark_add" onClick={() => setCopy({ ...row, name: row.name + ' · ' + title })}>
            {t('rig.saveAsNew')}
          </Button>
        </>}
      </div>
      <div className={styles.cells}>
        {row.chords.map(({ id, spec, frets }, i) => {
          const symbol = formatChordSymbol(spec, accidentalStyle);
          const pitches = frets && gripPitches(frets, tuning);
          const gripLocked = !!options.lockedGrips?.includes(id);
          const fixedBass = spec.bassPc !== undefined || !!spec.lower;
          return <div className={styles.cell} key={id}>
            <div className={styles.symbol}><small>{i + 1}</small> {symbol}
              {spec.rootless && <small> · {t('chords.editor.rootless')}</small>}
            </div>
            {frets && pitches?.length ? <>
              <ChordShapeThumbnail diagram={chordDiagram(frets, tuning,
                { chord: spec, accidentalStyle, leftHanded: !!data.leftHandedMode })} symbol={symbol} />
              <span className="sr-only">{formatFretTab(frets)}</span>
              <div className={styles.voices}>
                <span>{t('settings.workspace.bass')} <b>{formatChordNote(pitches[0]!, accidentalStyle, spec)}</b></span>
                <span>{t('voicing.top')} <b>{formatChordNote(pitches.at(-1)!, accidentalStyle, spec)}</b></span>
              </div>
            </> : <small>{t('chords.noShape')}</small>}
            {original && <div className={styles.locks}>
              <label><input type="checkbox" disabled={gripLocked || fixedBass}
                checked={fixedBass || gripLocked || !!options.lockedBass?.includes(id)}
                aria-label={t('voicing.bassLock') + ' · ' + (i + 1) + ' ' + symbol}
                onChange={() => change({ lockedBass: toggle(options.lockedBass, id) })}/>{t('voicing.bassLock')}</label>
              <label><input type="checkbox" disabled={!frets && !gripLocked} checked={gripLocked}
                aria-label={t('voicing.gripLock') + ' · ' + (i + 1) + ' ' + symbol}
                onChange={() => change({ lockedGrips: toggle(options.lockedGrips, id) })}/>{t('voicing.gripLock')}</label>
            </div>}
          </div>;
        })}
      </div>
    </section>;
  }

  const disabled = !sequence.chords.length;
  return <>
    <Button size="sm" icon="tune" disabled={disabled} onClick={() => {
      onOpen?.();
      setResults([]);
      setStatus('');
      setOpen(true);
    }}>{t('voicing.title')}</Button>
    {!study && <Button size="sm" icon="play_arrow" disabled={disabled}
      onClick={() => audition(sequence, false)}>{t('ui.tonePreview')}</Button>}
    {open && <ModalDialog open size="xl" dialogClassName={styles.panel + (sequence.chords.length <= 3 ? ' ' + styles.compact : '')} title={t('voicing.title') + ' · ' + sequence.name}
      onClose={() => setOpen(false)}>
      <div className={styles.fields}>
        <label>{t('chords.editor.spacing')}
          <select value={options.spacing ?? 'written'} onChange={e => change({ spacing: e.target.value as VoicingOptions['spacing'] })}>
            <option value="written">{t('voicing.written')}</option>
            {(['any','close','spread'] as const).map(k => <option key={k} value={k}>{t(`chords.editor.${k}`)}</option>)}
          </select>
        </label>
        <label>{t('settings.workspace.bass')}
          <select value={options.bass ?? 'free'} onChange={e => change({ bass: e.target.value as VoicingOptions['bass'] })}>
            <option value="free">{t('voicing.allow')}</option>
            <option value="keep">{t('voicing.preserve')}</option>
            <option value="root" disabled={options.root === 'rootless'}>{t('voicing.root')}</option>
          </select>
        </label>
        <label>{t('voicing.rootPolicy')}
          <select value={options.root ?? ''} onChange={e => change({ root: (e.target.value || undefined) as VoicingOptions['root'] })}>
            <option value="">{t('voicing.written')}</option>
            <option value="include">{t('voicing.include')}</option>
            <option value="optional">{t('voicing.optional')}</option>
            <option value="rootless" disabled={options.bass === 'root'}>{t('chords.editor.rootless')}</option>
          </select>
        </label>
        <label>{t('voicing.priority')}
          <select value={options.priority ?? 'voices'} onChange={e => change({ priority: e.target.value as VoicingOptions['priority'] })}>
            <option value="voices">{t('voicing.voices')}</option>
            <option value="hand">{t('voicing.hand')}</option>
          </select>
        </label>
        <div>{t('explorer.mask.fretRange')}
          <div className={styles.range}>
            <select aria-label={t('markers.from')} value={from} onChange={e => {
              const n = Number(e.target.value);
              change({ range: [n, Math.max(n, to)] });
            }}>{Array.from({ length: numFrets + 1 }, (_, i) => <option key={i}>{i}</option>)}</select>
            <span>–</span>
            <select aria-label={t('markers.to')} value={to} onChange={e => {
              const n = Number(e.target.value);
              change({ range: [Math.min(n, from), n] });
            }}>{Array.from({ length: numFrets + 1 }, (_, i) => <option key={i}>{i}</option>)}</select>
          </div>
        </div>
      </div>
      <div className={styles.actions}>
        <div className={styles.strings} role="group" aria-label={t('builder.strings')}>
          {t('builder.strings')}
          {strings.map(n => <button type="button" key={n}
            aria-pressed={!options.strings || options.strings.includes(n)}
            onClick={() => change({ strings: toggle(options.strings ?? strings, n) })}>{n}</button>)}
        </div>
        <label><input type="checkbox" checked={!!options.extensions}
          onChange={e => change({ extensions: e.target.checked })}/>{t('voicing.extensions')}</label>
        <label><input type="checkbox" checked={options.loop ?? true}
          onChange={e => change({ loop: e.target.checked })}/>{t('voicing.loop')}</label>
        <Button size="sm" variant="ghost" onClick={() => change({}, true)}>{t('common.reset')}</Button>
      </div>
      <div className={styles.actions}>
        <Button size="sm" variant="primary" icon="auto_awesome" onClick={() => solve(false)}>{t('voicing.optimize')}</Button>
        <Button size="sm" icon="library_music" onClick={() => solve(true)}>{t('voicing.suggest')}</Button>
        {phone && results.length > 1 && <select aria-label={t('voicing.title')} value={selected}
          onChange={e => setSelected(Number(e.target.value))}>
          {results.map((_, i) => <option value={i} key={i}>{t('voicing.proposal', { n: i + 1 })}</option>)}
        </select>}
      </div>
      {status && <span role="status">{status}</span>}
      <div className={styles.compare} tabIndex={0} role="region" aria-label={t('voicing.title')}>
        {renderRow(sequence, 0)}
        {results.map((row, index) => (!phone || selected === index) && renderRow(row, index + 1))}
      </div>
    </ModalDialog>}
    {preview && <ModalDialog open size="xl" dialogClassName={styles.panel} title={preview.title || t('ui.tonePreview')} onClose={() => setPreview(undefined)}>
      <StudyPlayer study={preview} preview controlsRef={controls} />
    </ModalDialog>}
    {copy && <ModalDialog open title={t('rig.saveAsNew')} onClose={() => setCopy(undefined)}>
      <form className={styles.actions} onSubmit={event => {
        event.preventDefault();
        const name = copy.name.trim();
        if (!name) return;
        saveChordSequence({ ...copy, id: newChordId(), name });
        showAppToast({ tone: 'success', message: t('tabs.saved', { name }) });
        setCopy(undefined);
      }}>
        <input autoFocus required aria-label={t('chords.sequence')} value={copy.name}
          onChange={e => setCopy({ ...copy, name: e.target.value })} />
        <Button type="submit" disabled={!copy.name.trim()} variant="primary">{t('common.save')}</Button>
      </form>
    </ModalDialog>}
  </>;
}
