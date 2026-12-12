import { useId, useRef } from 'react';
import { usePopoverDisclosure } from '../../hooks/usePopoverDisclosure';
import type {
  BrushKind,
  DynamicLevel,
  FadeKind,
  HarmonicKind,
  LeftHandFinger,
  PickStrokeKind,
  SlideKind,
  TabColumn,
  TabNote,
  TremoloPickSpeed,
  TupletDivision,
  VibratoKind,
  WhammyKind,
} from '../../domain/tabModel';
import type { NoteDurationId } from '../../domain/tabBuilder';
import { DYNAMIC_LEVELS } from '../../domain/tabGp8Ops';
import { positionFloatingPopoverFallback } from './positionPopoverFallback';
import styles from './TabBuilder.module.css';

export interface TabEffectsPopoverProps {
  activeNote: TabNote | null;
  activeColumn: TabColumn | null;
  activeDuration: NoteDurationId;
  onToggleHarmonic: (kind: HarmonicKind) => void;
  onToggleFlag: (flag: 'tapped' | 'staccato' | 'heavyAccent' | 'grace') => void;
  onSetSlideKind: (kind: SlideKind | undefined) => void;
  onSetVibratoKind: (kind: VibratoKind | undefined) => void;
  onSetWhammy: (kind: WhammyKind | undefined) => void;
  onSetTremoloPick: (speed: TremoloPickSpeed | undefined) => void;
  onToggleTrill: () => void;
  onSetFade: (fade: FadeKind | undefined) => void;
  onSetFinger: (finger: LeftHandFinger | undefined) => void;
  onSetDynamic: (dyn: DynamicLevel | undefined) => void;
  onSetPickStroke: (stroke: PickStrokeKind | undefined) => void;
  onSetBrush: (brush: BrushKind | undefined) => void;
  onSetHairpin: (hairpin: 'cresc' | 'decresc' | undefined) => void;
  onToggleDoubleDotted: () => void;
  onSetTuplet: (tuplet: TupletDivision | undefined) => void;
  onSelectDuration: (dur: NoteDurationId) => void;
}

const HARMONICS: readonly { id: HarmonicKind; label: string; title: string }[] = [
  { id: 'natural', label: 'N.H.', title: 'Natural Harmonic <12> (Y / N)' },
  { id: 'pinch', label: 'P.H.', title: 'Pinch Harmonic (K)' },
  { id: 'artificial', label: 'A.H.', title: 'Artificial Harmonic' },
  { id: 'tapped', label: 'T.H.', title: 'Tapped Harmonic' },
  { id: 'semi', label: 'S.H.', title: 'Semi Harmonic' },
];

const SLIDE_KINDS: readonly { id: SlideKind; label: string; title: string }[] = [
  { id: 'shift', label: 'Shift /', title: 'Shift slide (re-picked)' },
  { id: 'legato', label: 'Legato ⌒/', title: 'Legato slide (connected)' },
  { id: 'in-below', label: 'In ↗', title: 'Slide in from below' },
  { id: 'in-above', label: 'In ↘', title: 'Slide in from above' },
  { id: 'out-down', label: 'Out ↘', title: 'Slide out downwards' },
  { id: 'out-up', label: 'Out ↗', title: 'Slide out upwards' },
];

const WHAMMY_KINDS: readonly { id: WhammyKind; label: string }[] = [
  { id: 'dive', label: 'Dive ↘' },
  { id: 'dip', label: 'Dip ∨' },
  { id: 'pre-dive', label: 'Pre-Dive ↗' },
  { id: 'flutter', label: 'Flutter' },
];

const BRUSH_KINDS: readonly { id: BrushKind; label: string }[] = [
  { id: 'brush-down', label: 'Brush ↓' },
  { id: 'brush-up', label: 'Brush ↑' },
  { id: 'arpeggio-down', label: 'Arp ↓' },
  { id: 'arpeggio-up', label: 'Arp ↑' },
  { id: 'rasgueado', label: 'Rasg.' },
];

const TREM_SPEEDS: readonly TremoloPickSpeed[] = ['1/8', '1/16', '1/32'];
const FINGERS: readonly LeftHandFinger[] = ['1', '2', '3', '4', 'T'];
const TUPLETS: readonly TupletDivision[] = [3, 5, 6, 7];

/**
 * Progressive-disclosure popover (`Effects ▾`) housing advanced Guitar Pro 8 note & beat
 * articulations so the primary toolbar stays compact and noise-free.
 */
