import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { TabLibraryState } from '../../domain/tabBuilder';
import { useI18n } from '../../i18n/useI18n';
import { groupTabCandidates, searchTabCandidates, type TabPickerItem } from '../../tracks/tabPicker';
import type { SyncedTabCandidate } from '../../tracks/tabSyncMath';
import { useViewportClearanceMaxHeight } from '../../utils/useViewportClearanceMaxHeight';
import { getFloatingViewportBounds } from '../tabBuilder/positionPopoverFallback';
import { MobileActionSheet } from '../ui/MobileActionSheet';
import styles from './SyncedTabPicker.module.css';

interface PickerProps {
  id: string;
  library: TabLibraryState;
  candidates: readonly SyncedTabCandidate[];
  selected: SyncedTabCandidate | null;
  autoMatchedKey: string | null;
  isPhone: boolean;
  onSelect: (key: string) => void;
}

type Row =
  | { id: string | null; folder: string; count: number; expanded: boolean }
  | { item: TabPickerItem; parent?: number };

function PickerContents({
  library, candidates, selected, autoMatchedKey, isPhone, onSelect,
}: Omit<PickerProps, 'id'>) {
  const { t } = useI18n();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string | null>>(() => new Set());
  const [cursor, setCursor] = useState(-1);
  const searching = query.trim().length > 0;

  const groups = useMemo(
    () => groupTabCandidates(candidates, library, t('tabs.myTabs'), t('nav.songs'), autoMatchedKey),
    [candidates, library, autoMatchedKey, t],
  );

  const rows = useMemo(() => {
    if (query.trim()) {
      return searchTabCandidates(groups.flatMap(g => g.items), query).map<Row>(item => ({ item }));
    }
    const result: Row[] = [];
    for (const { id, path, items } of groups) {
      const parent = result.length;
      const expanded = !collapsed.has(id);
      result.push({ id, folder: path, count: items.length, expanded });
      if (expanded) for (const item of items) result.push({ item, parent });
    }
    return result;
  }, [collapsed, groups, query]);

  useViewportClearanceMaxHeight({ active: true, scrollContainerRef: list });
  useLayoutEffect(() => {
    if (!isPhone) input.current?.focus({ preventScroll: true });
  }, [isPhone]);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    if (cursor <= 0) el.scrollTop = 0;
    else el.children[cursor]?.scrollIntoView({ block: 'nearest' });
  }, [cursor, query]);

  const activate = (row: Row, index: number) => {
    if ('item' in row) {
      onSelect(row.item.candidate.key);
      return;
    }
    const next = new Set(collapsed);
    if (row.expanded) next.add(row.id);
    else next.delete(row.id);
    if (!isPhone) input.current?.focus({ preventScroll: true });
    setCollapsed(next);
    setCursor(index);
  };

  const navigate = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || !rows.length) return;
    const row = rows[cursor];
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const start = cursor < 0 && delta < 0 ? 0 : cursor;
      setCursor((start + delta + rows.length) % rows.length);
    } else if (event.key === 'Enter' && row) {
      activate(row, cursor);
    } else if (!searching && row && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
      const right = event.key === 'ArrowRight';
      if ('folder' in row) {
        if (right !== row.expanded) activate(row, cursor);
        else if (right) setCursor(cursor + 1);
      } else if (!right && row.parent !== undefined) setCursor(row.parent);
    } else return;
    event.preventDefault();
  };

  return (
    <div className={styles.content} data-no-sheet-drag="true">
      <div className={styles.search}>
        <span className="material-symbols-outlined" aria-hidden="true">search</span>
        <input
          ref={input}
          type="search"
          role="combobox"
          aria-label={t('tabs.searchPlaceholder')}
          placeholder={t('tabs.searchPlaceholder')}
          aria-haspopup={searching ? 'listbox' : 'tree'}
          aria-controls={listId}
          aria-expanded="true"
          aria-autocomplete="list"
          aria-activedescendant={rows[cursor] ? listId + '-' + cursor : undefined}
          value={query}
          onChange={e => {
            setQuery(e.target.value);
            setCursor(e.target.value.trim() ? 0 : -1);
          }}
          onKeyDown={navigate}
        />
      </div>
      <div ref={list} id={listId} className={styles.list} role={searching ? 'listbox' : 'tree'}
        aria-label={t('syncedTab.tabSource')}>
        {rows.map((row, index) => {
          const common = {
            id: listId + '-' + index,
            tabIndex: -1,
            'data-active': cursor === index,
            onClick: () => activate(row, index),
          };
          if ('folder' in row) {
            return (
              <button {...common} type="button" key={row.id === null ? 'root' : 'folder:' + row.id} role="treeitem"
                aria-level={1} aria-expanded={row.expanded} className={styles.folder}>
                <span className="material-symbols-outlined" aria-hidden="true">
                  {row.expanded ? 'expand_more' : 'chevron_right'}
                </span>
                <span>{row.folder}</span>
                <span className={styles.count}>{row.count}</span>
              </button>
            );
          }
          const { candidate, path } = row.item;
          const current = candidate.key === selected?.key;
          return (
            <button {...common} type="button" key={candidate.key} role={searching ? 'option' : 'treeitem'}
              aria-level={searching ? undefined : 2} aria-selected={current} className={styles.track}>
              <span className={styles.details}>
                <span className={styles.title}>
                  {candidate.title}
                  {candidate.artist && <span> — {candidate.artist}</span>}
                </span>
                <span>{candidate.trackName} · {t('syncedTab.barsCount', { count: candidate.bars.length })}</span>
                {searching && <span className={styles.path}>{path}</span>}
              </span>
              {candidate.key === autoMatchedKey && <span className={styles.match}>{t('songs.recommendedBadge')}</span>}
              {current && <span className="material-symbols-outlined" aria-hidden="true">check</span>}
            </button>
          );
        })}
      </div>
      {!rows.length && <p className={styles.empty} role="status">{t('tabs.noSearchMatch')}</p>}
    </div>
  );
}

