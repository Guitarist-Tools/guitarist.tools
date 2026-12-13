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
import type { TranslationKey } from '../../i18n/locales/en';
import { useI18n } from '../../i18n/useI18n';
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

const HARMONICS: readonly { id: HarmonicKind; label: string; titleKey: TranslationKey }[] = [
  { id: 'natural', label: 'N.H.', titleKey: 'tabFx.nhTitle' },
  { id: 'pinch', label: 'P.H.', titleKey: 'tabFx.phTitle' },
  { id: 'artificial', label: 'A.H.', titleKey: 'tabFx.ahTitle' },
  { id: 'tapped', label: 'T.H.', titleKey: 'tabFx.thTitle' },
  { id: 'semi', label: 'S.H.', titleKey: 'tabFx.shTitle' },
];

const SLIDE_KINDS: readonly {
  id: SlideKind;
  labelKey: TranslationKey;
  titleKey: TranslationKey;
}[] = [
  { id: 'shift', labelKey: 'tabFx.slideShift', titleKey: 'tabFx.slideShiftTitle' },
  { id: 'legato', labelKey: 'tabFx.slideLegato', titleKey: 'tabFx.slideLegatoTitle' },
  { id: 'in-below', labelKey: 'tabFx.slideInBelow', titleKey: 'tabFx.slideInBelowTitle' },
  { id: 'in-above', labelKey: 'tabFx.slideInAbove', titleKey: 'tabFx.slideInAboveTitle' },
  { id: 'out-down', labelKey: 'tabFx.slideOutDown', titleKey: 'tabFx.slideOutDownTitle' },
  { id: 'out-up', labelKey: 'tabFx.slideOutUp', titleKey: 'tabFx.slideOutUpTitle' },
];

const WHAMMY_KINDS: readonly { id: WhammyKind; labelKey: TranslationKey }[] = [
  { id: 'dive', labelKey: 'tabFx.whammyDive' },
  { id: 'dip', labelKey: 'tabFx.whammyDip' },
  { id: 'pre-dive', labelKey: 'tabFx.whammyPreDive' },
  { id: 'flutter', labelKey: 'tabFx.whammyFlutter' },
];

