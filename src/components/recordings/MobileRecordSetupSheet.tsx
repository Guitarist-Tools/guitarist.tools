import { memo, useEffect, useState } from 'react';
import { getSharedNativeLiveRig } from '../../audio/nativeLiveRig';
import { useRadioGroupKeyboard } from '../../hooks/useRadioGroupKeyboard';
import type { TranslationKey } from '../../i18n/locales/en';
import { useI18n } from '../../i18n/useI18n';
import { MobileActionSheet } from '../ui/MobileActionSheet';
import type { CaptureMode } from '../../recordings/mobileRecordingTypes';
import styles from './MobileRecordSetupSheet.module.css';

const SETUP_METER_POLL_MS = 90;

interface MobileRecordSetupSheetProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly songTitle: string;
  readonly activeRigName: string | null;
  readonly isRigLive: boolean;
  readonly isNativeRigAvailable?: boolean;
  readonly inputPeak?: number;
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
  readonly labelKey: TranslationKey;
  readonly hintKey: TranslationKey;
}[] = [
  { id: 'rig_mix', labelKey: 'recordings.modeRigMix', hintKey: 'recordings.modeRigMixHint' },
  { id: 'rig_only', labelKey: 'recordings.modeRigOnly', hintKey: 'recordings.modeRigOnlyHint' },
  { id: 'rig_di', labelKey: 'recordings.modeRigDi', hintKey: 'recordings.modeRigDiHint' },
];

const COUNT_IN_OPTIONS: readonly { readonly bars: number; readonly labelKey: TranslationKey }[] = [
  { bars: 0, labelKey: 'common.off' },
  { bars: 1, labelKey: 'recordings.countInOneBar' },
  { bars: 2, labelKey: 'recordings.countInTwoBars' },
];

const SetupInputMeterDisplay = memo(function SetupInputMeterDisplay({
  peak,
}: {
  readonly peak: number;
}) {
  const { t } = useI18n();
  const clamped = Math.min(1, Math.max(0, peak));
  const peakPct = Math.round(clamped * 100);
  const scale = Math.max(0.04, clamped);
  return (
    <div
      className={styles.meterRow}
      role="meter"
      aria-valuenow={peakPct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuetext={`${peakPct}%`}
      aria-label={t('recordings.liveInputAria')}
    >
      <span className={styles.meterTag}>{t('recordings.inputMeterTag')}</span>
      <div className={styles.meterTrack}>
        <div
          className={`${styles.meterFill} ${peakPct >= 92 ? styles.meterHot : ''}`}
          style={{ transform: `scaleX(${scale.toFixed(3)})` }}
        />
      </div>
      <span className={`${styles.meterVal} mono-tabular`}>{peakPct}%</span>
    </div>
  );
});

/**
 * Isolated 11 Hz live input meter mounted ONLY while `MobileRecordSetupSheet` is open,
 * preventing setup-sheet polling from re-rendering `MobileStemMixer`.
 */
export const LiveSetupInputMeter = memo(function LiveSetupInputMeter({
  isNativeAvailable,
}: {
  readonly isNativeAvailable: boolean;
}) {
  const [peak, setPeak] = useState(0);

  useEffect(() => {
    if (!isNativeAvailable) return;
    const engine = getSharedNativeLiveRig();
    const timer = window.setInterval(() => {
      const next = engine.getLiveInputPeak?.() ?? engine.getSnapshot().rig?.inputPeak ?? 0;
      setPeak((prev) => (prev === next ? prev : next));
    }, SETUP_METER_POLL_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [isNativeAvailable]);

  return <SetupInputMeterDisplay peak={isNativeAvailable ? peak : 0} />;
});

export function MobileRecordSetupSheet({
  open,
  onClose,
  songTitle,
  activeRigName,
  isRigLive,
  isNativeRigAvailable = false,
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
  const { t } = useI18n();
  const radioNav = useRadioGroupKeyboard();
  const hasCaptureChecked = CAPTURE_OPTIONS.some((opt) => opt.id === captureMode);
  const hasCountInChecked = COUNT_IN_OPTIONS.some((opt) => opt.bars === countInBars);
  const balanceText =
    guitarGainDb > 0
      ? t('recordings.balancePlus', { db: guitarGainDb })
      : guitarGainDb < 0
        ? t('recordings.balanceMinus', { db: guitarGainDb })
        : t('recordings.balanceZero');

  return (
    <MobileActionSheet
      open={open}
      onClose={onClose}
      title={t('recordings.recordNamedTitle', { name: songTitle })}
    >
      <div className={styles.sheetStack}>
        <div className={styles.fieldGroup}>
          <span className={styles.fieldLabel}>{t('recordings.captureSource')}</span>
          <div
            className={styles.modeGrid}
            role="radiogroup"
            aria-label={t('recordings.captureSourceAria')}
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
                  <span className={styles.modeTitle}>{t(opt.labelKey)}</span>
                  <span className={styles.modeHint}>{t(opt.hintKey)}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className={styles.rigCard}>
          <div className={styles.rigCardTop}>
            <div className={styles.rigMeta}>
              <span className={styles.fieldLabel}>{t('recordings.inputAndRig')}</span>
              <span className={styles.rigName}>
                <span
                  className={`${styles.liveDot} ${isRigLive ? styles.liveDotOn : ''}`}
                  aria-hidden="true"
                />
                {activeRigName ?? t('recordings.autoArmActiveRig')}
              </span>
            </div>
            <button type="button" className={styles.changeRigBtn} onClick={onOpenRigPicker}>
              {t('recordings.changeRig')}
            </button>
          </div>
          {inputPeak !== undefined ? (
            <SetupInputMeterDisplay peak={inputPeak} />
          ) : open ? (
            <LiveSetupInputMeter isNativeAvailable={isNativeRigAvailable} />
          ) : (
            <SetupInputMeterDisplay peak={0} />
          )}
        </div>

        {captureMode === 'rig_mix' && (
          <label className={styles.sliderBlock}>
            <div className={styles.sliderHead}>
              <span className={styles.fieldLabel}>{t('recordings.guitarBalanceLabel')}</span>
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
          <span className={styles.fieldLabel}>{t('songs.countIn')}</span>
          <div
            className={styles.countInRow}
            role="radiogroup"
            aria-label={t('recordings.countInBarsAria')}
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
                  {t(opt.labelKey)}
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
            <span>{t('recordings.loopPunchIn', { range: loopRangeLabel })}</span>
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
          <span>{t('recordings.startRecording')}</span>
        </button>
      </div>
    </MobileActionSheet>
  );
}
