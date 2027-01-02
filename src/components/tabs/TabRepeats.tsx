import type { TabBar } from '../../domain/tabModel';
import { ENDING_ROW_PX, REPEAT_BARLINE_PX } from '../../domain/tabSheetLayout';
import { useI18n } from '../../i18n/useI18n';
import styles from './TabRepeats.module.css';

interface EndingProps {
  bar?: TabBar;
  previous?: number;
  next?: number;
  zoom: number;
}

/** One segment per measure. A line break continues the rule without a new number or hook. */
export function TabEndingRow({ bar, previous, next, zoom }: EndingProps) {
  const { t } = useI18n();
  const volta = bar?.volta;
  const count = bar?.repeatEnd;
  const starts = volta !== previous;
  const ends = volta !== next;
  const title = volta && starts ? t('tabMeasure.voltaTitle', { volta }) : undefined;
  return (
    <div className={styles.endingRow} style={{ height: ENDING_ROW_PX * zoom }}>
      {volta && (
        <span
          className={styles.volta}
          data-volta={volta}
          data-volta-start={starts || undefined}
          data-volta-end={ends || undefined}
          data-closed={ends && count ? true : undefined}
          role={starts ? 'img' : undefined}
          aria-label={title}
          title={title}
        >
          {starts && `${volta}.`}
        </span>
      )}
      {count && count > 2 && (
        <span className={styles.count} data-repeat-count={count} title={t('tabMeasure.repeatTitle', { count })}>
          {count}×
        </span>
      )}
    </div>
  );
}

/** Centre dots in the two nearest spaces, including on even-string instruments. */
export function TabRepeatBarlines({ bar, strings, zoom }: { bar: TabBar; strings: number; zoom: number }) {
  const { t } = useI18n();
  const offset = (strings % 2 ? 50 : 100) / (strings - 1);
  function mark(side: 'start' | 'end', label: string) {
    return (
      <svg
        className={styles.barline}
        data-repeat-barline={side}
        role="img"
        aria-label={label}
        width={REPEAT_BARLINE_PX * zoom}
        fill="currentColor"
      >
        <rect width={3 * zoom} height="100%" />
        <rect x={5 * zoom} width={1.2 * zoom} height="100%" />
        <circle cx={9.6 * zoom} cy={`${50 - offset}%`} r={1.8 * zoom} />
        <circle cx={9.6 * zoom} cy={`${50 + offset}%`} r={1.8 * zoom} />
      </svg>
    );
  }
  return <>
    {bar.repeatStart && mark('start', t('tabMeasure.repeatStartTitle'))}
    {bar.repeatEnd && mark('end', t('tabMeasure.repeatTitle', { count: bar.repeatEnd }))}
  </>;
}