export function SyncedTabPicker(props: PickerProps) {
  const { id, isPhone, candidates, selected, onSelect } = props;
  const { t } = useI18n();
  const trigger = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const title = selected
    ? [selected.title, selected.artist].filter(Boolean).join(' — ') + ' · ' + selected.trackName +
      ' (' + t('syncedTab.barsCount', { count: selected.bars.length }) + ')'
    : t(candidates.length ? 'syncedTab.chooseTabOption' : 'syncedTab.noTabsOption');

  useLayoutEffect(() => {
    const panel = popover.current;
    const button = trigger.current;
    if (!open || !panel || !button) return;
    const place = () => {
      const bounds = getFloatingViewportBounds();
      const rect = button.getBoundingClientRect();
      const below = bounds.bottom - rect.bottom - 6;
      const above = rect.top - bounds.top - 6;
      const up = below < 320 && above > below;
      panel.style.left = Math.max(bounds.left, Math.min(rect.left, bounds.right - panel.offsetWidth)) + 'px';
      panel.style.top = up ? 'auto' : rect.bottom + 6 + 'px';
      panel.style.bottom = up ? window.innerHeight - rect.top + 6 + 'px' : 'auto';
      panel.style.maxHeight = Math.max(0, up ? above : below) + 'px';
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, isPhone]);

  const close = () => {
    if (isPhone) setOpen(false);
    else popover.current?.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  };
  const content = open && (
    <PickerContents {...props} onSelect={key => {
      close();
      onSelect(key);
    }} />
  );

  return (
    <>
      <button
        type="button"
        ref={trigger}
        id={id}
        className={styles.trigger}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('syncedTab.tabSource') + ' ' + title}
        disabled={!candidates.length}
        title={title}
        popoverTarget={isPhone ? undefined : id + '-picker'}
        onClick={() => { if (isPhone) setOpen(true); }}
      >
        <span>{title}</span>
        <span className="material-symbols-outlined" aria-hidden="true">expand_more</span>
      </button>
      {isPhone ? (
        <MobileActionSheet open={open} onClose={close} title={t('syncedTab.selectTab')}>
          {content}
        </MobileActionSheet>
      ) : (
        <div id={id + '-picker'} ref={popover} className={styles.popover} role="dialog"
          aria-label={t('syncedTab.selectTab')} popover="auto"
          onToggle={e => setOpen(e.currentTarget.matches(':popover-open'))}
          onBlur={e => {
            if (e.relatedTarget instanceof Node && e.relatedTarget !== trigger.current &&
                !e.currentTarget.contains(e.relatedTarget)) e.currentTarget.hidePopover();
          }}
          onKeyDown={e => {
            if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              close();
            }
          }}>
          {content}
        </div>
      )}
    </>
  );
}
