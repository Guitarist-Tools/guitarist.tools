import type { CSSProperties } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { PRIMARY_DURATION_OPTIONS, type TabTechniqueId } from '../../domain/tabBuilder';
import type { BendStyle } from '../../domain/tabModel';
import { TAB_SPEED_RAMP_BOUNDS } from '../../domain/speedRamp';
import { RigPresetPicker } from '../rig/RigPresetPicker';
import { BpmInput } from '../tabs/BpmInput';
import { MetronomePopoverControl } from '../tabs/MetronomePopoverControl';
import { SpeedRampControl } from '../ui/SpeedRampControl';
import type { TabBuilderToolbarProps } from './TabBuilderToolbar';
import styles from './TabBuilder.module.css';

const TIME_SIGNATURES = [
  { value: '4/4', beats: 4, beatType: 4 as const },
  { value: '3/4', beats: 3, beatType: 4 as const },
  { value: '2/4', beats: 2, beatType: 4 as const },
  { value: '5/4', beats: 5, beatType: 4 as const },
  { value: '6/4', beats: 6, beatType: 4 as const },
  { value: '7/4', beats: 7, beatType: 4 as const },
  { value: '6/8', beats: 6, beatType: 8 as const },
  { value: '7/8', beats: 7, beatType: 8 as const },
  { value: '9/8', beats: 9, beatType: 8 as const },
  { value: '12/8', beats: 12, beatType: 8 as const },
] as const;

const MOBILE_SPEED_PRESETS = [0.5, 0.75, 0.9, 1.0] as const;

const TECHNIQUES: readonly { id: TabTechniqueId; label: string }[] = [
  { id: 'h', label: 'H' },
  { id: 'p', label: 'P' },
  { id: 'b', label: 'Bend' },
  { id: 's', label: 'Slide' },
  { id: 'v', label: 'Vib' },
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
  const currentTimeSig = `${props.activeBar?.beats ?? 4}/${props.activeBar?.beatType ?? 4}`;
  const activeBarIdx = props.activeBar?.index ?? 0;

  return (
    <div className={styles.mobileLandscapeCols}>
      <div className={styles.mobilePanelStack}>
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
            aria-label="Tab playback speed"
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

        <div className={styles.mobileFieldGrid}>
          <label className={styles.mobileFieldCard}>
            <span className={styles.mobileFieldLabel}>BPM</span>
            <BpmInput value={props.bpm} onChange={props.onChangeBpm} ariaLabel="Tempo BPM" />
          </label>

          <label className={styles.mobileFieldCard}>
            <span className={styles.mobileFieldLabel}>{t('tabs.time')}</span>
            <select
              value={currentTimeSig}
              onChange={(e) => {
                const chosen = TIME_SIGNATURES.find((item) => item.value === e.target.value);
                if (chosen) props.onChangeTimeSig(chosen.beats, chosen.beatType);
              }}
              aria-label="Measure time signature"
            >
              {!TIME_SIGNATURES.some(ts => ts.value === currentTimeSig) &&
                <option value={currentTimeSig}>{currentTimeSig}</option>}
              {TIME_SIGNATURES.map((ts) => (
                <option key={ts.value} value={ts.value}>
                  {ts.value}
                </option>
              ))}
            </select>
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

        {props.sections.length > 0 && (
          <label className={`${styles.mobileFieldCard} ${styles.mobileFieldCardFull}`}>
            <span className={styles.mobileFieldLabel}>Section</span>
            <select
              value={
                [...props.sections].reverse().find((s) => s.barIndex <= activeBarIdx)?.barIndex ??
                props.sections[0]!.barIndex
              }
              onChange={(e) => props.onJumpToSection(Number(e.target.value))}
              aria-label="Jump to section"
            >
              {props.sections.map((sec) => (
                <option key={`${sec.barIndex}-${sec.label}`} value={sec.barIndex}>
                  {sec.label} (Bar {sec.barNumber})
                </option>
              ))}
            </select>
          </label>
        )}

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
  return (
    <div className={styles.mobilePanelStack}>
      <div className={styles.mobileActionGrid4}>
        <button
          type="button"
          className={styles.tbBtn}
          aria-label="Undo"
          aria-disabled={!props.canUndo}
          onClick={() => props.canUndo && props.onUndo()}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            undo
          </span>
          <span>Undo</span>
        </button>
        <button
          type="button"
          className={styles.tbBtn}
          aria-label="Redo"
          aria-disabled={!props.canRedo}
          onClick={() => props.canRedo && props.onRedo()}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            redo
          </span>
          <span>Redo</span>
        </button>
        <button
          type="button"
          className={styles.tbBtn}
          aria-label="Clear note"
          onClick={props.onClearSelectionOrNote}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            backspace
          </span>
          <span>Clear</span>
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
              aria-label="Dotted note"
              onClick={props.onToggleDotted}
            >
              · Dotted
            </button>
            <button
              type="button"
              className={`${styles.tbBtn} ${styles.tbMono}`}
              aria-pressed={props.activeNote?.tuplet === 3}
              aria-label="Triplet"
              onClick={props.onToggleTriplet}
            >
              3 Triplet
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

        <div className={styles.mobileClusterLine}>
          <span className={styles.clusterTag}>{t('tabs.technique')}</span>
          <div className={styles.mobileGrid5}>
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
                  {tech.label}
                </button>
              );
            })}
            <button
              type="button"
              className={`${styles.tbBtn} ${styles.tbMono}`}
              aria-pressed={Boolean(props.activeNote?.dead)}
              aria-label="Dead note"
              onClick={props.onToggleDeadNote}
            >
              X
            </button>
            <button
              type="button"
              className={`${styles.tbBtn} ${styles.tbMono}`}
              aria-pressed={Boolean(props.activeNote?.ghost)}
              aria-label="Ghost note"
              onClick={props.onToggleGhostNote}
            >
              (n)
            </button>
            <button
              type="button"
              className={`${styles.tbBtn} ${styles.tbMono}`}
              aria-pressed={Boolean(props.activeNote?.letRing)}
              aria-label="Let ring"
              onClick={props.onToggleLetRing}
            >
              L.R.
            </button>
            <button
              type="button"
              className={`${styles.tbBtn} ${styles.tbMono}`}
              aria-pressed={Boolean(props.activeNote?.accent)}
              aria-label="Accent"
              onClick={props.onToggleAccent}
            >
              &gt;
            </button>
          </div>
        </div>
      </div>

      {!props.selection && props.activeNote?.technique === 'b' && (
        <div className={styles.mobileClusterLine}>
          <span className={styles.clusterTag}>Bend Shape</span>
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

/** Expandable Effects, Tools, Validation & Guitar-In panel for mobile Tab Authoring. */
export function MobileTabToolsPanel(props: TabBuilderToolbarProps) {
  const { t } = useI18n();
  return (
    <div className={styles.mobilePanelStack}>
      <div className={styles.mobileToolsGrid}>
        {props.effectsMenuSlot}
        {props.toolsMenuSlot}
        {props.validationSlot}
        <button type="button" className={styles.tbBtn} onClick={props.onOpenCommandPalette}>
          <span className="material-symbols-outlined" aria-hidden="true">
            search
          </span>
          <span>Commands</span>
        </button>
      </div>

      <button
        type="button"
        className={`${styles.tbBtn} ${styles.mobileFullActionBtn} ${props.guitarInputEnabled ? styles.tbBtnListening : ''}`}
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
    </div>
  );
}
