import { memo, useMemo } from 'react';
import { NOTES } from '../../domain/music';
import {
  getVoicingStringTargets,
  OPEN_CHORDS,
  resolveVoicingFretWindow,
  type ChordVoicingSpec,
  type OpenChordId,
} from '../../domain/openChords';
import { getTuningStringLabels, type GuitarTuningConfig } from '../../domain/tuning';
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
  /** Mirror the board (nut on the right, reversed string order) for left-handed players. */
  readonly leftHanded?: boolean;
}

const INLAY_FRETS = new Set([3, 5, 7, 9, 12, 15]);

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
  const voicing: ChordVoicingSpec = voicingProp ?? OPEN_CHORDS[chordId ?? 'G'];
  const stringLabels = useMemo(() => getTuningStringLabels(tuning).slice(0, 6), [tuning]);
  // Left-handed mode mirrors the board: rows render low→high while CSS `direction: rtl` flips columns
  const stringRows = useMemo(
    () => stringLabels.map((label, sIdx) => ({ label, sIdx })),
    [stringLabels],
  );
  const displayStringRows = leftHanded ? [...stringRows].reverse() : stringRows;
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
      aria-label={isAllMuted ? 'Muted strings fretboard diagram' : `${voicing.name} chord fretboard diagram`}
    >
      <div className={styles.fretboardGrid}>
        {/* Header row: nut/position + 4 visible frets */}
        <div className={styles.fretHeaderRow} aria-hidden="true">
          <span className={styles.stringLabelHead} />
          <span className={`${styles.nutHead} mono-tabular`}>
            {isAllMuted ? 'Mute' : windowInfo.isOpenWindow ? 'Open' : `${windowInfo.startFret}fr`}
          </span>
          {windowInfo.frets.map((f) => (
            <span key={f} className={`${styles.fretNumHead} mono-tabular`}>
              {f}
            </span>
          ))}
        </div>

        {/* 6 guitar strings (high e = 0 -> low E = 5; reversed when left-handed) */}
        {displayStringRows.map(({ label, sIdx }) => {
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
                    title="Muted string"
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
                    title={`Open ${target.noteName}`}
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
                const showInlay = INLAY_FRETS.has(fret) && sIdx === 2;
                const inBarreSpan =
                  barre !== undefined &&
                  barre.fret === fret &&
                  sIdx >= barre.fromString &&
                  sIdx <= barre.toString;
                // Rows are reversed when left-handed, so the visual top/bottom of the barre swap
                const isBarreTop = inBarreSpan && sIdx === (leftHanded ? barre.toString : barre.fromString);
                const isBarreBottom = inBarreSpan && sIdx === (leftHanded ? barre.fromString : barre.toString);
                const showMutedRestBar = isAllMuted && fret === 2;

                return (
                  <div
                    key={fret}
                    className={styles.fretCell}
                    style={{ '--string-thickness': `${1 + sIdx * 0.28}px` } as React.CSSProperties}
                  >
                    <span className={styles.stringWire} aria-hidden="true" />
                    {showInlay && <span className={styles.fretInlay} aria-hidden="true" />}

                    {/* Light fretting-hand dampener strip when practicing muted strumming */}
                    {showMutedRestBar && (
                      <span
                        className={[
                          styles.mutedHandStrip,
                          (leftHanded ? sIdx === stringLabels.length - 1 : sIdx === 0)
                            ? styles.barreStripTop
                            : '',
                          (leftHanded ? sIdx === 0 : sIdx === stringLabels.length - 1)
                            ? styles.barreStripBottom
                            : '',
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
                        title={`Fret ${fret} · ${target.noteName}${target.finger ? ` (finger ${target.finger})` : ''}`}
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
            ? 'All strings lightly muted · Focus purely on strumming rhythm'
            : `${barre ? `Barre Fret ${barre.fret} · ` : ''}Notes: ${voicing.pitchClasses.map((pc) => NOTES[pc]).join(' · ')}`}
        </span>
      </div>
    </div>
  );
});
