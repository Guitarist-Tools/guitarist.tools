import { useId, useRef } from 'react';
import { useViewportClearanceMaxHeight } from '../../utils/useViewportClearanceMaxHeight';
import { usePopoverDisclosure } from '../../hooks/usePopoverDisclosure';
import {
  formatSpeedRampSummary,
  formatSpeedRampValue,
  sanitizeSpeedRampConfig,
  type SpeedRampBounds,
  type SpeedRampConfig,
  type SpeedRampState,
} from '../../domain/speedRamp';
import { useI18n } from '../../i18n/useI18n';
import styles from './SpeedRampControl.module.css';

const STEP_PRESETS_PERCENT = [2, 5, 10] as const;
const STEP_PRESETS_BPM = [2, 5, 10] as const;
const PASSES_PRESETS = [1, 2, 4, 8] as const;
const ACCURACY_GATE_PRESETS = [0, 75, 85, 90] as const;

export interface SpeedRampControlProps {
  readonly config: SpeedRampConfig;
  readonly state: SpeedRampState;
  readonly bounds: SpeedRampBounds;
  readonly passNoun: 'loops' | 'bars';
  readonly supportsAccuracyGate?: boolean;
  readonly disabled?: boolean;
  readonly onChangeConfig: (next: SpeedRampConfig) => void;
  readonly onResetRamp: () => void;
}

/**
 * Compact button that opens a tethered native Popover menu (`popover="auto"`) to configure
 * Auto-Speed Ramp / Skill Ladder practice: Start, Target, Step increment, Every N loops/bars,
 * optional accuracy gate, and quick Enable/Reset controls.
 */
