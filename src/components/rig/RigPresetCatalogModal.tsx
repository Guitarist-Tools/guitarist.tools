import { useEffect, useMemo, useRef, useState } from 'react';
import { formatChainSummary, type SavedRigPreset } from '../../domain/pedalboard';
import {
  classifyRigPresetCategory,
  filterAndSortRigs,
  pickRigPreviewSample,
  summarizeRigTone,
  type RigPresetCategory,
} from '../../domain/rigSearch';
import type { RigAuditionControls } from '../../audio/guitarSynth';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/locales/en';
import { Badge, Button, ModalDialog } from '../ui/Primitives';
import styles from './RigPresetCatalogModal.module.css';

type CatalogFilter = 'all' | 'user' | RigPresetCategory;

const CATEGORY_LABEL_KEYS: Readonly<Record<RigPresetCategory, TranslationKey>> = {
  clean: 'rig.catalogFilterClean',
  crunch: 'rig.catalogFilterCrunch',
  'high-gain': 'rig.catalogFilterHighGain',
  bass: 'rig.catalogFilterBass',
};

const CATEGORY_FILTERS: ReadonlyArray<{ id: CatalogFilter; labelKey: TranslationKey }> = [
  { id: 'all', labelKey: 'rig.catalogFilterAll' },
  { id: 'user', labelKey: 'rig.catalogFilterUser' },
  { id: 'clean', labelKey: 'rig.catalogFilterClean' },
  { id: 'crunch', labelKey: 'rig.catalogFilterCrunch' },
  { id: 'high-gain', labelKey: 'rig.catalogFilterHighGain' },
  { id: 'bass', labelKey: 'rig.catalogFilterBass' },
];

interface RigPresetCatalogModalProps {
  open: boolean;
  rigs: readonly SavedRigPreset[];
  activeRigId: string | null;
  auditionControls: RigAuditionControls;
  onSelectRig: (rigId: string) => void;
  onClose: () => void;
}

/**
 * Searchable, categorized Studio Precision Rig Preset Catalog with 1-click live audio preview.
 */
