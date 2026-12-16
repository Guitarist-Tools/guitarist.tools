import { formatChordNote, formatChordSymbol, formatFretTab } from '../../domain/chordCatalog';
import type { ChordSequence, SequenceChord } from '../../domain/chordSequence';
import { gripPitches, type VoicingOptions } from '../../domain/sequenceVoicings';
import type { GuitarTuningConfig } from '../../domain/tuning';
import type { AccidentalStyle } from '../../domain/exercisePrefs';
import { useI18n } from '../../i18n/useI18n';
import { Button } from '../ui/Primitives';
import { chordDiagram } from './chordDiagram';
import { ChordShapeThumbnail } from './ChordShapeThumbnail';
import styles from './SequenceVoicings.module.css';

interface VoicingRowProps {
  row: ChordSequence;
  index: number;
  tuning: GuitarTuningConfig;
  accidentalStyle: AccidentalStyle;
  leftHanded: boolean;
  options: VoicingOptions;
  onPlay: (row: ChordSequence) => void;
  onApply: (row: ChordSequence) => void;
  onSaveCopy: (row: ChordSequence, title: string) => void;
  onToggleBassLock: (chordId: string) => void;
  onToggleGripLock: (chordId: string) => void;
}

interface VoicingCellProps {
  chord: SequenceChord;
  position: number;
  original: boolean;
  tuning: GuitarTuningConfig;
  accidentalStyle: AccidentalStyle;
  leftHanded: boolean;
  options: VoicingOptions;
  onToggleBassLock: (chordId: string) => void;
  onToggleGripLock: (chordId: string) => void;
}

function voiceLines(
  chords: readonly SequenceChord[],
  tuning: GuitarTuningConfig,
  accidentalStyle: AccidentalStyle,
): readonly (readonly [string, string])[] {
  return chords.map(({ spec, frets }) => {
    if (!frets) return ['–', '–'] as const;
    const pitches = gripPitches(frets, tuning);
    if (!pitches.length) return ['–', '–'] as const;
    return [
      formatChordNote(pitches[0]!, accidentalStyle, spec),
      formatChordNote(pitches.at(-1)!, accidentalStyle, spec),
    ] as const;
  });
}

function VoicingCell({
  chord, position, original, tuning, accidentalStyle, leftHanded, options,
  onToggleBassLock, onToggleGripLock,
}: VoicingCellProps) {
  const { t } = useI18n();
  const { id, spec, frets } = chord;
  const symbol = formatChordSymbol(spec, accidentalStyle);
  const pitches = frets ? gripPitches(frets, tuning) : null;
  const gripLocked = !!options.lockedGrips?.includes(id);
  const fixedBass = spec.bassPc !== undefined || !!spec.lower;

  return <div className={styles.cell}>
    <div className={styles.symbol}>
      <small>{position}</small> {symbol}
      {spec.rootless && <small> · {t('chords.editor.rootless')}</small>}
    </div>
    {frets && pitches?.length ? <>
      <ChordShapeThumbnail
        diagram={chordDiagram(frets, tuning, { chord: spec, accidentalStyle, leftHanded })}
        symbol={symbol}
      />
      <span className="sr-only">{formatFretTab(frets)}</span>
      <div className={styles.voices}>
        <span>{t('voicing.bass')} <b>{formatChordNote(pitches[0]!, accidentalStyle, spec)}</b></span>
        <span>{t('voicing.top')} <b>{formatChordNote(pitches.at(-1)!, accidentalStyle, spec)}</b></span>
      </div>
    </> : <small>{t('chords.noShape')}</small>}
    {original && <div className={styles.locks}>
      <label>
        <input type="checkbox" disabled={gripLocked || fixedBass}
          checked={fixedBass || gripLocked || !!options.lockedBass?.includes(id)}
          aria-label={`${t('voicing.bassLock')} · ${position} ${symbol}`}
          onChange={() => onToggleBassLock(id)} />
        {t('voicing.bassLock')}
      </label>
      <label>
        <input type="checkbox" disabled={!frets && !gripLocked} checked={gripLocked}
          aria-label={`${t('voicing.gripLock')} · ${position} ${symbol}`}
          onChange={() => onToggleGripLock(id)} />
        {t('voicing.gripLock')}
      </label>
    </div>}
  </div>;
}

/** Comparison row showing the original sequence or a proposed voice-led variation. */
export function VoicingRow({
  row, index, tuning, accidentalStyle, leftHanded, options,
  onPlay, onApply, onSaveCopy, onToggleBassLock, onToggleGripLock,
}: VoicingRowProps) {
  const { t } = useI18n();
  const original = index === 0;
  const title = original ? t('tabs.original') : t('voicing.proposal', { n: index });
  const lines = voiceLines(row.chords, tuning, accidentalStyle);

  return <section className={styles.row} aria-label={title} data-original={original}>
    <div className={styles.rowHeader}>
      <strong>{title}</strong>
      {lines.length <= 6 && <div className={styles.lines}>
        <span>{t('voicing.bass')} <b>{lines.map(v => v[0]).join(' → ')}</b></span>
        <span>{t('voicing.top')} <b>{lines.map(v => v[1]).join(' → ')}</b></span>
      </div>}
      <Button size="sm" icon="play_arrow" aria-label={`${t('common.play')} · ${title}`}
        onClick={() => onPlay(row)}>
        {t('common.play')}
      </Button>
      {!original && <>
        <Button size="sm" variant="primary" icon="check"
          aria-label={`${t('tabs.applyMeter')} · ${title}`}
          onClick={() => onApply(row)}>
          {t('tabs.applyMeter')}
        </Button>
        <Button size="sm" icon="bookmark_add"
          aria-label={`${t('voicing.saveAsNew')} · ${title}`}
          onClick={() => onSaveCopy(row, title)}>
          {t('voicing.saveAsNew')}
        </Button>
      </>}
    </div>
    <div className={styles.cells}>
      {row.chords.map((chord, i) => (
        <VoicingCell
          key={chord.id}
          chord={chord}
          position={i + 1}
          original={original}
          tuning={tuning}
          accidentalStyle={accidentalStyle}
          leftHanded={leftHanded}
          options={options}
          onToggleBassLock={onToggleBassLock}
          onToggleGripLock={onToggleGripLock}
        />
      ))}
    </div>
  </section>;
}
