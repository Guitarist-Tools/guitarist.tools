import { useI18n } from '../../i18n/useI18n';
import { formatLoopFineTime } from '../../tracks/mobileLoopHelpers';
import type { TrackLoopRange } from '../../tracks/trackLoopMath';
import { MobileActionSheet } from '../ui/MobileActionSheet';
import styles from './MobileStemMixer.module.css';

interface MobileLoopSheetProps {
  readonly open: boolean;
  readonly loopEnabled: boolean;
  readonly loopRange: TrackLoopRange | null;
  readonly barRangeLabel: string | null;
  readonly onToggleEnabled: () => void;
  readonly onSetStartNow: () => void;
  readonly onSetEndNow: () => void;
  readonly onNudgeEdge: (edge: 'start' | 'end', deltaSec: number) => void;
  readonly onShiftWindow: (direction: -1 | 1) => void;
  readonly onScaleWindow: (factor: 0.5 | 2) => void;
  readonly onJumpToStart: () => void;
  readonly onClearLoop: () => void;
  readonly onClose: () => void;
}

const NUDGE_STEPS = [-1, -0.5, 0.5, 1] as const;

/** Touch-friendly A-B loop precision tuning sheet (Now, ±0.5s/±1s nudges, shift, ½×/2×). */
export function MobileLoopSheet({
  open,
  loopEnabled,
  loopRange,
  barRangeLabel,
  onToggleEnabled,
  onSetStartNow,
  onSetEndNow,
  onNudgeEdge,
  onShiftWindow,
  onScaleWindow,
  onJumpToStart,
  onClearLoop,
  onClose,
}: MobileLoopSheetProps) {
  const { t } = useI18n();
  const rangeLabel = loopRange
    ? (barRangeLabel ?? `${formatLoopFineTime(loopRange.startTime)}–${formatLoopFineTime(loopRange.endTime)}`)
    : null;
  const title = rangeLabel
    ? t('songs.abLoopWithRange', { range: rangeLabel })
    : t('songs.abLoopTitle');

  return (
    <MobileActionSheet open={open} onClose={onClose} title={title}>
      <div className={styles.sheetSection}>
        <div className={styles.sheetToggleRow}>
          <div className={styles.countInGroup}>
            <button
              type="button"
              aria-pressed={loopEnabled}
              className={`${styles.sheetPill} ${loopEnabled ? styles.sheetPillActive : ''}`}
              onClick={onToggleEnabled}
            >
              {loopEnabled ? t('songs.loopOn') : t('songs.loopOff')}
            </button>
            <button
              type="button"
              className={styles.sheetPill}
              disabled={!loopRange}
              onClick={onJumpToStart}
            >
              {t('songs.fromA')}
            </button>
          </div>
          <button
            type="button"
            className={styles.sheetResetBtn}
            disabled={!loopRange}
            onClick={() => {
              onClearLoop();
              onClose();
            }}
          >
            {t('common.clear')}
          </button>
        </div>

        {loopRange && (
          <>
            <LoopEdgeControlRow
              label={t('songs.startA')}
              timeLabel={formatLoopFineTime(loopRange.startTime)}
              nowLabel={t('songs.now')}
              onSetNow={onSetStartNow}
              onNudge={(delta) => onNudgeEdge('start', delta)}
            />
            <LoopEdgeControlRow
              label={t('songs.endB')}
              timeLabel={formatLoopFineTime(loopRange.endTime)}
              nowLabel={t('songs.now')}
              onSetNow={onSetEndNow}
              onNudge={(delta) => onNudgeEdge('end', delta)}
            />

            <div className={styles.loopActionGrid}>
              <button
                type="button"
                className={styles.sheetPill}
                onClick={() => onShiftWindow(-1)}
              >
                {t('songs.prevShift')}
              </button>
              <button
                type="button"
                className={styles.sheetPill}
                onClick={() => onScaleWindow(0.5)}
              >
                ½×
              </button>
              <button
                type="button"
                className={styles.sheetPill}
                onClick={() => onScaleWindow(2)}
              >
                2×
              </button>
              <button
                type="button"
                className={styles.sheetPill}
                onClick={() => onShiftWindow(1)}
              >
                {t('songs.nextShift')}
              </button>
            </div>
          </>
        )}
      </div>
    </MobileActionSheet>
  );
}

interface LoopEdgeControlRowProps {
  readonly label: string;
  readonly timeLabel: string;
  readonly nowLabel: string;
  readonly onSetNow: () => void;
  readonly onNudge: (deltaSec: number) => void;
}

function LoopEdgeControlRow({
  label,
  timeLabel,
  nowLabel,
  onSetNow,
  onNudge,
}: LoopEdgeControlRowProps) {
  return (
    <div className={styles.loopEdgeBlock}>
      <div className={styles.loopEdgeHead}>
        <span className={styles.sheetLabel}>{label}</span>
        <span className={`${styles.loopEdgeTime} mono-tabular`}>{timeLabel}</span>
      </div>
      <div className={styles.loopNudgeGrid}>
        {NUDGE_STEPS.slice(0, 2).map((delta) => (
          <button
            key={delta}
            type="button"
            className={styles.sheetPill}
            onClick={() => onNudge(delta)}
          >
            {delta}s
          </button>
        ))}
        <button
          type="button"
          className={`${styles.sheetPill} ${styles.sheetPillActive}`}
          onClick={onSetNow}
        >
          {nowLabel}
        </button>
        {NUDGE_STEPS.slice(2).map((delta) => (
          <button
            key={delta}
            type="button"
            className={styles.sheetPill}
            onClick={() => onNudge(delta)}
          >
            +{delta}s
          </button>
        ))}
      </div>
    </div>
  );
}