export function TabEffectsPopover({
  activeNote,
  activeColumn,
  activeDuration,
  onToggleHarmonic,
  onToggleFlag,
  onSetSlideKind,
  onSetVibratoKind,
  onSetWhammy,
  onSetTremoloPick,
  onToggleTrill,
  onSetFade,
  onSetFinger,
  onSetDynamic,
  onSetPickStroke,
  onSetBrush,
  onSetHairpin,
  onToggleDoubleDotted,
  onSetTuplet,
  onSelectDuration,
}: TabEffectsPopoverProps) {
  const rawId = useId();
  const popId = `gp8-fx-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const anchorName = `--${popId}-anchor`;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const isOpen = usePopoverDisclosure({ popoverRef: popRef, triggerRef, kind: 'dialog' });

  const hasActiveAdvancedEffect = Boolean(
    activeNote?.harmonic ||
      activeNote?.tapped ||
      activeNote?.staccato ||
      activeNote?.heavyAccent ||
      activeNote?.grace ||
      activeNote?.slideKind ||
      activeNote?.vibratoKind === 'wide' ||
      activeNote?.whammy ||
      activeNote?.tremoloPick ||
      activeNote?.trillFret !== undefined ||
      activeNote?.fade ||
      activeNote?.finger ||
      activeNote?.doubleDotted ||
      (activeNote?.tuplet && activeNote.tuplet !== 3) ||
      activeDuration === '1/32' ||
      activeColumn?.dynamic ||
      activeColumn?.pickStroke ||
      activeColumn?.brush ||
      activeColumn?.hairpin,
  );

  const toggleOpen = () => {
    const pop = popRef.current as (HTMLDivElement & { togglePopover?: () => void }) | null;
    const btn = triggerRef.current;
    if (!pop || !btn) return;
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
        className={`${styles.tbBtn} ${hasActiveAdvancedEffect ? styles.tbBtnMenuActive : ''}`}
        style={{ anchorName } as React.CSSProperties}
        aria-haspopup="dialog"
        aria-controls={popId}
        aria-expanded={isOpen}
        onClick={toggleOpen}
        title="More GP8 note effects, harmonics, whammy, strums, dynamics & 32nd notes"
      >
        <span>Effects</span>
        {hasActiveAdvancedEffect && <span className={styles.activeMenuDot} aria-hidden="true" />}
        <span className="material-symbols-outlined" aria-hidden="true">
          expand_more
        </span>
      </button>

      <div
        ref={popRef}
        id={popId}
        role={isOpen ? 'dialog' : undefined}
        popover="auto"
        className={styles.gpPopoverPanel}
        style={{ positionAnchor: anchorName } as React.CSSProperties}
        aria-label={isOpen ? 'Advanced note effects' : undefined}
      >
        <div className={styles.gpPopSection}>
          <div className={styles.gpPopHeading}>Harmonics &amp; Left-Hand</div>
          <div className={styles.gpChipRow}>
            {HARMONICS.map((h) => (
              <button
                key={h.id}
                type="button"
                className={`${styles.gpChip} mono-tabular`}
                aria-pressed={activeNote?.harmonic === h.id}
                onClick={() => onToggleHarmonic(h.id)}
                title={h.title}
              >
                {h.label}
              </button>
            ))}
            <span className={styles.gpChipDiv} aria-hidden="true" />
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={Boolean(activeNote?.tapped)}
              onClick={() => onToggleFlag('tapped')}
              title="Right-hand Tapping (T)"
            >
              Tap (T)
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={activeNote?.vibratoKind === 'wide'}
              onClick={() => onSetVibratoKind('wide')}
              title="Wide vibrato (Shift+V)"
            >
              Wide Vib
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={activeNote?.trillFret !== undefined}
              onClick={onToggleTrill}
              title="Trill (+2 frets)"
            >
              Trill
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={Boolean(activeNote?.grace)}
              onClick={() => onToggleFlag('grace')}
              title="Grace note ornament (G)"
            >
              Grace (G)
            </button>
          </div>
          <div className={styles.gpChipRow}>
            <span className={styles.gpRowSubLabel}>Fingering:</span>
            {FINGERS.map((f) => (
              <button
                key={f}
                type="button"
                className={`${styles.gpChip} mono-tabular`}
                aria-pressed={activeNote?.finger === f}
                onClick={() => onSetFinger(f)}
                title={`Left-hand finger ${f}`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.gpPopSection}>
          <div className={styles.gpPopHeading}>Slides &amp; Whammy Bar</div>
          <div className={styles.gpChipRow}>
            {SLIDE_KINDS.map((s) => (
              <button
                key={s.id}
                type="button"
                className={styles.gpChip}
                aria-pressed={activeNote?.technique === 's' && activeNote?.slideKind === s.id}
                onClick={() => onSetSlideKind(s.id)}
                title={s.title}
              >
                {s.label}
              </button>
            ))}
          </div>
          <div className={styles.gpChipRow}>
            <span className={styles.gpRowSubLabel}>Whammy (⇧B):</span>
            {WHAMMY_KINDS.map((w) => (
              <button
                key={w.id}
                type="button"
                className={styles.gpChip}
                aria-pressed={activeNote?.whammy === w.id}
                onClick={() => onSetWhammy(w.id)}
              >
                {w.label}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.gpPopSection}>
          <div className={styles.gpPopHeading}>Right-Hand, Strum &amp; Envelope</div>
          <div className={styles.gpChipRow}>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={activeColumn?.pickStroke === 'down'}
              onClick={() => onSetPickStroke('down')}
              title="Downstroke pick"
            >
              ⊓ Down
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={activeColumn?.pickStroke === 'up'}
              onClick={() => onSetPickStroke('up')}
              title="Upstroke pick"
            >
              V Up
            </button>
            <span className={styles.gpChipDiv} aria-hidden="true" />
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={Boolean(activeNote?.staccato)}
              onClick={() => onToggleFlag('staccato')}
              title="Staccato — short detached note (Shift+S)"
            >
              Staccato ·
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={Boolean(activeNote?.heavyAccent)}
              onClick={() => onToggleFlag('heavyAccent')}
              title="Heavy Accent / Marcato (Shift+;)"
            >
              Marcato ^
            </button>
          </div>
          <div className={styles.gpChipRow}>
            {BRUSH_KINDS.map((b) => (
              <button
                key={b.id}
                type="button"
                className={styles.gpChip}
                aria-pressed={activeColumn?.brush === b.id}
                onClick={() => onSetBrush(b.id)}
              >
                {b.label}
              </button>
            ))}
          </div>
          <div className={styles.gpChipRow}>
            <span className={styles.gpRowSubLabel}>Trem Pick:</span>
            {TREM_SPEEDS.map((sp) => (
              <button
                key={sp}
                type="button"
                className={`${styles.gpChip} mono-tabular`}
                aria-pressed={activeNote?.tremoloPick === sp}
                onClick={() => onSetTremoloPick(sp)}
              >
                {sp}
              </button>
            ))}
            <span className={styles.gpChipDiv} aria-hidden="true" />
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={activeNote?.fade === 'in'}
              onClick={() => onSetFade('in')}
            >
              Fade In
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={activeNote?.fade === 'out'}
              onClick={() => onSetFade('out')}
            >
              Fade Out
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={activeNote?.fade === 'swell'}
              onClick={() => onSetFade('swell')}
            >
              Swell
            </button>
          </div>
        </div>

        <div className={styles.gpPopSection}>
          <div className={styles.gpPopHeading}>Dynamics &amp; Advanced Rhythm</div>
          <div className={styles.gpChipRow}>
            {DYNAMIC_LEVELS.map((dyn) => (
              <button
                key={dyn}
                type="button"
                className={`${styles.gpChip} ${styles.gpChipItalic}`}
                aria-pressed={activeColumn?.dynamic === dyn}
                onClick={() => onSetDynamic(dyn)}
              >
                {dyn}
              </button>
            ))}
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={activeColumn?.hairpin === 'cresc'}
              onClick={() => onSetHairpin('cresc')}
              title="Crescendo"
            >
              &lt;
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={activeColumn?.hairpin === 'decresc'}
              onClick={() => onSetHairpin('decresc')}
              title="Decrescendo"
            >
              &gt;
            </button>
          </div>
          <div className={styles.gpChipRow}>
            <button
              type="button"
              className={`${styles.gpChip} mono-tabular`}
              aria-pressed={activeDuration === '1/32'}
              onClick={() => onSelectDuration('1/32')}
              title="32nd note (auto-upgrades measure grid)"
            >
              1/32
            </button>
            <button
              type="button"
              className={`${styles.gpChip} mono-tabular`}
              aria-pressed={Boolean(activeNote?.doubleDotted)}
              onClick={onToggleDoubleDotted}
              title="Double-dotted note 1.75× (Shift+.)"
            >
              ·· Dbl Dot
            </button>
            <span className={styles.gpChipDiv} aria-hidden="true" />
            <span className={styles.gpRowSubLabel}>Tuplet:</span>
            {TUPLETS.map((tup) => (
              <button
                key={tup}
                type="button"
                className={`${styles.gpChip} mono-tabular`}
                aria-pressed={activeNote?.tuplet === tup}
                onClick={() => onSetTuplet(tup)}
              >
                {tup}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
