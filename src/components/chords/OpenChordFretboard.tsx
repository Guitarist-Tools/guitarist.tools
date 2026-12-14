import { memo, useMemo } from 'react';
import { NOTES } from '../../domain/music';
import { useI18n } from '../../i18n/useI18n';
import {
  getVoicingStringTargets,
  OPEN_CHORDS,
  resolveVoicingFretWindow,
  type ChordVoicingSpec,
  type OpenChordId,
} from '../../domain/openChords';
import { getTuningStringLabels, type GuitarTuningConfig } from '../../domain/tuning';
import { useFretMarkers } from '../../state/useTheme';
import { FretMarker } from '../fretboard/FretMarker';
import styles from './OpenChordProgressionsDrill.module.css';

export interface PlayedWrongNote {
  readonly stringIndex: number;
  readonly fret: number;
  readonly noteName: string;
}

export interface OpenChordFretboardProps {
  /** Pass either a generic open/barre `voicing` OR an `OpenChordId` (legacy shorthand). */
  readonly voicing?: ChordVoicingSpec;
  readonly chordId?: OpenChordId;
  readonly tuning: GuitarTuningConfig;
  readonly status: 'idle' | 'correct' | 'wrong';
  readonly matchedStrings: ReadonlySet<number>;
  readonly wrongNotes: readonly PlayedWrongNote[];
  /** Compact mode slightly trims row height when stacked under a strumming pattern strip. */
  readonly compact?: boolean;
  /** Mirror the board horizontally (nut on the right, frets run right-to-left) for left-handed players. */
  readonly leftHanded?: boolean;
}

/**
 * Minimalistic horizontal 4-fret guitar fretboard supporting both open chords (nut + frets 1–4)
 * and movable barre chords (`baseFret..baseFret+3` with a continuous barre finger indicator).
 * Lights matched notes green and off-chord notes red.
 */
