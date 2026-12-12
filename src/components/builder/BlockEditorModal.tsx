import { useMemo, useState } from 'react';
import type { Subdivision, WorkoutBlock } from '../../domain/types';
import {
  createDefaultWidgetConfig,
  resolveBlockWidget,
  WIDGET_META_MAP,
  WIDGET_TYPE_LIST,
  widgetToCagedConfig,
  type ExerciseWidgetConfig,
  type ExerciseWidgetType,
} from '../../domain/routineWidgets';
import { parseAsciiTabToBars, recomputeBarsMidiForTuning, type TabBar } from '../../domain/tabModel';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  formatTuningSummary,
  normalizeGuitarTuning,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import { exportTabDocumentToPdf } from '../../domain/pdf/exportTabPdf';
import {
  createEmptyBar,
  createUid,
  getFolderBreadcrumbs,
  tabBarsToAsciiSnippet,
} from '../../domain/tabBuilder';
import { usePractice } from '../../state/store';
import { useTabLibrary } from '../../state/tabLibraryDb';
import { useAvailableSongs } from '../../tracks/useAvailableSongs';
import { collectAvailableTabCandidates } from '../../tracks/tabSyncMath';
import { Button, ModalDialog } from '../ui/Primitives';
import { showAppToast } from '../ui/AppToast';
import { TabTuningControl } from '../tabs/TabTuningControl';
import { TabBuilderEditor } from '../tabBuilder/TabBuilderEditor';
import { WidgetConfigFields } from './WidgetConfigFields';
import { useI18n } from '../../i18n/useI18n';
import styles from './BlockEditorModal.module.css';

export interface BlockEditorModalProps {
  block: WorkoutBlock | null;
  onClose: () => void;
  onSave: (updated: WorkoutBlock) => void;
}

function initializeBlockBars(block: WorkoutBlock | null, tuning: GuitarTuningConfig): TabBar[] {
  if (block?.tabBars && block.tabBars.length > 0) return block.tabBars;
  if (block?.tab && block.tab.trim().length > 0) {
    const parsed = parseAsciiTabToBars(block.tab, tuning);
    if (parsed.length > 0) return parsed;
  }
  return [createEmptyBar(0, 4, 16), createEmptyBar(1, 4, 16)];
}

function resolveInitialBlockTuning(
  block: WorkoutBlock | null,
  globalTuning: GuitarTuningConfig,
): GuitarTuningConfig {
  if (block?.tabTuning) return normalizeGuitarTuning(block.tabTuning);
  if ((block?.tabBars && block.tabBars.length > 0) || (block?.tab && block.tab.trim().length > 0)) {
    return DEFAULT_GUITAR_TUNING_CONFIG;
  }
  return normalizeGuitarTuning(globalTuning);
}

function hasAnyNotes(bars: readonly TabBar[]): boolean {
  return bars.some((b) => b.columns.some((c) => c.notes.length > 0));
}

/**
 * Full configuration modal for an individual workout block — widget type & options,
 * duration, BPM, coaching cues, and optional Tab Builder tablature.
 */
