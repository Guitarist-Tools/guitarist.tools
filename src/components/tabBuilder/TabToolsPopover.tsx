import { useId, useRef, useState } from 'react';
import { usePopoverDisclosure } from '../../hooks/usePopoverDisclosure';
import type { RoadmapMarker, TabBar, TabColumn, TripletFeel } from '../../domain/tabModel';
import { KEY_SIGNATURES } from '../../domain/tabGp8Ops';
import { positionFloatingPopoverFallback } from './positionPopoverFallback';
import styles from './TabBuilder.module.css';

export interface TabToolsPopoverProps {
  activeBar: TabBar | null;
  activeColumn: TabColumn | null;
  capo: number;
  autoLetRing: boolean;
  canPasteEffects: boolean;
  onPatchBarMeta: (patch: {
    anacrusis?: boolean;
    freeTime?: boolean;
    doubleBarline?: boolean;
    keySignature?: string | undefined;
    tripletFeel?: TripletFeel;
    roadmap?: RoadmapMarker | undefined;
    fermata?: boolean;
    tempoRamp?: 'rit' | 'accel' | undefined;
    repeatStart?: boolean;
    repeatEnd?: number | undefined;
    volta?: number | undefined;
  }) => void;
  onChangeCapo: (capo: number) => void;
  onToggleAutoLetRing: () => void;
  onAutoDetectChord: () => void;
  onSetChordName: (name: string | undefined) => void;
  onSetAnnotation: (text: string | undefined) => void;
  onSetLyric: (lyric: string | undefined) => void;
  onBarArranger: () => void;
  onCompleteReduceBars: () => void;
  onTrimOverlaps: () => void;
  onAutoFixArticulations: () => void;
  onScaleDurations: (factor: 2 | 0.5) => void;
  onRippleInsertBeat: () => void;
  onRippleDeleteBeat: () => void;
  onPasteEffectsOnly: () => void;
  onTranspose: (mode: 'chromatic' | 'diatonic', amount: number) => void;
}

const ROADMAP_OPTIONS: readonly { value: '' | RoadmapMarker; label: string }[] = [
  { value: '', label: 'None' },
  { value: 'segno', label: '𝄋 Segno' },
  { value: 'coda', label: '⊕ Coda' },
  { value: 'to-coda', label: 'To Coda ⊕' },
  { value: 'ds-al-coda', label: 'D.S. al Coda' },
  { value: 'dc-al-coda', label: 'D.C. al Coda' },
  { value: 'ds-al-fine', label: 'D.S. al Fine' },
  { value: 'dc-al-fine', label: 'D.C. al Fine' },
  { value: 'fine', label: 'Fine' },
];

/**
 * Progressive-disclosure popover (`Tools ▾`) for Guitar Pro 8 bar structure, chords/text/capo,
 * bar arranger, duration scaling, ripple editing, and chromatic/diatonic transposition.
 */
