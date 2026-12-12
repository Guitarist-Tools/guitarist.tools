import { useId } from 'react';
import type { TabMetronomeConfig } from '../../audio/guitarSynth';
import styles from './MetronomePopoverControl.module.css';

const BEAT_PRESETS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;
const COUNT_IN_PRESETS = [0, 2, 3, 4, 8] as const;

interface MetronomePopoverControlProps {
  value: TabMetronomeConfig;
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
  countInStatus = null,
  onChange,
}: MetronomePopoverControlProps) {
  const popoverId = useId();

  const toggleEnabled = () => onChange({ ...value, enabled: !value.enabled });

  const setBeatsPerBar = (beatsPerBar: number) => {
    const clamped = beatsPerBar <= 0 ? 0 : Math.max(1, Math.min(16, Math.round(beatsPerBar)));
    onChange({ ...value, enabled: true, beatsPerBar: clamped });
  };

  const setCountInBeats = (countInBeats: number) => {
    const clamped = Math.max(0, Math.min(16, Math.round(countInBeats)));
    onChange({ ...value, enabled: clamped > 0 ? true : value.enabled, countInBeats: clamped });
  };

  const beatBadgeText =
    value.beatsPerBar === 0
      ? 'Auto'
      : `${value.beatsPerBar} ${value.beatsPerBar === 1 ? 'beat' : 'beats'}`;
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
          title={value.enabled ? 'Turn tab metronome off' : 'Turn tab metronome on'}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            timer
          </span>
          <span>Metronome</span>
        </button>

        <button
          type="button"
          className={`${styles.configBtn} mono-tabular`}
          popoverTarget={popoverId}
          aria-label={`${visibleConfigLabel} — Configure metronome beats${value.countInBeats > 0 ? ' and count-in' : ''}`}
          title="Configure metronome beats & count-in"
        >
          <span>{beatBadgeText}</span>
          {value.countInBeats > 0 && <span className={styles.countInTag}>+{value.countInBeats}</span>}
          <span className="material-symbols-outlined" aria-hidden="true">
            expand_more
          </span>
        </button>

        {/* Native Popover settings panel (viewport-aware-dropdowns pattern: button-revealing-panel) */}
        <div
          id={popoverId}
          popover="auto"
          className={styles.popoverPanel}
          aria-label="Metronome settings"
        >
          <div className={styles.panelHeader}>
            <span className={styles.panelTitle}>Tab Metronome</span>
            <button
              type="button"
              className={`${styles.statusChip} ${value.enabled ? styles.statusChipOn : ''}`}
              aria-pressed={value.enabled}
              onClick={toggleEnabled}
            >
              {value.enabled ? 'On' : 'Off'}
            </button>
          </div>

          <div className={styles.section}>
            <div className={styles.sectionHead}>
              <span className={styles.sectionLabel}>Beats to click per bar</span>
              <span className={`${styles.sectionVal} mono-tabular`}>{beatBadgeText}</span>
            </div>
            <div className={styles.presetGrid} role="group" aria-label="Beats per bar presets">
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
                    {beats === 0 ? 'Auto' : beats}
                  </button>
                );
              })}
            </div>

            <div className={styles.customStepper}>
              <span className={styles.stepperLabel}>Custom beats</span>
              <div className={styles.stepperControls}>
                <button
                  type="button"
                  className={styles.stepBtn}
                  aria-label="Decrease metronome beats"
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
                  aria-label="Custom metronome beats per bar"
                />
                <button
                  type="button"
                  className={styles.stepBtn}
                  aria-label="Increase metronome beats"
                  onClick={() => setBeatsPerBar(Math.min(16, (value.beatsPerBar || 4) + 1))}
                >
                  +
                </button>
              </div>
            </div>

            <p className={styles.helperText}>
              {value.beatsPerBar === 0
                ? 'Follows each measure’s time signature (Beat 1 accented).'
                : `Clicks ${value.beatsPerBar} evenly spaced ${value.beatsPerBar === 1 ? 'beat' : 'beats'} every measure (Beat 1 accented).`}
            </p>
          </div>

          <div className={styles.divider} />

          <div className={styles.section}>
            <div className={styles.sectionHead}>
              <span className={styles.sectionLabel}>Count-in before play</span>
              <span className={`${styles.sectionVal} mono-tabular`}>
                {value.countInBeats === 0 ? 'Off' : `${value.countInBeats} beats`}
              </span>
            </div>
            <div className={styles.countInGrid} role="group" aria-label="Count-in beats">
              {COUNT_IN_PRESETS.map((beats) => (
                <button
                  key={beats}
                  type="button"
                  className={`${styles.presetBtn} mono-tabular`}
                  aria-pressed={value.countInBeats === beats}
                  onClick={() => setCountInBeats(beats)}
                >
                  {beats === 0 ? 'Off' : `${beats}`}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {countInStatus && (
        <span className={`${styles.liveCountIn} mono-tabular`} role="status">
          Count-in {countInStatus.beat}/{countInStatus.total}
        </span>
      )}
    </div>
  );
}