export function BlockEditorModal({ block, onClose, onSave }: BlockEditorModalProps) {
  const { t } = useI18n();
  const { data } = usePractice();
  const { library, upsertTab } = useTabLibrary();
  const { extractedJobs } = useAvailableSongs(Boolean(block));
  const tabCandidates = useMemo(
    () => collectAvailableTabCandidates(data.tabSongs, library.tabs),
    [data.tabSongs, library.tabs],
  );

  const [title, setTitle] = useState(block?.title ?? '');
  const [durationMin, setDurationMin] = useState(block?.durationMin ?? 10);
  const [defaultBpm, setDefaultBpm] = useState(block?.defaultBpm ?? 120);
  const [subdivision, setSubdivision] = useState<Subdivision>(block?.subdivision ?? 2);
  const [widget, setWidget] = useState<ExerciseWidgetConfig>(() =>
    block ? resolveBlockWidget(block) : { type: 'timer' },
  );
  const [cuesText, setCuesText] = useState((block?.cues ?? []).join('\n'));

  const [tabTuning, setTabTuning] = useState<GuitarTuningConfig>(() =>
    resolveInitialBlockTuning(block, data.guitarTuning),
  );
  const [tabBars, setTabBars] = useState<TabBar[]>(() =>
    initializeBlockBars(block, resolveInitialBlockTuning(block, data.guitarTuning)),
  );
  const [linkedTabId, setLinkedTabId] = useState<string>(block?.tabId ?? '');
  const [tabSourceBpm, setTabSourceBpm] = useState(block?.tabSourceBpm);
  const [tabCapo, setTabCapo] = useState(block?.tabCapo);

  if (!block) return null;

  const handleWidgetTypeChange = (nextType: ExerciseWidgetType) => {
    const nextConfig = createDefaultWidgetConfig(nextType);
    setWidget(nextConfig);
    if (nextType === 'gallop' && nextConfig.type === 'gallop' && nextConfig.bpm) {
      setDefaultBpm(nextConfig.bpm);
    }
  };

  const handleChangeTabTuning = (nextTuning: GuitarTuningConfig) => {
    setTabTuning(nextTuning);
    setTabBars((prev) => recomputeBarsMidiForTuning(prev, nextTuning));
  };

  const handleLoadFromLibrary = (tabId: string) => {
    setLinkedTabId(tabId);
    if (!tabId) return;
    const found = library.tabs.find((t) => t.id === tabId);
    if (!found) return;
    setTabTuning(normalizeGuitarTuning(found.tuning));
    setTabBars(found.bars);
    setTabCapo(found.capo);
    setDefaultBpm(found.bpm);
    setTabSourceBpm(undefined);
    if (!title.trim() || title === 'Custom Technique Drill') {
      setTitle(found.title);
    }
  };

  const handleSaveToLibrary = () => {
    const now = new Date().toISOString();
    const docId = linkedTabId || createUid('tabdoc');
    const existing = library.tabs.find((t) => t.id === docId);
    upsertTab({
      id: docId,
      title: title.trim() || block.title || 'Routine Exercise Tab',
      artist: existing?.artist ?? 'Routine Builder',
      folderId: existing?.folderId ?? null,
      bpm: tabSourceBpm ?? defaultBpm,
      tuning: tabTuning,
      capo: tabCapo,
      bars: tabBars,
      starred: existing?.starred,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
    setLinkedTabId(docId);
    showAppToast({ tone: 'success', message: t('common.saved') });
  };

  const handleSubmit = () => {
    const cues = cuesText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const hasTab = hasAnyNotes(tabBars) || (tabSourceBpm !== undefined && tabBars.length > 0);
    const minBpm = tabSourceBpm ? Math.max(30, tabSourceBpm * 0.25) : 30;
    const maxBpm = tabSourceBpm ? Math.min(300, tabSourceBpm * 1.5) : 300;
    const clampedBpm = Math.max(minBpm, Math.min(maxBpm, defaultBpm));
    const normalizedWidget: ExerciseWidgetConfig =
      widget.type === 'gallop' ? { ...widget, bpm: clampedBpm } : widget;

    onSave({
      ...block,
      title: title.trim() || block.title,
      category: WIDGET_META_MAP[normalizedWidget.type].defaultCategory,
      durationMin: Math.max(1, Math.min(90, durationMin)),
      defaultBpm: clampedBpm,
      subdivision,
      mode: normalizedWidget.type === 'caged' ? 'caged-stepper' : 'timer',
      widget: normalizedWidget,
      caged:
        normalizedWidget.type === 'caged'
          ? widgetToCagedConfig(normalizedWidget, block.caged)
          : undefined,
      cues: cues.length > 0 ? cues : ['Focus on relaxed hands and clean timing.'],
      tabBars: hasTab ? tabBars : undefined,
      tabTuning: hasTab ? tabTuning : undefined,
      tabSourceBpm: hasTab ? tabSourceBpm : undefined,
      tabCapo: hasTab ? tabCapo : undefined,
      tab: hasTab ? tabBarsToAsciiSnippet(tabBars, tabTuning) : undefined,
      tabId: linkedTabId || undefined,
    });
  };

  const widgetLabels: Record<ExerciseWidgetType, string> = {
    caged: `CAGED · ${t('exercises.tab.scaleHeatmap')}`,
    'scale-heatmap': t('exercises.tab.scaleHeatmap'),
    gallop: t('exercises.tab.gallopSync'),
    bending: t('exercises.tab.bending'),
    legato: t('exercises.tab.legato'),
    song: t('builder.songPlayer'),
    timer: t('builder.timer'),
  };

  const formatTabOptionLabel = (tab: (typeof library.tabs)[number]) => {
    const crumbs = getFolderBreadcrumbs(library.folders, tab.folderId);
    const prefix = crumbs.length > 0 ? `${crumbs.map((f) => f.name).join(' / ')} / ` : '';
    const barLabel = t(tab.bars.length === 1 ? 'ramp.bar' : 'ramp.bars');
    return `${prefix}${tab.title} (${tab.bars.length} ${barLabel} · ${tab.bpm} BPM)`;
  };

  return (
    <ModalDialog
      open={Boolean(block)}
      size="xl"
      title={`${t('builder.configure')} · ${block.title}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="save" onClick={handleSubmit}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className={styles.gridTwo}>
        <label className={styles.field}>
          <span>{t('builder.exerciseTitle')}</span>
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>

        <label className={styles.field}>
          <span>{t('builder.exerciseType')}</span>
          <select
            value={widget.type}
            onChange={(e) => handleWidgetTypeChange(e.target.value as ExerciseWidgetType)}
          >
            {WIDGET_TYPE_LIST.map((item) => (
              <option key={item.type} value={item.type}>
                {widgetLabels[item.type]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className={styles.gridThree}>
        <label className={styles.field}>
          <span>{t('builder.duration')}</span>
          <input
            type="number"
            min={1}
            max={90}
            step="any"
            value={durationMin}
            onChange={(e) => setDurationMin(Number(e.target.value) || 10)}
          />
        </label>

        <label className={styles.field}>
          <span>{t('builder.tempo')}</span>
          <input
            type="number"
            min={block.tabSourceBpm ? Math.max(30, block.tabSourceBpm * 0.25) : 30}
            max={block.tabSourceBpm ? Math.min(300, block.tabSourceBpm * 1.5) : 300}
            step="any"
            value={defaultBpm}
            onChange={(e) => setDefaultBpm(Number(e.target.value) || 120)}
          />
        </label>

        <label className={styles.field}>
          <span>{t('builder.subdivision')}</span>
          <select value={subdivision} onChange={(e) => setSubdivision(Number(e.target.value) as Subdivision)}>
            <option value={1}>{t('metronome.quarter')}</option>
            <option value={2}>{t('metronome.eighth')}</option>
            <option value={3}>{t('metronome.triplet')}</option>
            <option value={4}>{t('metronome.sixteenth')}</option>
          </select>
        </label>
      </div>

      <WidgetConfigFields
        legend={widgetLabels[widget.type]}
        widget={widget}
        extractedSongs={extractedJobs}
        tabCandidates={tabCandidates}
        onChange={setWidget}
      />

      <label className={styles.field}>
        <span>{t('builder.cues')}</span>
        <textarea
          className={styles.cuesTextarea}
          rows={Math.max(3, Math.min(6, cuesText.split('\n').length))}
          value={cuesText}
          onChange={(e) => setCuesText(e.target.value)}
        />
      </label>

      {widget.type === 'timer' && (
        <section className={styles.tabBuilderSection} aria-label={t('nav.tabs')}>
          <div className={styles.tabBuilderHeader}>
            <div>
              <span className={styles.sectionHeading}>{t('nav.tabs')}</span>
              <p className={styles.sectionSub}>
                {t('ui.tabEntry')}
              </p>
            </div>

            <div className={styles.tabLibraryControls}>
              <TabTuningControl value={tabTuning} onChange={handleChangeTabTuning} />

              <select
                className={styles.librarySelect}
                value={linkedTabId}
                onChange={(e) => handleLoadFromLibrary(e.target.value)}
                aria-label={t('ui.loadTab')}
              >
                <option value="">{t('ui.loadTab')}…</option>
                {library.tabs.map((tab) => (
                  <option key={tab.id} value={tab.id}>
                    {formatTabOptionLabel(tab)}
                  </option>
                ))}
              </select>

              <Button
                variant="secondary"
                size="sm"
                icon="bookmark_add"
                disabled={!hasAnyNotes(tabBars)}
                onClick={handleSaveToLibrary}
              >
                {t('ui.saveLibrary')}
              </Button>

              <Button
                variant="secondary"
                size="sm"
                icon="picture_as_pdf"
                disabled={!hasAnyNotes(tabBars)}
                onClick={() => {
                  const cues = cuesText
                    .split('\n')
                    .map((line) => line.trim())
                    .filter(Boolean);
                  void exportTabDocumentToPdf({
                    title: title.trim() || block.title || 'Exercise Tab',
                    subtitle: block.subtitle,
                    tuning: formatTuningSummary(tabTuning),
                    guitarTuning: tabTuning,
                    bpm: defaultBpm,
                    notes: cues,
                    tracks: [
                      {
                        name: title.trim() || block.title || 'Exercise Tab',
                        bpm: defaultBpm,
                        guitarTuning: tabTuning,
                        bars: tabBars,
                      },
                    ],
                  });
                }}
              >
                {t('ui.exportPdf')}
              </Button>

              {(tabSourceBpm !== undefined || hasAnyNotes(tabBars)) && (
                <Button
                  variant="ghost"
                  size="sm"
                  icon="delete_sweep"
                  onClick={() => {
                    setTabBars([createEmptyBar(0, 4, 16), createEmptyBar(1, 4, 16)]);
                    setLinkedTabId('');
                    setTabSourceBpm(undefined);
                    setTabCapo(undefined);
                  }}
                >
                  {t('common.clear')}
                </Button>
              )}
            </div>
          </div>

          <TabBuilderEditor
            bars={tabBars}
            bpm={defaultBpm}
            tuning={tabTuning}
            capo={tabCapo ?? 0}
            compact
            onChangeBars={setTabBars}
            onChangeBpm={setDefaultBpm}
            onChangeCapo={setTabCapo}
          />
        </section>
      )}
    </ModalDialog>
  );
}
