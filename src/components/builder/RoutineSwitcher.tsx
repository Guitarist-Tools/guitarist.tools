import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { indexRoutines, routineSearchKey, searchRoutines, type RoutineSort } from '../../domain/routineSearch';
import type { Workout } from '../../domain/types';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { useViewportClearanceMaxHeight } from '../../utils/useViewportClearanceMaxHeight';
import { Button } from '../ui/Primitives';
import { RoutineSearchField } from './RoutineSearchField';
import styles from './RoutineSwitcher.module.css';

function highlight(text: string, terms: readonly string[]) {
  if (!terms.length) return text;
  return text.split(/([\p{L}\p{M}\p{N}#♯♭♮]+)/u).map((part, index) => {
    const word = routineSearchKey(part);
    return terms.some(term => word.includes(term)) ? <mark key={index}>{part}</mark> : part;
  });
}

interface RoutineSwitcherProps {
  id: string;
  workouts: readonly Workout[];
  selectedId?: string;
  sort: RoutineSort;
  onSort: (sort: RoutineSort) => void;
  onSelect: (routine: Workout) => void;
  onClose: () => void;
}

export function RoutineSwitcher({
  id, workouts, selectedId, sort, onSort, onSelect, onClose,
}: RoutineSwitcherProps) {
  const { locale, t } = useI18n();
  const { data, toggleRoutinePin } = usePractice();
  const [query, setQuery] = useState('');
  const panel = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const toggledPin = useRef<HTMLButtonElement | null>(null);
  const entries = useMemo(
    () =>
      indexRoutines(
        workouts,
        data.sessions,
        data.pinnedRoutineIds,
        t('builder.untitledRoutine'),
        data.practiceActivities,
      ),
    [workouts, data.sessions, data.pinnedRoutineIds, data.practiceActivities, t],
  );
  const results = useMemo(() => searchRoutines(entries, query, sort, locale), [entries, query, sort, locale]);
  const terms = routineSearchKey(query).split(' ').filter(Boolean);
  const date = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }), [locale]);

  useLayoutEffect(() => {
    if (!window.matchMedia?.('(pointer: coarse)').matches) {
      search.current?.focus({ preventScroll: true });
    }
  }, []);

  useViewportClearanceMaxHeight({
    active: true,
    scrollContainerRef: list,
    surfaceRef: panel,
    stickyHostRef: panel,
    dependencyKey: locale,
  });

  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [query, sort]);

  // A pin changes row order. Keep the same action in view and reachable by keyboard.
  useLayoutEffect(() => {
    const button = toggledPin.current;
    if (!button) return;
    toggledPin.current = null;
    button.focus({ preventScroll: true });
    button.parentElement?.scrollIntoView({ block: 'nearest' });
  }, [data.pinnedRoutineIds]);

  const navigateResults = (event: KeyboardEvent, index = -1) => {
    if (event.nativeEvent.isComposing || !results.length) return;
    let next: number;
    if (event.key === 'ArrowDown') next = (index + 1) % results.length;
    else if (event.key === 'ArrowUp') next = index < 0 ? results.length - 1 : index - 1;
    else if (index >= 0 && event.key === 'Home') next = 0;
    else if (index >= 0 && event.key === 'End') next = results.length - 1;
    else if (index < 0 && event.key === 'Enter') {
      event.preventDefault();
      onSelect(results[0]!.entry.workout);
      return;
    } else return;
    event.preventDefault();
    if (next < 0) search.current?.focus();
    else list.current?.children[next]?.querySelector('button')?.focus();
  };

  return (
    <section
      id={id}
      ref={panel}
      aria-label={t('today.savedRoutines')}
      className={styles.panel}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className={styles.tools}>
        <RoutineSearchField
          ref={search}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => navigateResults(event)}
          enterKeyHint="go"
        />
        <Button variant="ghost" icon="close" aria-label={t('common.close')} onClick={onClose} />
      </div>
      <div className={styles.sortBar}>
        <span role="status" className="mono-tabular">
          {query.trim() && `${results.length} / `}{entries.length}{' '}
          {t(entries.length === 1 ? 'stats.routineSingular' : 'stats.routinePlural')}
        </span>
        <select aria-label={t('builder.sortRoutines')} value={sort}
          onChange={(event) => onSort(event.target.value as RoutineSort)}>
          <option value="recent">{t('stats.col.lastPlayed')}</option>
          <option value="name">{t('builder.nameAsc')}</option>
          <option value="short">{t('builder.shortest')}</option>
          <option value="long">{t('builder.longest')}</option>
        </select>
      </div>
      <ul className={styles.results} ref={list}>
        {results.length === 0 && (
          <li className={styles.empty}>
            {t('builder.noRoutinesFound')}
            <Button size="sm" onClick={() => {
              setQuery('');
              search.current?.focus();
            }}>{t('songs.clearSearchAria')}</Button>
          </li>
        )}
        {results.map(({ entry, match }, index) => {
          const { workout, displayName: name, durationMin, playCount, lastPlayedIso, pinned } = entry;
          const pinLabel = t(pinned ? 'builder.unpinRoutine' : 'builder.pinRoutine', { name });
          return (
            <li className={styles.row} key={workout.id} data-selected={selectedId === workout.id}>
              <button
                type="button"
                className={styles.result}
                aria-current={selectedId === workout.id ? 'true' : undefined}
                onClick={(event) => {
                  // WebKit doesn't focus clicked buttons. Keep Escape and arrow keys in the list.
                  event.currentTarget.focus({ preventScroll: true });
                  onSelect(workout);
                }}
                onKeyDown={(event) => navigateResults(event, index)}
              >
                <span className={styles.line}>
                  <span className={styles.name}>{highlight(name, terms)}</span>{' '}
                  <span className={`${styles.duration} mono-tabular`}>{durationMin} {t('common.min')}</span>
                </span>{' '}
                <span className={styles.meta}>
                  {data.activeTodayWorkoutId === workout.id && (
                    <>
                      <span className={styles.today}>{t('nav.today')}</span>{' '}
                    </>
                  )}
                  {match ? <span>{highlight(match, terms)}</span> : (
                    <>
                      <span>
                        {workout.blocks.length} {t(workout.blocks.length === 1 ? 'common.exercise' : 'common.exercises')}
                        {' · '}{playCount} {t(playCount === 1 ? 'common.playSingular' : 'common.playPlural')}
                      </span>
                      {sort === 'recent' && (
                        <>
                          {' '}
                          <span className={styles.date}>
                            <span className="sr-only">{t('stats.col.lastPlayed')} </span>
                            {lastPlayedIso ? date.format(new Date(lastPlayedIso)) : t('common.never')}
                          </span>
                        </>
                      )}
                    </>
                  )}
                </span>
              </button>
              <Button
                variant="ghost"
                size="sm"
                className={styles.pin}
                aria-label={pinLabel}
                title={pinLabel}
                icon={pinned ? 'star' : 'star_outline'}
                data-pinned={pinned}
                onKeyDown={(event) => navigateResults(event, index)}
                onClick={(event) => {
                  toggledPin.current = event.currentTarget;
                  toggleRoutinePin(workout.id);
                }}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