export function RigPresetCatalogModal({
  open,
  rigs,
  activeRigId,
  auditionControls,
  onSelectRig,
  onClose,
}: RigPresetCatalogModalProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<CatalogFilter>('all');
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const raf = window.requestAnimationFrame(() => searchRef.current?.focus());
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  const counts = useMemo(() => {
    const map: Record<CatalogFilter, number> = {
      all: rigs.length,
      user: 0,
      clean: 0,
      crunch: 0,
      'high-gain': 0,
      bass: 0,
    };
    for (const rig of rigs) {
      if (!rig.isFactory) map.user += 1;
      map[classifyRigPresetCategory(rig)] += 1;
    }
    return map;
  }, [rigs]);

  const filteredRigs = useMemo(() => {
    const byCategory = rigs.filter((rig) => {
      if (filter === 'all') return true;
      if (filter === 'user') return !rig.isFactory;
      return classifyRigPresetCategory(rig) === filter;
    });
    const ranked = filterAndSortRigs(byCategory, query);
    // Keep user presets ahead of factory presets when not searching
    if (!query.trim()) {
      return [...ranked].sort((a, b) => Number(Boolean(a.isFactory)) - Number(Boolean(b.isFactory)));
    }
    return ranked;
  }, [filter, query, rigs]);

  const handleClose = () => {
    auditionControls.stop();
    setPreviewingId(null);
    onClose();
  };

  const handlePreview = (rig: SavedRigPreset) => {
    auditionControls.prepare();
    setPreviewingId(rig.id);
    auditionControls.play(pickRigPreviewSample(rig), rig.board);
  };

  const handlePick = (rig: SavedRigPreset) => {
    auditionControls.stop();
    setPreviewingId(null);
    onSelectRig(rig.id);
    onClose();
  };

  return (
    <ModalDialog
      open={open}
      title={t('rig.catalogTitle')}
      size="xl"
      scrollMode="inner"
      dialogClassName={styles.catalogDialog}
      onClose={handleClose}
      footer={
        <>
          <span className={styles.footerSummary}>
            {t('rig.catalogFooter', { shown: filteredRigs.length, total: rigs.length })}
          </span>
          <Button variant="secondary" size="md" onClick={handleClose}>
            {t('common.close')}
          </Button>
        </>
      }
    >
      <div className={styles.wrap}>
        <search className={styles.toolbar} aria-label={t('rig.catalogSearchGroupAria')}>
          <div className={styles.searchField}>
            <span className={`material-symbols-outlined ${styles.searchIcon}`} aria-hidden="true">
              search
            </span>
            <input
              ref={searchRef}
              type="search"
              className={styles.searchInput}
              value={query}
              placeholder={t('rig.catalogSearchPlaceholder')}
              aria-label={t('rig.catalogSearchAria')}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className={styles.clearBtn}
                aria-label={t('rig.catalogClearSearchAria')}
                onClick={() => {
                  setQuery('');
                  searchRef.current?.focus();
                }}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  close
                </span>
              </button>
            )}
          </div>

          <div className={styles.filterRow} role="group" aria-label={t('rig.catalogFilterAria')}>
            {CATEGORY_FILTERS.map((item) => {
              const active = filter === item.id;
              const count = counts[item.id];
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  className={`${styles.filterChip} ${active ? styles.filterChipActive : ''}`}
                  onClick={() => setFilter(item.id)}
                >
                  <span>{t(item.labelKey)}</span>
                  <span className={`${styles.filterCount} mono-tabular`}>{count}</span>
                </button>
              );
            })}
          </div>
        </search>

        <div className={styles.resultsViewport}>
          {filteredRigs.length === 0 ? (
            <div className={styles.emptyState}>
              <span className={`material-symbols-outlined ${styles.emptyIcon}`} aria-hidden="true">
                search_off
              </span>
              <p className={styles.emptyTitle}>{t('rig.catalogEmptyTitle')}</p>
              <p className={styles.emptySub}>{t('rig.catalogEmptySub')}</p>
              {(query || filter !== 'all') && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setQuery('');
                    setFilter('all');
                  }}
                >
                  {t('rig.catalogResetFilters')}
                </Button>
              )}
            </div>
          ) : (
            <ul className={styles.grid} aria-label={t('rig.catalogListAria')}>
              {filteredRigs.map((rig) => {
                const isActive = rig.id === activeRigId;
                const isPreviewing = rig.id === previewingId;
                const category = classifyRigPresetCategory(rig);
                const hasT3k = Boolean(rig.board.nam.modelTone3000 || rig.board.nam.irTone3000);
                const chainSummary = formatChainSummary(rig.board);

                return (
                  <li
                    key={rig.id}
                    className={`${styles.card} ${isActive ? styles.cardActive : ''} ${
                      isPreviewing ? styles.cardPreviewing : ''
                    }`}
                  >
                    <div className={styles.cardTop}>
                      <div className={styles.cardTitleGroup}>
                        <div className={styles.cardTitleRow}>
                          <span className={styles.cardName}>{rig.name}</span>
                          {isActive && <Badge tone="success">{t('common.active')}</Badge>}
                          {!rig.isFactory && <Badge tone="accent">{t('rig.catalogUserBadge')}</Badge>}
                        </div>
                        <p className={styles.cardTone}>{summarizeRigTone(rig)}</p>
                      </div>
                    </div>

                    <p className={`${styles.cardChain} mono-tabular`} title={chainSummary}>
                      {chainSummary}
                    </p>

                    <div className={styles.cardBottom}>
                      <div className={styles.cardBadges}>
                        <span className={styles.metaPill}>{t(CATEGORY_LABEL_KEYS[category])}</span>
                        {hasT3k && (
                          <span className={styles.metaPill}>
                            <span className="material-symbols-outlined" aria-hidden="true">
                              cloud_done
                            </span>
                            TONE3000
                          </span>
                        )}
                      </div>

                      <div className={styles.cardActions}>
                        <Button
                          variant={isPreviewing ? 'secondary' : 'ghost'}
                          size="sm"
                          icon="hearing"
                          onClick={() => handlePreview(rig)}
                        >
                          {t('ui.tonePreview')}<span className="sr-only"> {rig.name}</span>
                        </Button>
                        <Button
                          variant={isActive ? 'secondary' : 'primary'}
                          size="sm"
                          icon={isActive ? 'check' : 'tune'}
                          className={styles.loadRigBtn}
                          onClick={() => handlePick(rig)}
                        >
                          {t(isActive ? 'rig.catalogLoaded' : 'rig.catalogLoadRig')}<span className="sr-only"> {rig.name}</span>
                        </Button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </ModalDialog>
  );
}
