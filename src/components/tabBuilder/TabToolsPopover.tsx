import { useId, useRef, useState } from 'react';
import { usePopoverDisclosure } from '../../hooks/usePopoverDisclosure';
import type { RoadmapMarker, TabBar, TabColumn, TripletFeel } from '../../domain/tabModel';
import { KEY_SIGNATURES } from '../../domain/tabGp8Ops';
import type { TranslationKey } from '../../i18n/locales/en';
import { useI18n } from '../../i18n/useI18n';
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
  canRevoice?: boolean;
  onOpenRevoice?: () => void;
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

const ROADMAP_OPTIONS: readonly { value: '' | RoadmapMarker; labelKey: TranslationKey }[] = [
  { value: '', labelKey: 'tabTools.roadmapNone' },
  { value: 'segno', labelKey: 'tabTools.roadmapSegno' },
  { value: 'coda', labelKey: 'tabTools.roadmapCoda' },
  { value: 'to-coda', labelKey: 'tabTools.roadmapToCoda' },
  { value: 'ds-al-coda', labelKey: 'tabTools.roadmapDsAlCoda' },
  { value: 'dc-al-coda', labelKey: 'tabTools.roadmapDcAlCoda' },
  { value: 'ds-al-fine', labelKey: 'tabTools.roadmapDsAlFine' },
  { value: 'dc-al-fine', labelKey: 'tabTools.roadmapDcAlFine' },
  { value: 'fine', labelKey: 'tabTools.roadmapFine' },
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
  canRevoice,
  onOpenRevoice,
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
  const { t } = useI18n();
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
        title={t('tabTools.btnTitle')}
      >
        <span>{t('tabs.tools')}</span>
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
        aria-label={isOpen ? t('tabTools.dialogAria') : undefined}
      >
        {/* Bar Structure & Navigation */}
        <div className={styles.gpPopSection}>
          <div className={styles.gpPopHeading}>
            {t('tabTools.structureHeading', {
              bar: activeBar ? (activeBar.barNumber ?? activeBar.index + 1) : 1,
            })}
          </div>
          <div className={styles.gpChipRow}>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={Boolean(activeBar?.anacrusis)}
              onClick={() => onPatchBarMeta({ anacrusis: !activeBar?.anacrusis })}
              title={t('tabTools.pickupTitle')}
            >
              {t('tabTools.pickup')}
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={Boolean(activeBar?.freeTime)}
              onClick={() => onPatchBarMeta({ freeTime: !activeBar?.freeTime })}
              title={t('tabTools.freeTimeTitle')}
            >
              {t('tabTools.freeTime')}
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={Boolean(activeBar?.doubleBarline)}
              onClick={() => onPatchBarMeta({ doubleBarline: !activeBar?.doubleBarline })}
            >
              {t('tabTools.doubleBarline')}
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={Boolean(activeBar?.fermata)}
              onClick={() => onPatchBarMeta({ fermata: !activeBar?.fermata })}
            >
              {t('tabTools.fermata')}
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={activeBar?.tempoRamp === 'rit'}
              onClick={() =>
                onPatchBarMeta({ tempoRamp: activeBar?.tempoRamp === 'rit' ? undefined : 'rit' })
              }
            >
              {t('tabTools.rit')}
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={activeBar?.tempoRamp === 'accel'}
              onClick={() =>
                onPatchBarMeta({ tempoRamp: activeBar?.tempoRamp === 'accel' ? undefined : 'accel' })
              }
            >
              {t('tabTools.accel')}
            </button>
          </div>

          <div className={styles.gpFormGrid}>
            <label className={styles.gpSelectField}>
              <span>{t('tabTools.key')}</span>
              <select
                value={activeBar?.keySignature ?? ''}
                onChange={(e) => onPatchBarMeta({ keySignature: e.target.value || undefined })}
              >
                <option value="">{t('tabTools.keyDefault')}</option>
                {KEY_SIGNATURES.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>

            <label className={styles.gpSelectField}>
              <span>{t('tabTools.swing')}</span>
              <select
                value={activeBar?.tripletFeel ?? 'none'}
                onChange={(e) => onPatchBarMeta({ tripletFeel: e.target.value as TripletFeel })}
              >
                <option value="none">{t('tabTools.swingStraight')}</option>
                <option value="8th">{t('tabTools.swing8th')}</option>
                <option value="16th">{t('tabTools.swing16th')}</option>
              </select>
            </label>

            <label className={styles.gpSelectField}>
              <span>{t('tabTools.roadmap')}</span>
              <select
                value={activeBar?.roadmap ?? ''}
                onChange={(e) =>
                  onPatchBarMeta({ roadmap: (e.target.value || undefined) as RoadmapMarker | undefined })
                }
              >
                {ROADMAP_OPTIONS.map((r) => (
                  <option key={r.value || 'none'} value={r.value}>
                    {t(r.labelKey)}
                  </option>
                ))}
              </select>
            </label>

            <label className={styles.gpSelectField}>
              <span>{t('tabTools.repeatEnd')}</span>
              <select
                value={activeBar?.repeatEnd ? String(activeBar.repeatEnd) : ''}
                onChange={(e) =>
                  onPatchBarMeta({ repeatEnd: e.target.value ? Number(e.target.value) : undefined })
                }
              >
                <option value="">{t('common.off')}</option>
                {[2, 3, 4, 6, 8].map((n) => (
                  <option key={n} value={n}>
                    :| {n}×
                  </option>
                ))}
              </select>
            </label>

            <label className={styles.gpSelectField}>
              <span>{t('tabTools.volta')}</span>
              <select
                value={activeBar?.volta ? String(activeBar.volta) : ''}
                onChange={(e) =>
                  onPatchBarMeta({ volta: e.target.value ? Number(e.target.value) : undefined })
                }
              >
                <option value="">{t('common.off')}</option>
                <option value="1">{t('tabTools.volta1')}</option>
                <option value="2">{t('tabTools.volta2')}</option>
                <option value="3">{t('tabTools.volta3')}</option>
              </select>
            </label>

            <label className={styles.gpSelectField}>
              <span>{t('tabTools.capo')}</span>
              <select value={capo} onChange={(e) => onChangeCapo(Number(e.target.value))}>
                <option value={0}>{t('tabTools.noCapo')}</option>
                {Array.from({ length: 12 }, (_, idx) => idx + 1).map((fret) => (
                  <option key={fret} value={fret}>
                    {t('tabTools.fretN', { fret })}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* Chords, Beat Text & Track Options */}
        <div className={styles.gpPopSection}>
          <div className={styles.gpPopHeading}>{t('tabTools.chordHeading')}</div>
          <div className={styles.gpInlineInputRow}>
            <input
              type="text"
              className={styles.gpTextInput}
              aria-label={t('tabTools.chordAria')}
              placeholder={t('tabTools.chordPlaceholder')}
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
            <button type="button" className={styles.gpChip} onClick={onAutoDetectChord} title={t('tabTools.detectTitle')}>
              {t('tabTools.detect')}
            </button>
            {onOpenRevoice && (
              <button
                type="button"
                className={styles.gpChip}
                disabled={canRevoice === false}
                onClick={() => {
                  const pop = popRef.current as (HTMLDivElement & { hidePopover?: () => void }) | null;
                  pop?.hidePopover?.();
                  onOpenRevoice();
                }}
                title={canRevoice === false ? t('tabRevoice.buttonDisabledTitle') : t('tabRevoice.openFromToolsTitle')}
              >
                {t('tabRevoice.openFromTools')}
              </button>
            )}
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={autoLetRing}
              onClick={onToggleAutoLetRing}
              title={t('tabTools.autoLetRingTitle')}
            >
              {t('tabTools.autoLetRing')}
            </button>
          </div>
          <div className={styles.gpInlineInputRow}>
            <input
              type="text"
              className={styles.gpTextInput}
              aria-label={t('tabTools.annotationAria')}
              placeholder={t('tabTools.annotationPlaceholder')}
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
              aria-label={t('tabTools.lyricPlaceholder')}
              placeholder={t('tabTools.lyricPlaceholder')}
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
          <div className={styles.gpPopHeading}>{t('tabTools.transformsHeading')}</div>
          <div className={styles.gpChipRow}>
            <button type="button" className={styles.gpChip} onClick={onBarArranger}>
              {t('tabTools.barArranger')}
            </button>
            <button type="button" className={styles.gpChip} onClick={onCompleteReduceBars}>
              {t('tabTools.completeReduce')}
            </button>
            <button type="button" className={styles.gpChip} onClick={onTrimOverlaps}>
              {t('tabTools.trimOverlaps')}
            </button>
            <button type="button" className={styles.gpChip} onClick={onAutoFixArticulations}>
              {t('tabTools.autoFixHp')}
            </button>
          </div>
          <div className={styles.gpChipRow}>
            <button type="button" className={styles.gpChip} onClick={() => onScaleDurations(2)}>
              {t('tabTools.doubleDurations')}
            </button>
            <button type="button" className={styles.gpChip} onClick={() => onScaleDurations(0.5)}>
              {t('tabTools.halfDurations')}
            </button>
            <button type="button" className={styles.gpChip} onClick={onRippleInsertBeat}>
              {t('tabTools.ripplePlusBeat')}
            </button>
            <button type="button" className={styles.gpChip} onClick={onRippleDeleteBeat}>
              {t('tabTools.rippleMinusBeat')}
            </button>
            <button
              type="button"
              className={styles.gpChip}
              disabled={!canPasteEffects}
              onClick={onPasteEffectsOnly}
              title={t('tabTools.pasteEffectsTitle')}
            >
              {t('tabTools.pasteEffectsOnly')}
            </button>
          </div>
        </div>

        {/* Chromatic & Diatonic Transpose */}
        <div className={styles.gpPopSection}>
          <div className={styles.gpPopHeading}>{t('tabTools.transposeHeading')}</div>
          <div className={styles.gpChipRow}>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={transposeMode === 'chromatic'}
              onClick={() => setTransposeMode('chromatic')}
            >
              {t('tabTools.chromatic')}
            </button>
            <button
              type="button"
              className={styles.gpChip}
              aria-pressed={transposeMode === 'diatonic'}
              onClick={() => setTransposeMode('diatonic')}
            >
              {t('tabTools.inKey', { key: activeBar?.keySignature ?? 'C' })}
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