const BRUSH_KINDS: readonly { id: BrushKind; labelKey: TranslationKey }[] = [
  { id: 'brush-down', labelKey: 'tabFx.brushDown' },
  { id: 'brush-up', labelKey: 'tabFx.brushUp' },
  { id: 'arpeggio-down', labelKey: 'tabFx.arpDown' },
  { id: 'arpeggio-up', labelKey: 'tabFx.arpUp' },
  { id: 'rasgueado', labelKey: 'tabFx.rasgueado' },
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
  const { t } = useI18n();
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
        title={t('tabFx.btnTitle')}
      >
        <span>{t('tabs.effects')}</span>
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
        aria-label={isOpen ? t('tabFx.dialogAria') : undefined}
      >
        <div className={styles.gpPopSection}>
          <div className={styles.gpPopHeading}>{t('tabFx.harmonicsHeading')}</div>
          <div className={styles.gpChipRow}>
            {HARMONICS.map((h) => (
              <button
                key={h.id}
                type="button"
                className={`${styles.gpChip} mono-tabular`}
                aria-pressed={activeNote?.harmonic === h.id}
                onClick={() => onToggleHarmonic(h.id)}
                title={t(h.titleKey)}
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
              title={t('tabFx.tapTitle')}
            >
              {t('tabFx.tap')}
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={activeNote?.vibratoKind === 'wide'}
              onClick={() => onSetVibratoKind('wide')}
              title={t('tabFx.wideVibTitle')}
            >
              {t('tabFx.wideVib')}
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={activeNote?.trillFret !== undefined}
              onClick={onToggleTrill}
              title={t('tabFx.trillTitle')}
            >
              {t('tabFx.trill')}
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={Boolean(activeNote?.grace)}
              onClick={() => onToggleFlag('grace')}
              title={t('tabFx.graceTitle')}
            >
              {t('tabFx.grace')}
            </button>
          </div>
          <div className={styles.gpChipRow}>
            <span className={styles.gpRowSubLabel}>{t('tabFx.fingering')}</span>
            {FINGERS.map((f) => (
              <button
                key={f}
                type="button"
                className={`${styles.gpChip} mono-tabular`}
                aria-pressed={activeNote?.finger === f}
                onClick={() => onSetFinger(f)}
                title={t('tabFx.fingerTitle', { finger: f })}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.gpPopSection}>
          <div className={styles.gpPopHeading}>{t('tabFx.slidesHeading')}</div>
          <div className={styles.gpChipRow}>
            {SLIDE_KINDS.map((s) => (
              <button
                key={s.id}
                type="button"
                className={styles.gpChip}
                aria-pressed={activeNote?.technique === 's' && activeNote?.slideKind === s.id}
                onClick={() => onSetSlideKind(s.id)}
                title={t(s.titleKey)}
              >
                {t(s.labelKey)}
              </button>
            ))}
          </div>
          <div className={styles.gpChipRow}>
            <span className={styles.gpRowSubLabel}>{t('tabFx.whammyLabel')}</span>
            {WHAMMY_KINDS.map((w) => (
              <button
                key={w.id}
                type="button"
                className={styles.gpChip}
                aria-pressed={activeNote?.whammy === w.id}
                onClick={() => onSetWhammy(w.id)}
              >
                {t(w.labelKey)}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.gpPopSection}>
          <div className={styles.gpPopHeading}>{t('tabFx.rightHandHeading')}</div>
          <div className={styles.gpChipRow}>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={activeColumn?.pickStroke === 'down'}
              onClick={() => onSetPickStroke('down')}
              title={t('tabFx.downstrokeTitle')}
            >
              {t('tabFx.downstroke')}
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={activeColumn?.pickStroke === 'up'}
              onClick={() => onSetPickStroke('up')}
              title={t('tabFx.upstrokeTitle')}
            >
              {t('tabFx.upstroke')}
            </button>
            <span className={styles.gpChipDiv} aria-hidden="true" />
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={Boolean(activeNote?.staccato)}
              onClick={() => onToggleFlag('staccato')}
              title={t('tabFx.staccatoTitle')}
            >
              {t('tabFx.staccato')}
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={Boolean(activeNote?.heavyAccent)}
              onClick={() => onToggleFlag('heavyAccent')}
              title={t('tabFx.marcatoTitle')}
            >
              {t('tabFx.marcato')}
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
                {t(b.labelKey)}
              </button>
            ))}
          </div>
          <div className={styles.gpChipRow}>
            <span className={styles.gpRowSubLabel}>{t('tabFx.tremPick')}</span>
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
              {t('tabFx.fadeIn')}
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={activeNote?.fade === 'out'}
              onClick={() => onSetFade('out')}
            >
              {t('tabFx.fadeOut')}
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={activeNote?.fade === 'swell'}
              onClick={() => onSetFade('swell')}
            >
              {t('tabFx.swell')}
            </button>
          </div>
        </div>

        <div className={styles.gpPopSection}>
          <div className={styles.gpPopHeading}>{t('tabFx.dynamicsHeading')}</div>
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
              title={t('tabFx.crescTitle')}
            >
              &lt;
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={activeColumn?.hairpin === 'decresc'}
              onClick={() => onSetHairpin('decresc')}
              title={t('tabFx.decrescTitle')}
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
              title={t('tabFx.note32Title')}
            >
              1/32
            </button>
            <button
              type="button"
              className={`${styles.gpChip} mono-tabular`}
              aria-pressed={Boolean(activeNote?.doubleDotted)}
              onClick={onToggleDoubleDotted}
              title={t('tabFx.dblDotTitle')}
            >
              {t('tabFx.dblDot')}
            </button>
            <span className={styles.gpChipDiv} aria-hidden="true" />
            <span className={styles.gpRowSubLabel}>{t('tabFx.tuplet')}</span>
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