export function TabToolsPopover({
  activeBar,
  activeColumn,
  capo,
  autoLetRing,
  canPasteEffects,
  onPatchBarMeta,
  onChangeCapo,
  onToggleAutoLetRing,
  onAutoDetectChord,
  onSetChordName,
  onSetAnnotation,
  onSetLyric,
  onBarArranger,
  onCompleteReduceBars,
  onTrimOverlaps,
  onAutoFixArticulations,
  onScaleDurations,
  onRippleInsertBeat,
  onRippleDeleteBeat,
  onPasteEffectsOnly,
  onTranspose,
}: TabToolsPopoverProps) {
  const rawId = useId();
  const popId = `gp8-tools-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const anchorName = `--${popId}-anchor`;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const isOpen = usePopoverDisclosure({ popoverRef: popRef, triggerRef, kind: 'dialog' });

  const [transposeMode, setTransposeMode] = useState<'chromatic' | 'diatonic'>('chromatic');
  const [chordDraft, setChordDraft] = useState<string | null>(null);
  const [annotationDraft, setAnnotationDraft] = useState<string | null>(null);
  const [lyricDraft, setLyricDraft] = useState<string | null>(null);

  const displayedChord = chordDraft ?? activeColumn?.chordName ?? '';
  const displayedAnnotation = annotationDraft ?? activeColumn?.annotation ?? '';
  const displayedLyric = lyricDraft ?? activeColumn?.lyric ?? '';

  const toggleOpen = () => {
    const pop = popRef.current as (HTMLDivElement & { togglePopover?: () => void }) | null;
    const btn = triggerRef.current;
    if (!pop || !btn) return;
    setChordDraft(null);
    setAnnotationDraft(null);
    setLyricDraft(null);
    if (typeof pop.togglePopover === 'function') {
      pop.togglePopover();
    }
    positionFloatingPopoverFallback(btn, pop);
  };

  return (
    <div className={styles.popoverWrap}>
      <button
        ref={triggerRef}
        type="button"
        className={styles.tbBtn}
        style={{ anchorName } as React.CSSProperties}
        aria-haspopup="dialog"
        aria-controls={popId}
        aria-expanded={isOpen}
        onClick={toggleOpen}
        title="Bar structure, roadmaps, chords, capo, Bar Arranger, and transposition tools"
      >
        <span>Tools</span>
        <span className="material-symbols-outlined" aria-hidden="true">
          expand_more
        </span>
      </button>

      <div
        ref={popRef}
        id={popId}
        role={isOpen ? 'dialog' : undefined}
        popover="auto"
        className={`${styles.gpPopoverPanel} ${styles.gpPopoverPanelWide}`}
        style={{ positionAnchor: anchorName } as React.CSSProperties}
        aria-label={isOpen ? 'Bar and score tools' : undefined}
      >
        {/* Bar Structure & Navigation */}
        <div className={styles.gpPopSection}>
          <div className={styles.gpPopHeading}>
            Bar {activeBar ? (activeBar.barNumber ?? activeBar.index + 1) : 1} Structure &amp; Roadmap
          </div>
          <div className={styles.gpChipRow}>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={Boolean(activeBar?.anacrusis)}
              onClick={() => onPatchBarMeta({ anacrusis: !activeBar?.anacrusis })}
              title="Mark as incomplete pickup bar"
            >
              Pickup
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={Boolean(activeBar?.freeTime)}
              onClick={() => onPatchBarMeta({ freeTime: !activeBar?.freeTime })}
              title="Free time (bypasses bar capacity validation)"
            >
              Free Time
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={Boolean(activeBar?.doubleBarline)}
              onClick={() => onPatchBarMeta({ doubleBarline: !activeBar?.doubleBarline })}
            >
              Double ||
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={Boolean(activeBar?.fermata)}
              onClick={() => onPatchBarMeta({ fermata: !activeBar?.fermata })}
            >
              𝄐 Fermata
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={activeBar?.tempoRamp === 'rit'}
              onClick={() =>
                onPatchBarMeta({ tempoRamp: activeBar?.tempoRamp === 'rit' ? undefined : 'rit' })
              }
            >
              rit.
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={activeBar?.tempoRamp === 'accel'}
              onClick={() =>
                onPatchBarMeta({ tempoRamp: activeBar?.tempoRamp === 'accel' ? undefined : 'accel' })
              }
            >
              accel.
            </button>
          </div>

          <div className={styles.gpFormGrid}>
            <label className={styles.gpSelectField}>
              <span>Key</span>
              <select
                value={activeBar?.keySignature ?? ''}
                onChange={(e) => onPatchBarMeta({ keySignature: e.target.value || undefined })}
              >
                <option value="">Default (C)</option>
                {KEY_SIGNATURES.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>

            <label className={styles.gpSelectField}>
              <span>Swing</span>
              <select
                value={activeBar?.tripletFeel ?? 'none'}
                onChange={(e) => onPatchBarMeta({ tripletFeel: e.target.value as TripletFeel })}
              >
                <option value="none">Straight</option>
                <option value="8th">8th Swing</option>
                <option value="16th">16th Swing</option>
              </select>
            </label>

            <label className={styles.gpSelectField}>
              <span>Roadmap</span>
              <select
                value={activeBar?.roadmap ?? ''}
                onChange={(e) =>
                  onPatchBarMeta({ roadmap: (e.target.value || undefined) as RoadmapMarker | undefined })
                }
              >
                {ROADMAP_OPTIONS.map((r) => (
                  <option key={r.value || 'none'} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>

            <label className={styles.gpSelectField}>
              <span>Repeat End</span>
              <select
                value={activeBar?.repeatEnd ? String(activeBar.repeatEnd) : ''}
                onChange={(e) =>
                  onPatchBarMeta({ repeatEnd: e.target.value ? Number(e.target.value) : undefined })
                }
              >
                <option value="">Off</option>
                {[2, 3, 4, 6, 8].map((n) => (
                  <option key={n} value={n}>
                    :| {n}×
                  </option>
                ))}
              </select>
            </label>

            <label className={styles.gpSelectField}>
              <span>Volta</span>
              <select
                value={activeBar?.volta ? String(activeBar.volta) : ''}
                onChange={(e) =>
                  onPatchBarMeta({ volta: e.target.value ? Number(e.target.value) : undefined })
                }
              >
                <option value="">Off</option>
                <option value="1">1. Ending</option>
                <option value="2">2. Ending</option>
                <option value="3">3. Ending</option>
              </select>
            </label>

            <label className={styles.gpSelectField}>
              <span>Capo</span>
              <select value={capo} onChange={(e) => onChangeCapo(Number(e.target.value))}>
                <option value={0}>No Capo</option>
                {Array.from({ length: 12 }, (_, idx) => idx + 1).map((fret) => (
                  <option key={fret} value={fret}>
                    Fret {fret}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* Chords, Beat Text & Track Options */}
        <div className={styles.gpPopSection}>
          <div className={styles.gpPopHeading}>Chord, Beat Text &amp; Track</div>
          <div className={styles.gpInlineInputRow}>
            <input
              type="text"
              className={styles.gpTextInput}
              aria-label="Chord symbol"
              placeholder="Chord (e.g. Em7)"
              value={displayedChord}
              onChange={(e) => setChordDraft(e.target.value)}
              onBlur={() => {
                if (chordDraft !== null) {
                  onSetChordName(chordDraft || undefined);
                  setChordDraft(null);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  onSetChordName(displayedChord || undefined);
                  setChordDraft(null);
                }
              }}
            />
            <button type="button" className={styles.gpChip} onClick={onAutoDetectChord} title="Auto-detect chord from cursor column (A)">
              Detect (A)
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={autoLetRing}
              onClick={onToggleAutoLetRing}
              title="Ring every note on this track until another note sounds on the same string"
            >
              Auto Let Ring
            </button>
          </div>
          <div className={styles.gpInlineInputRow}>
            <input
              type="text"
              className={styles.gpTextInput}
              aria-label="Beat annotation"
              placeholder="Beat annotation (e.g. Clean, Solo)"
              value={displayedAnnotation}
              onChange={(e) => setAnnotationDraft(e.target.value)}
              onBlur={() => {
                if (annotationDraft !== null) {
                  onSetAnnotation(annotationDraft || undefined);
                  setAnnotationDraft(null);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  onSetAnnotation(displayedAnnotation || undefined);
                  setAnnotationDraft(null);
                }
              }}
            />
            <input
              type="text"
              className={styles.gpTextInput}
              aria-label="Lyric syllable"
              placeholder="Lyric syllable"
              value={displayedLyric}
              onChange={(e) => setLyricDraft(e.target.value)}
              onBlur={() => {
                if (lyricDraft !== null) {
                  onSetLyric(lyricDraft || undefined);
                  setLyricDraft(null);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  onSetLyric(displayedLyric || undefined);
                  setLyricDraft(null);
                }
              }}
            />
          </div>
        </div>

        {/* Score Repair & Editing Transforms */}
        <div className={styles.gpPopSection}>
          <div className={styles.gpPopHeading}>Bar Tools &amp; Transforms</div>
          <div className={styles.gpChipRow}>
            <button type="button" className={styles.gpChip} onClick={onBarArranger}>
              Bar Arranger
            </button>
            <button type="button" className={styles.gpChip} onClick={onCompleteReduceBars}>
              Complete/Reduce
            </button>
            <button type="button" className={styles.gpChip} onClick={onTrimOverlaps}>
              Trim Overlaps
            </button>
            <button type="button" className={styles.gpChip} onClick={onAutoFixArticulations}>
              Auto-Fix H/P &amp; Ties
            </button>
          </div>
          <div className={styles.gpChipRow}>
            <button type="button" className={styles.gpChip} onClick={() => onScaleDurations(2)}>
              2× Durations
            </button>
            <button type="button" className={styles.gpChip} onClick={() => onScaleDurations(0.5)}>
              ½× Durations
            </button>
            <button type="button" className={styles.gpChip} onClick={onRippleInsertBeat}>
              Ripple +Beat
            </button>
            <button type="button" className={styles.gpChip} onClick={onRippleDeleteBeat}>
              Ripple −Beat
            </button>
            <button
              type="button"
              className={styles.gpChip}
              disabled={!canPasteEffects}
              onClick={onPasteEffectsOnly}
              title="Apply copied articulations/effects onto existing notes without changing pitches"
            >
              Paste Effects Only
            </button>
          </div>
        </div>

        {/* Chromatic & Diatonic Transpose */}
        <div className={styles.gpPopSection}>
          <div className={styles.gpPopHeading}>Transpose (Auto String Re-Voicing)</div>
          <div className={styles.gpChipRow}>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={transposeMode === 'chromatic'}
              onClick={() => setTransposeMode('chromatic')}
            >
              Chromatic
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={transposeMode === 'diatonic'}
              onClick={() => setTransposeMode('diatonic')}
            >
              In Key ({activeBar?.keySignature ?? 'C'})
            </button>
            <span className={styles.gpChipDiv} aria-hidden="true" />
            {(transposeMode === 'chromatic' ? [-12, -2, -1, 1, 2, 12] : [-7, -2, -1, 1, 2, 7]).map(
              (delta) => (
                <button
                  key={delta}
                  type="button"
                  className={`${styles.gpChip} mono-tabular`}
                  onClick={() => onTranspose(transposeMode, delta)}
                >
                  {delta > 0 ? `+${delta}` : delta}
                </button>
              ),
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