export const OpenChordFretboard = memo(function OpenChordFretboard({
  voicing: voicingProp,
  chordId,
  tuning,
  status,
  matchedStrings,
  wrongNotes,
  compact = false,
  leftHanded = false,
}: OpenChordFretboardProps) {
  const { t } = useI18n();
  const fretMarkers = useFretMarkers();
  const voicing: ChordVoicingSpec = voicingProp ?? OPEN_CHORDS[chordId ?? 'G'];
  const stringLabels = useMemo(() => getTuningStringLabels(tuning).slice(0, 6), [tuning]);
  const windowInfo = useMemo(() => resolveVoicingFretWindow(voicing), [voicing]);

  const targetsByString = useMemo(() => {
    const map = new Map<
      number,
      { fret: number; finger: number | null; noteName: string; isRoot: boolean }
    >();
    for (const t of getVoicingStringTargets(voicing, tuning)) {
      map.set(t.stringIndex, {
        fret: t.fret,
        finger: t.finger,
        noteName: t.noteName,
        isRoot: t.pitchClass === voicing.rootPc,
      });
    }
    return map;
  }, [tuning, voicing]);

  const wrongByCell = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of wrongNotes) {
      map.set(`${w.stringIndex}:${w.fret}`, w.noteName);
    }
    return map;
  }, [wrongNotes]);

  const barre = voicing.barre;
  const isAllMuted = voicing.pitchClasses.length === 0;

  return (
    <div
      className={[
        styles.fretboardShell,
        compact ? styles.fretboardCompact : '',
        status === 'correct' ? styles.fretboardCorrect : '',
        status === 'wrong' ? styles.fretboardWrong : '',
        leftHanded ? styles.fretboardLeftHanded : '',
      ]
        .filter(Boolean)
        .join(' ')}
      role="img"
      aria-label={isAllMuted ? t('drill.mutedStringsDiagramAria') : t('drill.chordDiagramAria', { name: voicing.name })}
    >
      <div className={styles.fretboardGrid}>
        {/* Header row: nut/position + 4 visible frets */}
        <div className={styles.fretHeaderRow} aria-hidden="true">
          <span className={styles.stringLabelHead} />
          <span className={`${styles.nutHead} mono-tabular`}>
            {isAllMuted ? t('drill.muteLabel') : windowInfo.isOpenWindow ? t('drill.openLabel') : t('drill.fretShort', { fret: windowInfo.startFret })}
          </span>
          {windowInfo.frets.map((f) => (
            <span key={f} className={`${styles.fretNumHead} mono-tabular`}>
              {f}
            </span>
          ))}
        </div>

        {/* 6 guitar strings (high e = 0 -> low E = 5) */}
        {stringLabels.map((label, sIdx) => {
          const target = targetsByString.get(sIdx);
          const isMuted = !target;
          const isOpenTarget = target?.fret === 0;
          const isStringMatched = status === 'correct' || matchedStrings.has(sIdx);
          const isStringWrong = status === 'wrong' && !isStringMatched && !isMuted;
          const openWrongNote = wrongByCell.get(`${sIdx}:0`);

          return (
            <div key={`${sIdx}-${label}`} className={styles.stringRow}>
              <span className={`${styles.stringName} mono-tabular`}>{label}</span>

              {/* Nut / Muted-string indicator column */}
              <div
                className={`${styles.nutCell} ${!windowInfo.isOpenWindow ? styles.nutCellMovable : ''}`}
              >
                {openWrongNote && windowInfo.isOpenWindow ? (
                  <span className={`${styles.noteDot} ${styles.noteDotWrong}`}>
                    {openWrongNote}
                  </span>
                ) : isMuted ? (
                  <span
                    className={[
                      styles.mutedMark,
                      isAllMuted && status === 'correct' ? styles.mutedMarkCorrect : '',
                      isAllMuted && status === 'wrong' ? styles.mutedMarkWrong : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    title={t('drill.mutedStringTitle')}
                  >
                    ×
                  </span>
                ) : isOpenTarget ? (
                  <span
                    className={[
                      styles.noteDot,
                      styles.noteDotOpen,
                      target.isRoot ? styles.noteDotRoot : '',
                      isStringMatched ? styles.noteDotCorrect : '',
                      isStringWrong ? styles.noteDotWrong : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    title={t('drill.openNoteTitle', { note: target.noteName })}
                  >
                    {target.noteName}
                  </span>
                ) : (
                  <span className={styles.nutSpacer} aria-hidden="true" />
                )}
              </div>

              {/* Visible 4-fret window */}
              {windowInfo.frets.map((fret) => {
                const isTargetHere = target?.fret === fret;
                const wrongLabel = wrongByCell.get(`${sIdx}:${fret}`);
                const inBarreSpan =
                  barre !== undefined &&
                  barre.fret === fret &&
                  sIdx >= barre.fromString &&
                  sIdx <= barre.toString;
                const isBarreTop = inBarreSpan && sIdx === barre.fromString;
                const isBarreBottom = inBarreSpan && sIdx === barre.toString;
                const showMutedRestBar = isAllMuted && fret === 2;

                return (
                  <div
                    key={fret}
                    className={styles.fretCell}
                    style={{ '--string-thickness': `${1 + sIdx * 0.28}px` } as React.CSSProperties}
                  >
                    {sIdx === 0 && (
                      <FretMarker
                        className={styles.fretInlay}
                        fret={fret}
                        variant={fretMarkers}
                        leftHanded={leftHanded}
                        height={`${stringLabels.length * 100}%`}
                        dotRadius="0.275rem"
                        sideY={-2}
                      />
                    )}
                    <span className={styles.stringWire} aria-hidden="true" />

                    {/* Light fretting-hand dampener strip when practicing muted strumming */}
                    {showMutedRestBar && (
                      <span
                        className={[
                          styles.mutedHandStrip,
                          sIdx === 0 ? styles.barreStripTop : '',
                          sIdx === stringLabels.length - 1 ? styles.barreStripBottom : '',
                          status === 'correct' ? styles.barreStripCorrect : '',
                          status === 'wrong' ? styles.barreStripWrong : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        aria-hidden="true"
                      />
                    )}

                    {/* Continuous vertical barre bar across the barred strings */}
                    {inBarreSpan && (
                      <span
                        className={[
                          styles.barreStrip,
                          isBarreTop ? styles.barreStripTop : '',
                          isBarreBottom ? styles.barreStripBottom : '',
                          status === 'correct' ? styles.barreStripCorrect : '',
                          status === 'wrong' ? styles.barreStripWrong : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        aria-hidden="true"
                      />
                    )}

                    {wrongLabel && !isTargetHere ? (
                      <span className={`${styles.noteDot} ${styles.noteDotWrong}`}>
                        {wrongLabel}
                      </span>
                    ) : isTargetHere ? (
                      <span
                        className={[
                          styles.noteDot,
                          target.isRoot ? styles.noteDotRoot : '',
                          isStringMatched ? styles.noteDotCorrect : '',
                          isStringWrong ? styles.noteDotWrong : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        title={
                          target.finger
                            ? t('drill.fretNoteFingerTitle', {
                                fret,
                                note: target.noteName,
                                finger: target.finger,
                              })
                            : t('drill.fretNoteTitle', { fret, note: target.noteName })
                        }
                      >
                        {target.noteName}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      {/* Subtle chord tone footer */}
      <div className={styles.chordToneFooter}>
        <span className="mono-tabular">
          {isAllMuted
            ? t('drill.mutedFooterHint')
            : `${barre ? t('drill.barreFretPrefix', { fret: barre.fret }) : ''}${t('drill.notesFooter', { notes: voicing.pitchClasses.map((pc) => NOTES[pc]).join(' · ') })}`}
        </span>
      </div>
    </div>
  );
});
