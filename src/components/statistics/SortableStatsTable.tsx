import { useId, useMemo, useState, type ReactNode } from 'react';
import styles from './SortableStatsTable.module.css';

export interface SortableColumn<T> {
  readonly id: string;
  readonly label: string;
  readonly align?: 'start' | 'end';
  readonly sortType?: 'text' | 'number';
  readonly sortValue?: (row: T) => string | number;
  readonly renderCell: (row: T) => ReactNode;
  readonly mono?: boolean;
}

interface SortableStatsTableProps<T> {
  readonly caption: string;
  readonly rows: readonly T[];
  readonly getRowKey: (row: T) => string;
  readonly columns: readonly SortableColumn<T>[];
  readonly defaultSortId?: string;
  readonly defaultSortDir?: 'ascending' | 'descending';
  readonly locale: string;
  readonly onRowClick?: (row: T) => void;
}

export function SortableStatsTable<T>({
  caption,
  rows,
  getRowKey,
  columns,
  defaultSortId,
  defaultSortDir = 'descending',
  locale,
  onRowClick,
}: SortableStatsTableProps<T>) {
  const captionId = useId();
  const [sortId, setSortId] = useState<string | null>(defaultSortId ?? null);
  const [sortDir, setSortDir] = useState<'ascending' | 'descending'>(defaultSortDir);
  const [announcement, setAnnouncement] = useState('');

  const collator = useMemo(
    () => new Intl.Collator(locale, { numeric: true, sensitivity: 'base' }),
    [locale],
  );

  const sortedRows = useMemo(() => {
    const col = columns.find((c) => c.id === sortId);
    if (!col || !col.sortValue) return rows;
    const factor = sortDir === 'ascending' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const va = col.sortValue!(a);
      const vb = col.sortValue!(b);
      if (col.sortType === 'number') {
        return factor * (Number(va) - Number(vb));
      }
      return factor * collator.compare(String(va), String(vb));
    });
  }, [rows, columns, sortId, sortDir, collator]);

  const handleToggleSort = (col: SortableColumn<T>) => {
    const nextDir: 'ascending' | 'descending' =
      sortId === col.id && sortDir === 'ascending' ? 'descending' : 'ascending';
    setSortId(col.id);
    setSortDir(nextDir);
    setAnnouncement(`Sorted by ${col.label}, ${nextDir}, ${rows.length} rows`);
  };

  return (
    <div
      className={styles.wrapper}
      tabIndex={0}
      role="region"
      aria-labelledby={captionId}
    >
      <span role="status" className={styles.srOnly}>
        {announcement}
      </span>
      <table className={styles.table}>
        <caption id={captionId} className={styles.srOnly}>
          {caption}
        </caption>
        <thead>
          <tr>
            {columns.map((col) => {
              const isSorted = sortId === col.id;
              return (
                <th
                  key={col.id}
                  scope="col"
                  aria-sort={isSorted ? sortDir : undefined}
                  className={col.align === 'end' ? styles.alignEnd : undefined}
                >
                  {col.sortValue ? (
                    <button
                      type="button"
                      className={`${styles.sortBtn} ${col.align === 'end' ? styles.sortBtnEnd : ''}`}
                      aria-description="Sortable"
                      onClick={() => handleToggleSort(col)}
                    >
                      <span>{col.label}</span>
                      <span
                        className={`material-symbols-outlined ${styles.sortIcon}`}
                        aria-hidden="true"
                      >
                        arrow_upward
                      </span>
                    </button>
                  ) : (
                    col.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sortedRows.map((row) => (
            <tr
              key={getRowKey(row)}
              className={onRowClick ? styles.clickableRow : undefined}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
            >
              {columns.map((col) => (
                <td
                  key={col.id}
                  data-label={col.label}
                  className={[
                    col.mono ? 'mono-tabular' : '',
                    col.align === 'end' ? styles.alignEnd : '',
                  ]
                    .filter(Boolean)
                    .join(' ') || undefined}
                >
                  {col.renderCell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
