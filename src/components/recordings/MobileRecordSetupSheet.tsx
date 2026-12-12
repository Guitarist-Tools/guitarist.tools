import { useRadioGroupKeyboard } from '../../hooks/useRadioGroupKeyboard';
import { MobileActionSheet } from '../ui/MobileActionSheet';
import type { CaptureMode } from '../../recordings/mobileRecordingTypes';
import styles from './MobileRecordSetupSheet.module.css';

interface MobileRecordSetupSheetProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly songTitle: string;
  readonly activeRigName: string | null;
  readonly isRigLive: boolean;
  readonly inputPeak: number;
  readonly captureMode: CaptureMode;
  readonly onChangeCaptureMode: (mode: CaptureMode) => void;
  readonly guitarGainDb: number;
  readonly onChangeGuitarGainDb: (db: number) => void;
  readonly countInBars: number;
  readonly onChangeCountInBars: (bars: number) => void;
  readonly loopRangeLabel: string | null;
  readonly onOpenRigPicker: () => void;
  readonly onStartRecording: () => void;
}

const CAPTURE_OPTIONS: readonly {
  readonly id: CaptureMode;
  readonly label: string;
  readonly hint: string;
}[] = [
  { id: 'rig_mix', label: 'Rig + Mix', hint: 'Guitar & backing' },
  { id: 'rig_only', label: 'Rig Only', hint: 'Processed amp' },
  { id: 'rig_di', label: 'Rig + DI', hint: 'Wet + dry re-amp' },
];

const COUNT_IN_OPTIONS: readonly { readonly bars: number; readonly label: string }[] = [
  { bars: 0, label: 'Off' },
  { bars: 1, label: '1 Bar' },
  { bars: 2, label: '2 Bars' },
];

export function MobileRecordSetupSheet({
  open,
  onClose,
  songTitle,
  activeRigName,
  isRigLive,
  inputPeak,
  captureMode,
  onChangeCaptureMode,
  guitarGainDb,
  onChangeGuitarGainDb,
  countInBars,
  onChangeCountInBars,
  loopRangeLabel,
  onOpenRigPicker,
  onStartRecording,
}: MobileRecordSetupSheetProps) {
  const radioNav = useRadioGroupKeyboard();
  const hasCaptureChecked = CAPTURE_OPTIONS.some((opt) => opt.id === captureMode);
  const hasCountInChecked = COUNT_IN_OPTIONS.some((opt) => opt.bars === countInBars);
  const peakPct = Math.round(Math.min(1, Math.max(0, inputPeak)) * 100);
  const balanceText =
    guitarGainDb > 0
      ? `Guitar +${guitarGainDb} dB`
      : guitarGainDb < 0
        ? `Guitar ${guitarGainDb} dB`
        : 'Balanced (0 dB)';

  return (
    <MobileActionSheet open={open} onClose={onClose} title={`Record · ${songTitle}`}>
      <div className={styles.sheetStack}>
        <div className={styles.fieldGroup}>
          <span className={styles.fieldLabel}>Capture Source</span>
          <div
            className={styles.modeGrid}
            role="radiogroup"
            aria-label="Capture source"
            onKeyDown={radioNav.onKeyDown}
          >
            {CAPTURE_OPTIONS.map((opt, idx) => {
              const active = captureMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  tabIndex={radioNav.getTabIndex(active, idx, hasCaptureChecked)}
                  aria-checked={active}
                  className={`${styles.modeCard} ${active ? styles.modeCardActive : ''}`}
                  onClick={() => onChangeCaptureMode(opt.id)}
                >
                  <span className={styles.modeTitle}>{opt.label}</span>
                  <span className={styles.modeHint}>{opt.hint}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className={styles.rigCard}>
          <div className={styles.rigCardTop}>
            <div className={styles.rigMeta}>
              <span className={styles.fieldLabel}>Input & NAM Rig</span>
              <span className={styles.rigName}>
                <span
                  className={`${styles.liveDot} ${isRigLive ? styles.liveDotOn : ''}`}
                  aria-hidden="true"
                />
                {activeRigName ?? 'Auto-Arm Active Rig'}
              </span>
            </div>
            <button type="button" className={styles.changeRigBtn} onClick={onOpenRigPicker}>
              Change Rig
            </button>
          </div>
          <div
            className={styles.meterRow}
            role="meter"
            aria-valuenow={peakPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuetext={`${peakPct}%`}
            aria-label="Live input level"
          >
            <span className={styles.meterTag}>IN</span>
            <div className={styles.meterTrack}>
              <div
                className={`${styles.meterFill} ${peakPct >= 92 ? styles.meterHot : ''}`}
                style={{ width: `${Math.max(4, peakPct)}%` }}
              />
            </div>
            <span className={`${styles.meterVal} mono-tabular`}>{peakPct}%</span>
          </div>
        </div>

        {captureMode === 'rig_mix' && (
          <label className={styles.sliderBlock}>
            <div className={styles.sliderHead}>
              <span className={styles.fieldLabel}>Guitar vs. Backing Balance</span>
              <span className={`${styles.sliderValue} mono-tabular`}>{balanceText}</span>
            </div>
            <input
              type="range"
              min={-9}
              max={6}
              step={1}
              value={guitarGainDb}
              className={styles.slider}
              onChange={(e) => onChangeGuitarGainDb(Number(e.target.value))}
            />
          </label>
        )}

        <div className={styles.fieldGroup}>
          <span className={styles.fieldLabel}>Count-In</span>
          <div
            className={styles.countInRow}
            role="radiogroup"
            aria-label="Count-in bars"
            onKeyDown={radioNav.onKeyDown}
          >
            {COUNT_IN_OPTIONS.map((opt, idx) => {
              const active = countInBars === opt.bars;
              return (
                <button
                  key={opt.bars}
                  type="button"
                  role="radio"
                  tabIndex={radioNav.getTabIndex(active, idx, hasCountInChecked)}
                  aria-checked={active}
                  className={`${styles.countInPill} ${active ? styles.countInPillActive : ''}`}
                  onClick={() => onChangeCountInBars(opt.bars)}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {loopRangeLabel && (
          <div className={styles.loopNotice}>
            <span className="material-symbols-outlined" aria-hidden="true">
              repeat
            </span>
            <span>Loop Punch-In Active ({loopRangeLabel}) — auto-stops at B</span>
          </div>
        )}

        <button
          type="button"
          className={styles.startRecBtn}
          onClick={() => {
            onClose();
            onStartRecording();
          }}
        >
          <span className={styles.recDot} aria-hidden="true" />
          <span>Start Recording</span>
        </button>
      </div>
    </MobileActionSheet>
  );
}