export function SpeedRampControl({
  config,
  state,
  bounds,
  passNoun,
  supportsAccuracyGate = false,
  disabled = false,
  onChangeConfig,
  onResetRamp,
}: SpeedRampControlProps) {
  const { t } = useI18n();
  const popoverId = useId();
  const startId = useId();
  const targetId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const isOpen = usePopoverDisclosure({ popoverRef, triggerRef, kind: 'dialog' });
  useViewportClearanceMaxHeight({ active: isOpen, scrollContainerRef: popoverRef });
  const stepPresets = bounds.unit === 'percent' ? STEP_PRESETS_PERCENT : STEP_PRESETS_BPM;
  const unitSuffix = bounds.unit === 'percent' ? '%' : ' BPM';
  const singularNoun = passNoun === 'loops' ? t('ramp.loop') : t('ramp.bar');
  const pluralNoun = passNoun === 'loops' ? t('ramp.loops') : t('ramp.bars');

  const commit = (patch: Partial<SpeedRampConfig>) => {
    const merged = sanitizeSpeedRampConfig({ ...config, ...patch }, bounds);
    onChangeConfig(merged);
  };

  const buttonSummary = config.enabled
    ? formatSpeedRampSummary(config, state, bounds.unit)
    : t('ramp.label');

  const stepProgressTag = config.enabled
    ? state.reachedTarget
      ? '✓'
      : `${state.passesAtCurrentStep}/${config.passesPerStep}`
    : null;

  return (
    <div className={styles.wrap}>
      <button
        ref={triggerRef}
        type="button"
        className={`${styles.triggerBtn} ${config.enabled ? styles.triggerBtnActive : ''}`}
        popoverTarget={popoverId}
        aria-haspopup="dialog"
        aria-controls={popoverId}
        aria-expanded={isOpen}
        disabled={disabled}
        title={
          config.enabled
            ? t('ramp.activeTriggerTitle', {
                current: formatSpeedRampValue(state.currentValue, bounds.unit),
                target: formatSpeedRampValue(config.targetValue, bounds.unit),
                step: config.stepValue,
                unit: unitSuffix,
                every: config.passesPerStep,
                noun: config.passesPerStep === 1 ? singularNoun : pluralNoun,
              })
            : t('ramp.configureTitle')
        }
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          trending_up
        </span>
        {config.enabled && <span className="sr-only">{t('ramp.label')} </span>}
        <span className="mono-tabular">{buttonSummary}</span>
        {stepProgressTag && (
          <span className={`${styles.progressTag} mono-tabular`}>{stepProgressTag}</span>
        )}
        <span className={`material-symbols-outlined ${styles.chevron}`} aria-hidden="true">
          expand_more
        </span>
      </button>

      <div
        ref={popoverRef}
        id={popoverId}
        role={isOpen ? 'dialog' : undefined}
        popover="auto"
        className={styles.popoverPanel}
        aria-label={isOpen ? t('ramp.settingsAria') : undefined}
      >
        <div className={styles.panelHeader}>
          <div className={styles.panelTitleGroup}>
            <span className="material-symbols-outlined" aria-hidden="true">
              trending_up
            </span>
            <span className={styles.panelTitle}>{t('ramp.title')}</span>
          </div>
          <button
            type="button"
            className={`${styles.statusChip} ${config.enabled ? styles.statusChipOn : ''}`}
            aria-pressed={config.enabled}
            onClick={() => commit({ enabled: !config.enabled })}
          >
            {config.enabled ? t('common.on') : t('common.off')}
          </button>
        </div>

        <div className={styles.rangeGrid}>
          <label htmlFor={startId} className={styles.fieldBox}>
            <span className={styles.fieldLabel}>
              {t('common.start')} ({bounds.unit === 'percent' ? '%' : 'BPM'})
            </span>
            <input
              id={startId}
              type="number"
              min={bounds.min}
              max={bounds.max}
              step={1}
              className={`${styles.numInput} mono-tabular`}
              value={config.startValue}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) commit({ startValue: v });
              }}
            />
          </label>

          <label htmlFor={targetId} className={styles.fieldBox}>
            <span className={styles.fieldLabel}>
              {t('common.target')} ({bounds.unit === 'percent' ? '%' : 'BPM'})
            </span>
            <input
              id={targetId}
              type="number"
              min={config.startValue}
              max={bounds.max}
              step={1}
              className={`${styles.numInput} mono-tabular`}
              value={config.targetValue}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) commit({ targetValue: v });
              }}
            />
          </label>
        </div>

        <div className={styles.section}>
          <div className={styles.sectionHead}>
            <span className={styles.sectionLabel}>{t('ramp.stepIncrement')}</span>
            <span className={`${styles.sectionVal} mono-tabular`}>
              +{config.stepValue}
              {unitSuffix}
            </span>
          </div>
          <div className={styles.presetRow} role="group" aria-label={t('ramp.stepIncrement')}>
            {stepPresets.map((stepVal) => (
              <button
                key={stepVal}
                type="button"
                className={`${styles.presetBtn} mono-tabular`}
                aria-pressed={config.stepValue === stepVal}
                onClick={() => commit({ stepValue: stepVal })}
              >
                +{stepVal}
                {bounds.unit === 'percent' ? '%' : ''}
              </button>
            ))}
            <input
              type="number"
              min={1}
              max={50}
              aria-label={t('ramp.stepIncrement')}
              className={`${styles.inlineNum} mono-tabular`}
              value={config.stepValue}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 1) commit({ stepValue: v });
              }}
            />
          </div>
        </div>

        <div className={styles.section}>
          <div className={styles.sectionHead}>
            <span className={styles.sectionLabel}>{t('ramp.rampEvery')}</span>
            <span className={`${styles.sectionVal} mono-tabular`}>
              {config.passesPerStep} {config.passesPerStep === 1 ? singularNoun : pluralNoun}
            </span>
          </div>
          <div className={styles.presetRow} role="group" aria-label={t('ramp.rampEvery')}>
            {PASSES_PRESETS.map((count) => (
              <button
                key={count}
                type="button"
                className={`${styles.presetBtn} mono-tabular`}
                aria-pressed={config.passesPerStep === count}
                onClick={() => commit({ passesPerStep: count })}
              >
                {count}
              </button>
            ))}
          </div>
        </div>

        {supportsAccuracyGate && (
          <div className={styles.section}>
            <div className={styles.sectionHead}>
              <span className={styles.sectionLabel}>{t('ramp.minAccuracy')}</span>
              <span className={`${styles.sectionVal} mono-tabular`}>
                {config.minAccuracyPct === 0 ? t('ramp.always') : `≥ ${config.minAccuracyPct}%`}
              </span>
            </div>
            <div className={styles.presetRow} role="group" aria-label={t('ramp.minAccuracy')}>
              {ACCURACY_GATE_PRESETS.map((pct) => (
                <button
                  key={pct}
                  type="button"
                  className={`${styles.presetBtn} mono-tabular`}
                  aria-pressed={config.minAccuracyPct === pct}
                  onClick={() => commit({ minAccuracyPct: pct })}
                >
                  {pct === 0 ? t('ramp.any') : `${pct}%`}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className={styles.divider} />

        <div className={styles.footerRow}>
          <span className={`${styles.statusCopy} mono-tabular`}>
            {!config.enabled
              ? t('ramp.ready', {
                  start: formatSpeedRampValue(config.startValue, bounds.unit),
                  target: formatSpeedRampValue(config.targetValue, bounds.unit),
                })
              : state.reachedTarget
                ? t('ramp.targetReached', {
                    value: formatSpeedRampValue(state.currentValue, bounds.unit),
                  })
                : state.lastGateSkipped
                  ? t('ramp.holdAccuracy', {
                      value: formatSpeedRampValue(state.currentValue, bounds.unit),
                      min: config.minAccuracyPct,
                    })
                  : t('ramp.nowProgress', {
                      value: formatSpeedRampValue(state.currentValue, bounds.unit),
                      current: state.passesAtCurrentStep,
                      total: config.passesPerStep,
                      noun: pluralNoun,
                    })}
          </span>
          <button
            type="button"
            className={styles.resetBtn}
            onClick={onResetRamp}
            title={t('common.reset')}
          >
            {t('common.reset')}
          </button>
        </div>
      </div>
    </div>
  );
}
