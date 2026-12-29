import { useId, useRef, type CSSProperties } from 'react';
import type { TabMetronomeConfig } from '../../audio/guitarSynth';
import { usePopoverDisclosure } from '../../hooks/usePopoverDisclosure';
import { useI18n } from '../../i18n/useI18n';
import { positionFloatingPopoverFallback } from '../tabBuilder/positionPopoverFallback';
import { MetronomeIcon } from '../metronome/MetronomeControls';
import { Switch } from '../ui/Primitives';
import { applyCountInBeatsSelection } from './tabMetronomeConfig';
import styles from './MetronomePopoverControl.module.css';

const BEAT_PRESETS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;
const COUNT_IN_PRESETS = [0, 2, 3, 4, 8] as const;

interface MetronomePopoverControlProps {
  value: TabMetronomeConfig;
  loopEnabled?: boolean;
  countInStatus?: { beat: number; total: number } | null;
  onChange: (next: TabMetronomeConfig) => void;
}

/**
 * Compact split Metronome control: one-click On/Off toggle paired with a native Popover API
 * settings panel (`popover="auto"` + CSS Anchor Positioning) to configure exact beats clicked
 * per bar (Auto or 1–16) and optional count-in beats before tab playback starts.
 */
export function MetronomePopoverControl({
  value,
  loopEnabled = true,
  countInStatus = null,
  onChange,
}: MetronomePopoverControlProps) {
  const { t } = useI18n();
  const rawId = useId();
  const popoverId = `tab-met-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const anchorName = `--${popoverId}-anchor`;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const isOpen = usePopoverDisclosure({ popoverRef: popRef, triggerRef, kind: 'dialog' });

  const toggleOpen = () => {
    const pop = popRef.current as (HTMLDivElement & { togglePopover?: () => void }) | null;
    const btn = triggerRef.current;
    if (!pop || !btn) return;
    if (typeof pop.togglePopover === 'function') {
      pop.togglePopover();
    }
    positionFloatingPopoverFallback(btn, pop);
  };

  const toggleEnabled = () => onChange({ ...value, enabled: !value.enabled });

  const setBeatsPerBar = (beatsPerBar: number) => {
    const clamped = beatsPerBar <= 0 ? 0 : Math.max(1, Math.min(16, Math.round(beatsPerBar)));
    onChange({ ...value, enabled: true, beatsPerBar: clamped });
  };

  const setCountInBeats = (countInBeats: number) => {
    onChange(applyCountInBeatsSelection(value, countInBeats));
  };

  const beatBadgeText =
    value.beatsPerBar === 0
      ? t('tabMet.auto')
      : t(value.beatsPerBar === 1 ? 'tabMet.beatSingular' : 'tabMet.beatPlural', {
          count: value.beatsPerBar,
        });
  const visibleConfigLabel =
    value.countInBeats > 0 ? `${beatBadgeText} +${value.countInBeats}` : beatBadgeText;

  return (
    <div className={styles.wrap}>
      <div className={`${styles.splitGroup} ${value.enabled ? styles.splitGroupActive : ''}`}>
        <button
          type="button"
          className={styles.toggleBtn}
          aria-pressed={value.enabled}
          onClick={toggleEnabled}
          title={value.enabled ? t('tabMet.turnOffTitle') : t('tabMet.turnOnTitle')}
        >
          <MetronomeIcon />
          <span>{t('tools.metronome')}</span>
        </button>

        <button
          ref={triggerRef}
          type="button"
          className={`${styles.configBtn} mono-tabular`}
          style={{ anchorName } as CSSProperties}
          aria-haspopup="dialog"
          aria-controls={popoverId}
          aria-expanded={isOpen}
          onClick={toggleOpen}
          aria-label={t(
            value.countInBeats > 0 ? 'tabMet.configCountInAria' : 'tabMet.configAria',
            { label: visibleConfigLabel },
          )}
          title={t('tabMet.configTitle')}
        >
          <span>{beatBadgeText}</span>
          {value.countInBeats > 0 && <span className={styles.countInTag}>+{value.countInBeats}</span>}
          <span className="material-symbols-outlined" aria-hidden="true">
            expand_more
          </span>
        </button>

        {/* Native Popover settings panel (viewport-aware-dropdowns pattern: button-revealing-panel) */}
        <div
          ref={popRef}
          id={popoverId}
          role={isOpen ? 'dialog' : undefined}
          popover="auto"
          className={styles.popoverPanel}
          style={{ positionAnchor: anchorName } as CSSProperties}
          aria-label={isOpen ? t('tabMet.settingsAria') : undefined}
        >
          <div className={styles.panelHeader}>
            <span className={styles.panelTitle}>{t('tools.metronome')}</span>
            <button
              type="button"
              className={`${styles.statusChip} ${value.enabled ? styles.statusChipOn : ''}`}
              aria-pressed={value.enabled}
              onClick={toggleEnabled}
            >
              {value.enabled ? t('common.on') : t('common.off')}
            </button>
          </div>

          <div className={styles.section}>
            <div className={styles.sectionHead}>
              <span className={styles.sectionLabel}>{t('tabMet.beatsPerBar')}</span>
              <span className={`${styles.sectionVal} mono-tabular`}>{beatBadgeText}</span>
            </div>
            <div className={styles.presetGrid} role="group" aria-label={t('tabMet.beatsPresetsAria')}>
              {BEAT_PRESETS.map((beats) => {
                const active = value.beatsPerBar === beats;
                return (
                  <button
                    key={beats}
                    type="button"
                    className={`${styles.presetBtn} mono-tabular`}
                    aria-pressed={active}
                    onClick={() => setBeatsPerBar(beats)}
                  >
                    {beats === 0 ? t('tabMet.auto') : beats}
                  </button>
                );
              })}
            </div>

            <div className={styles.customStepper}>
              <span className={styles.stepperLabel}>{t('tabMet.customBeats')}</span>
              <div className={styles.stepperControls}>
                <button
                  type="button"
                  className={styles.stepBtn}
                  aria-label={t('tabMet.decreaseBeatsAria')}
                  onClick={() => setBeatsPerBar(Math.max(1, (value.beatsPerBar || 4) - 1))}
                >
                  −
                </button>
                <input
                  type="number"
                  min={1}
                  max={16}
                  className="mono-tabular"
                  value={value.beatsPerBar === 0 ? 4 : value.beatsPerBar}
                  onChange={(e) => setBeatsPerBar(Number(e.target.value) || 4)}
                  aria-label={t('tabMet.customBeatsAria')}
                />
                <button
                  type="button"
                  className={styles.stepBtn}
                  aria-label={t('tabMet.increaseBeatsAria')}
                  onClick={() => setBeatsPerBar(Math.min(16, (value.beatsPerBar || 4) + 1))}
                >
                  +
                </button>
              </div>
            </div>

            <p className={styles.helperText}>
              {value.beatsPerBar === 0
                ? t('tabMet.helperAuto')
                : value.beatsPerBar === 1
                  ? t('tabMet.helperFixedSingular')
                  : t('tabMet.helperFixedPlural', { count: value.beatsPerBar })}
            </p>
          </div>

          <div className={styles.divider} />

          <div className={styles.section}>
            <div className={styles.sectionHead}>
              <span className={styles.sectionLabel}>{t('tabMet.countInBeforePlay')}</span>
              <span className={`${styles.sectionVal} mono-tabular`}>
                {value.countInBeats === 0
                  ? t('common.off')
                  : t('tabMet.countInBeatsCount', { count: value.countInBeats })}
              </span>
            </div>
            <div className={styles.countInGrid} role="group" aria-label={t('tabMet.countInBeatsAria')}>
              {COUNT_IN_PRESETS.map((beats) => (
                <button
                  key={beats}
                  type="button"
                  className={`${styles.presetBtn} mono-tabular`}
                  aria-pressed={value.countInBeats === beats}
                  onClick={() => setCountInBeats(beats)}
                >
                  {beats === 0 ? t('common.off') : `${beats}`}
                </button>
              ))}
            </div>
            <div style={{ marginBlockStart: 'var(--space-2)' }}>
              <span title={!loopEnabled || value.countInBeats <= 0 ? t('study.countInOnLoopHint') : undefined}>
                <Switch
                  checked={value.countInOnLoop !== false}
                  disabled={!loopEnabled || value.countInBeats <= 0}
                  ariaLabel={t('study.countInOnLoop')}
                  onLabel={t('study.countInOnLoop')}
                  offLabel={t('study.countInOnLoop')}
                  onChange={(checked) => onChange({ ...value, countInOnLoop: checked })}
                />
              </span>
            </div>
          </div>
        </div>
      </div>

      {countInStatus && (
        <span className={`${styles.liveCountIn} mono-tabular`} role="status">
          {t('tabMet.liveCountIn', { beat: countInStatus.beat, total: countInStatus.total })}
        </span>
      )}
    </div>
  );
}
