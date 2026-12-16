import { useId, useRef, useState, type CSSProperties } from 'react';
import type { TranslationKey } from '../../i18n/locales/en';
import { useI18n } from '../../i18n/useI18n';
import { PRIMARY_DURATION_OPTIONS, type TabTechniqueId } from '../../domain/tabBuilder';
import type { BendStyle } from '../../domain/tabModel';
import { TAB_SPEED_RAMP_BOUNDS } from '../../domain/speedRamp';
import { useGlobalTabZoom } from '../../hooks/useGlobalTabZoom';
import { RigPresetPicker } from '../rig/RigPresetPicker';
import { BpmInput } from '../tabs/BpmInput';
import { MetronomePopoverControl } from '../tabs/MetronomePopoverControl';
import { SpeedRampControl } from '../ui/SpeedRampControl';
import { MobileSectionNavigator } from './MobileSectionNavigator';
import type { TabBuilderToolbarProps } from './TabBuilderToolbar';
import { TimeSignatureSelect } from './TimeSignatureSelect';
import styles from './TabBuilder.module.css';

const MOBILE_SPEED_PRESETS = [0.5, 0.75, 0.9, 1.0] as const;

type FretBankStart = 0 | 10 | 20;

const FRET_BANKS: readonly { start: FretBankStart; label: string; frets: readonly number[] }[] = [
  { start: 0, label: '0–9', frets: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
  { start: 10, label: '10–19', frets: [10, 11, 12, 13, 14, 15, 16, 17, 18, 19] },
  { start: 20, label: '20–24', frets: [20, 21, 22, 23, 24] },
];

const TECHNIQUES: readonly { id: TabTechniqueId; label?: string; labelKey?: TranslationKey }[] = [
  { id: 'h', label: 'H' },
  { id: 'p', label: 'P' },
  { id: 'b', labelKey: 'tabs.bend' },
  { id: 's', labelKey: 'tabs.slide' },
  { id: 'v', labelKey: 'tabs.vib' },
  { id: 'pm', label: 'P.M.' },
];

const BEND_PITCH_OPTIONS = [
  { semitones: 1, label: '½' },
  { semitones: 2, label: '1' },
  { semitones: 3, label: '1½' },
] as const;

const BEND_STYLE_OPTIONS: readonly { style: BendStyle; label: string }[] = [
  { style: 'bend', label: '↗' },
  { style: 'bend-release', label: '↗↘' },
  { style: 'pre-bend', label: '↑' },
  { style: 'pre-bend-release', label: '↑↘' },
];

/** Expandable Playback controls panel for mobile Tab Authoring. */
export function MobileTabPlaybackPanel(
  props: TabBuilderToolbarProps & { readonly speedPct: number; readonly speedSliderId: string },
) {
  const { t } = useI18n();
  const volumeSliderId = useId();
  const lastNonZeroVolumeRef = useRef(0.82);
  const volumePct = Math.round(props.volume * 100);

  const handleToggleMute = () => {
    if (props.volume > 0.01) {
      lastNonZeroVolumeRef.current = props.volume;
      props.onChangeVolume(0);
    } else {
      props.onChangeVolume(lastNonZeroVolumeRef.current || 0.82);
    }
  };

  return (
    <div className={styles.mobileLandscapeCols}>
      <div className={styles.mobilePanelStack}>
        <MobileSectionNavigator
          sections={props.sections}
          activeBarIndex={props.activeBar?.index ?? 0}
          onJumpToSection={props.onJumpToSection}
        />

        <div className={styles.mobileSubCard}>
          <div className={styles.mobilePanelRow}>
            <label htmlFor={props.speedSliderId} className={styles.mobilePanelLabel}>
              <span>{t('common.speed')}</span>
              <span className={`${styles.mobileValueChip} mono-tabular`}>{props.speedPct}%</span>
            </label>
            <div className={styles.mobileSpeedPresetGrid}>
              {MOBILE_SPEED_PRESETS.map((rate) => (
                <button
                  key={rate}
                  type="button"
                  className={`${styles.tbBtn} ${styles.tbMono} ${styles.mobileChipBtn}`}
                  aria-pressed={Math.abs(props.speedRatio - rate) < 0.015}
                  onClick={() => props.onChangeSpeedRatio(rate)}
                >
                  {Math.round(rate * 100)}%
                </button>
              ))}
            </div>
          </div>

          <input
            id={props.speedSliderId}
            type="range"
            min={25}
            max={150}
            step={1}
            value={props.speedPct}
            aria-label={t('tabStrip.playbackSpeedAria')}
            className={`${styles.speedSlider} ${styles.mobileFullSlider}`}
            style={
              {
                '--attr-min': 25,
                '--attr-max': 150,
                '--control-value': props.speedPct,
              } as CSSProperties
            }
            onChange={(e) => props.onChangeSpeedRatio(Number(e.target.value) / 100)}
          />
        </div>

        <div className={styles.mobileSubCard}>
          <div className={styles.mobileVolumeRow}>
            <button
              type="button"
              className={`${styles.tbBtn} ${styles.mobileIconBtn}`}
              onClick={handleToggleMute}
              aria-label={props.volume <= 0.01 ? t('tabStrip.unmuteAria') : t('tabStrip.mutePlaybackAria')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                {props.volume <= 0.01 ? 'volume_off' : props.volume < 0.5 ? 'volume_down' : 'volume_up'}
              </span>
            </button>
            <label htmlFor={volumeSliderId} className={styles.mobilePanelLabel}>
              <span>{t('songs.volume')}</span>
              <span className={`${styles.mobileValueChip} mono-tabular`}>{volumePct}%</span>
            </label>
          </div>

          <input
            id={volumeSliderId}
            type="range"
            min={0}
            max={100}
            step={2}
            value={volumePct}
            aria-label={t('tabStrip.volumeAria')}
            aria-valuetext={t('tabStrip.volumeValueText', { pct: volumePct })}
            className={`${styles.speedSlider} ${styles.mobileFullSlider}`}
            style={
              {
                '--attr-min': 0,
                '--attr-max': 100,
                '--control-value': volumePct,
              } as CSSProperties
            }
            onChange={(e) => {
              const next = Number(e.target.value) / 100;
              if (next > 0.01) lastNonZeroVolumeRef.current = next;
              props.onChangeVolume(next);
            }}
          />
        </div>

        <div className={styles.mobileFieldGrid}>
          <label className={styles.mobileFieldCard}>
            <span className={styles.mobileFieldLabel}>BPM</span>
            <BpmInput value={props.bpm} onChange={props.onChangeBpm} ariaLabel={t('tabStrip.tempoBpmAria')} />
          </label>

          <label
            className={styles.mobileFieldCard}
            title={
              props.timeSignatureScope
                ? `${t('tabs.measureTimeSignature')} (${props.timeSignatureScope})`
                : t('tabs.measureTimeSignature')
            }
          >
            <span className={styles.mobileFieldLabel}>{t('tabs.time')}</span>
            <TimeSignatureSelect
              value={props.timeSignature}
              title={
                props.timeSignatureScope
                  ? `${t('tabs.measureTimeSignature')} (${props.timeSignatureScope})`
                  : undefined
              }
              onChange={props.onChangeTimeSig}
            />
          </label>
        </div>
      </div>

      <div className={styles.mobilePanelStack}>
        <div className={styles.mobileAssistRow}>
          <div className={styles.mobileAssistSlot}>
            <MetronomePopoverControl
              value={props.metronome}
              countInStatus={props.countInStatus}
              onChange={props.onChangeMetronome}
            />
          </div>
          <div className={styles.mobileAssistSlot}>
            <SpeedRampControl
              config={props.speedRampConfig}
              state={props.speedRampState}
              bounds={TAB_SPEED_RAMP_BOUNDS}
              passNoun="loops"
              supportsAccuracyGate
              onChangeConfig={props.onChangeSpeedRamp}
              onResetRamp={props.onResetSpeedRamp}
            />
          </div>
        </div>

        <div className={styles.mobileSubCard}>
          <div className={styles.mobileRigRow}>
            <RigPresetPicker
              onOpenEditor={props.onOpenPedalboard}
              editorButtonLabel={t('tabs.rig')}
              buttonClassName={`${styles.tbBtn} ${styles.mobileRigEditBtn}`}
            />
          </div>

          <button
            type="button"
            className={`${styles.tbBtn} ${styles.mobileFullActionBtn} ${props.matchEnabled ? styles.tbBtnMatchActive : ''}`}
            aria-pressed={props.matchEnabled}
            onClick={props.onToggleMatch}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              {props.matchEnabled ? 'mic' : 'mic_off'}
            </span>
            <span>
              {props.matchEnabled
                ? t('bend.listening', { input: props.matchInputLabel })
                : t('tabs.matchGuitar')}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

/** Expandable Note & Notation editing panel for mobile Tab Authoring. */
export function MobileTabEditPanel(props: TabBuilderToolbarProps) {
  const { t } = useI18n();
  const [fretBank, setFretBank] = useState<FretBankStart>(0);
  const activeBank = FRET_BANKS.find((bank) => bank.start === fretBank) ?? FRET_BANKS[0]!;

  return (
    <div className={styles.mobilePanelStack}>
      <div className={styles.mobileActionGrid4}>
        <button
          type="button"
          className={styles.tbBtn}
          aria-label={t('common.undo')}
          aria-disabled={!props.canUndo}
          onClick={() => props.canUndo && props.onUndo()}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            undo
          </span>
          <span>{t('common.undo')}</span>
        </button>
        <button
          type="button"
          className={styles.tbBtn}
          aria-label={t('common.redo')}
          aria-disabled={!props.canRedo}
          onClick={() => props.canRedo && props.onRedo()}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            redo
          </span>
          <span>{t('common.redo')}</span>
        </button>
        <button
          type="button"
          className={styles.tbBtn}
          aria-label={t('common.clear')}
          onClick={props.onClearSelectionOrNote}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            backspace
          </span>
          <span>{t('common.clear')}</span>
        </button>
        <button
          type="button"
          className={styles.tbBtn}
          aria-pressed={props.autoAdvance}
          onClick={props.onToggleAutoAdvance}
        >
          <span>{t('tabs.autoAdvance')}</span>
        </button>
      </div>

      {props.onEnterFret && (
        <div className={styles.mobileClusterLine}>
          <span className={styles.clusterTag}>{t('tabStrip.fretTag')}</span>
          <div className={styles.mobileGrid4}>
            {FRET_BANKS.map((bank) => (
              <button
                key={bank.start}
                type="button"
                className={`${styles.tbBtn} ${styles.tbMono}`}
                aria-pressed={fretBank === bank.start}
                onClick={() => setFretBank(bank.start)}
              >
                {bank.label}
              </button>
            ))}
            <button
              type="button"
              className={`${styles.tbBtn} ${styles.tbMono}`}
              onClick={props.onInsertRest}
            >
              {t('tabStrip.restBtn')}
            </button>
          </div>
          <div className={styles.mobileGrid5}>
            {activeBank.frets.map((fret) => (
              <button
                key={fret}
                type="button"
                className={`${styles.tbBtn} ${styles.tbMono}`}
                aria-label={t('tabStrip.fretNumAria', { fret })}
                onClick={() => props.onEnterFret?.(fret)}
              >
                {fret}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className={styles.mobileLandscapeCols}>
        <div className={styles.mobileClusterLine}>
          <span className={styles.clusterTag}>{t('tabs.rhythm')}</span>
          <div className={styles.mobileGrid5}>
            {PRIMARY_DURATION_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`${styles.tbBtn} ${styles.tbMono}`}
                aria-pressed={
                  props.selection
                    ? props.selectionSummary?.uniformDuration === opt.id
                    : props.activeDuration === opt.id
                }
                onClick={() => props.onSelectDuration(opt.id)}
              >
                {opt.shortLabel}
              </button>
            ))}
          </div>
          <div className={styles.mobileGrid3}>
            <button
              type="button"
              className={`${styles.tbBtn} ${styles.tbMono}`}
              aria-pressed={Boolean(props.activeNote?.dotted)}
              onClick={props.onToggleDotted}
            >
              {t('tabStrip.dottedBtn')}
            </button>
            <button
              type="button"
              className={`${styles.tbBtn} ${styles.tbMono}`}
              aria-pressed={props.activeNote?.tuplet === 3}
              onClick={props.onToggleTriplet}
            >
              {t('tabStrip.tripletBtn')}
            </button>
            <button
              type="button"
              className={`${styles.tbBtn} ${styles.tbMono}`}
              aria-pressed={
                props.selection
                  ? Boolean(props.selectionSummary?.allTied)
                  : Boolean(props.activeNote?.tied)
              }
              onClick={props.onToggleTie}
            >
              ⌒ {t('tabs.tie')}
            </button>
          </div>
        </div>

        <div className={styles.mobilePanelStack}>
          <div className={styles.mobileClusterLine}>
            <span className={styles.clusterTag}>{t('tabs.technique')}</span>
            <div className={styles.mobileGrid3}>
              {TECHNIQUES.map((tech) => {
                const pressed = props.selection
                  ? tech.id === 'pm'
                    ? Boolean(props.selectionSummary?.allPalmMuted)
                    : props.selectionSummary?.uniformTechnique === tech.id
                  : tech.id === 'pm'
                    ? props.activeColumnPm || props.activeNote?.technique === 'pm'
                    : props.activeNote?.technique === tech.id;
                return (
                  <button
                    key={tech.id}
                    type="button"
                    className={`${styles.tbBtn} ${styles.tbMono}`}
                    aria-pressed={pressed}
                    onClick={() => props.onToggleTechnique(tech.id)}
                  >
                    {tech.labelKey ? t(tech.labelKey) : tech.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className={styles.mobileClusterLine}>
            <span className={styles.clusterTag}>{t('tabs.dynamics')}</span>
            <div className={styles.mobileGrid4}>
              <button
                type="button"
                className={`${styles.tbBtn} ${styles.tbMono}`}
                aria-pressed={Boolean(props.activeNote?.dead)}
                aria-label={t('tabStrip.deadNoteAria')}
                onClick={props.onToggleDeadNote}
              >
                X
              </button>
              <button
                type="button"
                className={`${styles.tbBtn} ${styles.tbMono}`}
                aria-pressed={Boolean(props.activeNote?.ghost)}
                aria-label={`(n) ${t('ui.ghost')}`}
                onClick={props.onToggleGhostNote}
              >
                (n)
              </button>
              <button
                type="button"
                className={`${styles.tbBtn} ${styles.tbMono}`}
                aria-pressed={Boolean(props.activeNote?.letRing)}
                aria-label={`L.R. ${t('ui.letRing')}`}
                onClick={props.onToggleLetRing}
              >
                L.R.
              </button>
              <button
                type="button"
                className={`${styles.tbBtn} ${styles.tbMono}`}
                aria-pressed={Boolean(props.activeNote?.accent)}
                aria-label={t('tabStrip.accentAria')}
                onClick={props.onToggleAccent}
              >
                &gt;
              </button>
            </div>
          </div>
        </div>
      </div>

      {!props.selection && props.activeNote?.technique === 'b' && (
        <div className={styles.mobileClusterLine}>
          <span className={styles.clusterTag}>{t('tabStrip.bendShape')}</span>
          <div className={styles.mobileBendRow}>
            <div className={styles.mobileGrid3}>
              {BEND_PITCH_OPTIONS.map((opt) => (
                <button
                  key={opt.semitones}
                  type="button"
                  className={`${styles.tbBtn} ${styles.tbMono}`}
                  aria-pressed={(props.activeNote?.bendSemitones ?? 2) === opt.semitones}
                  onClick={() => props.onSetBendSemitones(opt.semitones)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div className={styles.mobileGrid4}>
              {BEND_STYLE_OPTIONS.map((opt) => (
                <button
                  key={opt.style}
                  type="button"
                  className={`${styles.tbBtn} ${styles.tbMono}`}
                  aria-pressed={(props.activeNote?.bendStyle ?? 'bend') === opt.style}
                  onClick={() => props.onSetBendStyle(opt.style)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Expandable Effects, Tools, Tab Zoom, Commands, Exercise, Guitar-In, Shortcuts & Validation panel for mobile Tab Authoring. */
export function MobileTabToolsPanel(props: TabBuilderToolbarProps) {
  const { t } = useI18n();
  const { zoomPct, canZoomOut, canZoomIn, isDefault, zoomOut, zoomIn, resetZoom } =
    useGlobalTabZoom();
  const exerciseAction = props.mobileExerciseSlot ?? props.exerciseSlot;
  const resetAriaLabel = `${t('syncedTab.tabZoom')} ${zoomPct}%, ${t('syncedTab.zoomResetTitle')}`;

  return (
    <div className={styles.mobilePanelStack}>
      <div className={styles.mobileToolsGrid}>
        {/* Row 1: Effects | Tools */}
        {props.effectsMenuSlot}
        {props.toolsMenuSlot}

        {/* Row 2 (full-width): Tab Zoom [ − | 100% | + ] */}
        <div
          className={styles.mobileZoomRow}
          role="group"
          aria-label={t('syncedTab.zoomControlsAria')}
          data-mobile-more-zoom="true"
        >
          <span className={styles.mobileZoomRowLabel}>
            <span className="material-symbols-outlined" aria-hidden="true">
              zoom_in
            </span>
            <span>{t('syncedTab.tabZoom')}</span>
          </span>
          <div className={styles.mobileZoomCapsule}>
            <button
              type="button"
              className={styles.mobileZoomStepBtn}
              disabled={!canZoomOut}
              aria-label={t('syncedTab.zoomOutAria')}
              title={t('syncedTab.zoomOutGlobalTitle')}
              onClick={zoomOut}
            >
              −
            </button>
            <button
              type="button"
              className={`${styles.mobileZoomValue} ${!isDefault ? styles.mobileZoomValueModified : ''} mono-tabular`}
              aria-label={resetAriaLabel}
              title={t('syncedTab.zoomResetTitle')}
              onClick={() => {
                if (!isDefault) resetZoom();
              }}
            >
              {zoomPct}%
            </button>
            <button
              type="button"
              className={styles.mobileZoomStepBtn}
              disabled={!canZoomIn}
              aria-label={t('syncedTab.zoomInAria')}
              title={t('syncedTab.zoomInGlobalTitle')}
              onClick={zoomIn}
            >
              +
            </button>
          </div>
          <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {`${t('syncedTab.tabZoom')} ${zoomPct}%`}
          </span>
        </div>

        {/* Row 3: Commands | + Exercise */}
        <button type="button" className={styles.tbBtn} onClick={props.onOpenCommandPalette}>
          <span className="material-symbols-outlined" aria-hidden="true">
            search
          </span>
          <span>{t('tabStrip.commandsBtn')}</span>
        </button>
        {exerciseAction}

        {/* Row 4: Guitar In | Shortcuts */}
        <button
          type="button"
          className={`${styles.tbBtn} ${props.guitarInputEnabled ? styles.tbBtnListening : ''}`}
          aria-pressed={props.guitarInputEnabled}
          onClick={props.onToggleGuitarInput}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            {props.guitarInputEnabled ? 'mic' : 'mic_none'}
          </span>
          <span>
            {props.guitarInputEnabled
              ? (props.guitarInputNoteLabel ?? t('common.loading'))
              : t('tabs.guitarIn')}
          </span>
        </button>
        <button
          type="button"
          className={styles.tbBtn}
          title={t('shortcuts.title')}
          onClick={props.onOpenShortcuts}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            keyboard
          </span>
          <span>{t('tabStrip.shortcutsBtn')}</span>
        </button>

        {/* Row 5 (full-width): Score Validation (Check score · OK / issue count) */}
        {props.validationSlot && (
          <div className={styles.mobileValidationRow}>{props.validationSlot}</div>
        )}
      </div>
    </div>
  );
}
