import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { formatLoggedDuration } from '../../domain/routineStats';
import type { HeatmapDayCell } from '../../domain/statisticsAnalytics';
import { Button, Card } from '../ui/Primitives';
import styles from './PracticeHeatmap.module.css';

interface PracticeHeatmapProps {
  readonly cells: readonly HeatmapDayCell[];
  readonly locale: string;
  readonly title: string;
  readonly subtitle: string;
  readonly lessLabel: string;
  readonly moreLabel: string;
  readonly inspectDayLabel: string;
  readonly noPracticeLabel: string;
  readonly runSingularLabel: string;
  readonly runPluralLabel: string;
  readonly onInspectDay: (cell: HeatmapDayCell) => void;
}

const LEVEL_CLASSES = [styles.lvl0, styles.lvl1, styles.lvl2, styles.lvl3, styles.lvl4] as const;

export function PracticeHeatmap({
  cells,
  locale,
  title,
  subtitle,
  lessLabel,
  moreLabel,
  inspectDayLabel,
  noPracticeLabel,
  runSingularLabel,
  runPluralLabel,
  onInspectDay,
}: PracticeHeatmapProps) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const cellRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  useEffect(() => {
    const el = scrollerRef.current;
    if (el && el.scrollWidth > el.clientWidth) {
      el.scrollLeft = el.scrollWidth - el.clientWidth;
    }
  }, [cells.length]);

  const dateFmt = useMemo(
    () => new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric' }),
    [locale],
  );

  const weekdayLabels = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
    // 2026-01-04 is a Sunday
    return [0, 1, 2, 3, 4, 5, 6].map((offset) => {
      const label = fmt.format(new Date(2026, 0, 4 + offset));
      return offset === 1 || offset === 3 || offset === 5 ? label : '';
    });
  }, [locale]);

  const now = new Date();
  const todayStartMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  const activeCell = useMemo(() => {
    if (selectedKey) {
      const selected = cells.find((c) => c.dateKey === selectedKey);
      if (selected && selected.dateMs <= todayStartMs) return selected;
    }
    for (let i = cells.length - 1; i >= 0; i -= 1) {
      const cell = cells[i]!;
      if (cell.dateMs <= todayStartMs && cell.durationSec > 0) return cell;
    }
    for (let i = cells.length - 1; i >= 0; i -= 1) {
      const cell = cells[i]!;
      if (cell.dateMs <= todayStartMs) return cell;
    }
    return cells[cells.length - 1] ?? null;
  }, [cells, selectedKey, todayStartMs]);

  const pastCells = useMemo(
    () => cells.filter((cell) => cell.dateMs <= todayStartMs),
    [cells, todayStartMs],
  );
  const fallbackKey =
    activeCell && activeCell.dateMs <= todayStartMs
      ? activeCell.dateKey
      : (pastCells[pastCells.length - 1]?.dateKey ?? null);

  const handleGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key) ||
      pastCells.length === 0
    ) {
      return;
    }
    const targetBtn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('button');
    const curKey = targetBtn?.dataset.dateKey ?? fallbackKey;
    const currentIdx = pastCells.findIndex((c) => c.dateKey === curKey);
    if (currentIdx < 0) return;

    const last = pastCells.length - 1;
    let nextIdx: number;
    switch (event.key) {
      case 'ArrowLeft':
        nextIdx = Math.max(0, currentIdx - 7);
        break;
      case 'ArrowRight':
        nextIdx = Math.min(last, currentIdx + 7);
        break;
      case 'ArrowUp':
        nextIdx = Math.max(0, currentIdx - 1);
        break;
      case 'ArrowDown':
        nextIdx = Math.min(last, currentIdx + 1);
        break;
      case 'Home':
        nextIdx = 0;
        break;
      case 'End':
        nextIdx = last;
        break;
      default:
        return;
    }

    const nextCell = pastCells[nextIdx];
    if (!nextCell) return;
    event.preventDefault();
    setSelectedKey(nextCell.dateKey);
    const nextBtn = cellRefs.current.get(nextCell.dateKey);
    nextBtn?.focus({ preventScroll: true });
    nextBtn?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  return (
    <Card className={styles.card}>
      <div className={styles.header}>
        <h2 className={styles.title}>{title}</h2>
        <p className={styles.subtitle}>{subtitle}</p>
        <div className={styles.legend} aria-hidden="true">
          <span>{lessLabel}</span>
          {LEVEL_CLASSES.map((cls, idx) => (
            <span key={idx} className={`${styles.legendSwatch} ${cls}`} />
          ))}
          <span>{moreLabel}</span>
        </div>
      </div>

      <div className={styles.heatmapRow}>
        <div className={styles.weekdayLabels} aria-hidden="true">
          {weekdayLabels.map((lbl, idx) => (
            <span key={idx}>{lbl}</span>
          ))}
        </div>
        <div
          ref={scrollerRef}
          className={styles.gridScroller}
          tabIndex={pastCells.length === 0 ? 0 : undefined}
          role="region"
          aria-label={title}
        >
          <div className={styles.gridWrap}>
            <div className={styles.weeksGrid} onKeyDown={handleGridKeyDown}>
              {cells.map((cell) => {
                if (cell.dateMs > todayStartMs) {
                  return (
                    <span
                      key={cell.dateKey}
                      className={`${styles.cell} ${styles.cellFuture}`}
                      aria-hidden="true"
                    />
                  );
                }
                const formattedDate = dateFmt.format(new Date(cell.dateMs));
                const durText =
                  cell.durationSec > 0 ? formatLoggedDuration(cell.durationSec) : noPracticeLabel;
                const isSelected = activeCell?.dateKey === cell.dateKey;
                const isTabStop = cell.dateKey === fallbackKey;
                return (
                  <button
                    key={cell.dateKey}
                    ref={(el) => {
                      if (el) cellRefs.current.set(cell.dateKey, el);
                      else cellRefs.current.delete(cell.dateKey);
                    }}
                    data-date-key={cell.dateKey}
                    type="button"
                    tabIndex={isTabStop ? 0 : -1}
                    className={`${styles.cell} ${LEVEL_CLASSES[cell.level]} ${isSelected ? styles.cellSelected : ''}`}
                    title={`${formattedDate}: ${durText}${cell.runCount > 0 ? ` (${cell.runCount})` : ''}`}
                    aria-label={`${formattedDate}: ${durText}`}
                    aria-pressed={isSelected}
                    onClick={() => setSelectedKey(cell.dateKey)}
                    onMouseEnter={() => setSelectedKey(cell.dateKey)}
                  />
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {activeCell && (
        <div className={styles.dayDetail}>
          <div className={styles.dayDetailMain}>
            <span className={styles.dayDetailDate}>
              {dateFmt.format(new Date(activeCell.dateMs))}
            </span>
            <span className="mono-tabular">
              {activeCell.durationSec > 0
                ? `${formatLoggedDuration(activeCell.durationSec)} · ${activeCell.runCount} ${activeCell.runCount === 1 ? runSingularLabel : runPluralLabel}`
                : noPracticeLabel}
            </span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            icon="open_in_new"
            className={activeCell.runCount > 0 ? undefined : styles.dayDetailActionHidden}
            disabled={activeCell.runCount === 0}
            tabIndex={activeCell.runCount > 0 ? 0 : -1}
            aria-hidden={activeCell.runCount === 0}
            onClick={() => onInspectDay(activeCell)}
          >
            {inspectDayLabel}
          </Button>
        </div>
      )}
    </Card>
  );
}
