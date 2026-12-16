import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type DragEvent,
  type MouseEvent,
} from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  createBlankTabDocument,
  createUid,
  deleteFolderCascade,
  getFolderBreadcrumbs,
  isFolderDescendant,
  moveFolderInLibrary,
  moveTabInLibrary,
  SONGS_FOLDER_ID,
  type CustomTabDocument,
  type TabEditorTrack,
  type TabFolder,
} from '../domain/tabBuilder';
import { newStudy, type Study } from '../domain/studies';
import { exerciseFromTab, tabFromDocument, visibleTabLibrary, type TabExcerpt } from '../domain/studyTab';
import { findSongsFolder } from '../domain/tabLibraryMigration';
import { recomputeBarsMidiForTuning } from '../domain/tabModel';
import {
  addTrackToDocument,
  getActiveDocumentTrack,
  getDocumentTracks,
  removeTrackFromDocument,
  resolveTrackInstrument,
  resolveWorkingTabDraft,
  selectActiveTrack,
  updateActiveTrackBars,
  updateActiveTrackTuning,
  updateTrackProps,
  type TabDraftStateSnapshot,
} from '../domain/tabTracks';
import {
  downloadTextFile,
  exportTabDocumentToAscii,
  exportTabDocumentToMusicXml,
} from '../domain/tabExporters';
import { formatTuningShortName, normalizeGuitarTuning, type GuitarTuningConfig } from '../domain/tuning';
import { customTabToPdfDocument } from '../domain/pdf/types';
import { useI18n } from '../i18n/useI18n';
import { hasOpenModalDialog } from '../utils/keyboardShortcuts';
import { usePractice } from '../state/store';
import { useNavigationGuard } from '../state/navigationGuard';
import { useTabLibrary } from '../state/tabLibraryDb';
import { Badge, Button, Card } from '../components/ui/Primitives';
import { MobileDisclosure } from '../components/ui/MobileDisclosure';
import { MobileActionSheet, type MobileSheetAction } from '../components/ui/MobileActionSheet';
import { showAppToast } from '../components/ui/AppToast';
import { useIsPhone } from '../hooks/useIsPhone';
import { TabTuningControl } from '../components/tabs/TabTuningControl';
import { CreateTabExerciseDialog } from '../components/exercises/CreateTabExerciseDialog';
import { FolderTreeSidebar, type DriveViewTarget } from '../components/tabBuilder/FolderTreeSidebar';
import {
  canAcceptDrop,
  DRIVE_DRAG_MIME,
  parseDragPayload,
  serializeDragPayload,
  type DriveDragPayload,
} from '../components/tabBuilder/driveDrag';
import {
  DriveContextMenu,
  type DriveContextMenuState,
  type DriveContextTarget,
} from '../components/tabBuilder/DriveContextMenu';
import { DriveModals, type DriveNameModalState } from '../components/tabBuilder/DriveModals';
import { TabExportMenu } from '../components/tabBuilder/TabExportMenu';
import { TrackStrip } from '../components/tabBuilder/TrackStrip';
import { handleTabContextMenu } from '../components/tabBuilder/tabContextMenu';
import { PageHeader } from '../components/ui/PageHeader';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import styles from './TabBuilderPage.module.css';

const StudyPlayer = lazy(() => import('../components/studies/StudyPlayer').then(m => ({ default: m.StudyPlayer })));
const TabBuilderEditor = lazyWithRetry(
  () => import('../components/tabBuilder/TabBuilderEditor').then((m) => ({ default: m.TabBuilderEditor })),
  'tab-builder-editor',
);
const UploadTabModal = lazyWithRetry(
  () => import('../components/tabs/UploadTabModal').then((m) => ({ default: m.UploadTabModal })),
  'upload-tab-modal',
);

function TabReader({ doc, onEdit, onBack, onCreateExercise }: {
  doc: CustomTabDocument;
  onCreateExercise: (track: TabEditorTrack, range: TabExcerpt) => void;
  onEdit: (trackId: string) => void;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const [trackId, setTrackId] = useState(doc.activeTrackId);
  const tracks = getDocumentTracks(doc);
  const track = tracks.find(item => item.id === trackId) ?? tracks[0]!;
  const study = useMemo<Study | null>(() => {
    const selected = getDocumentTracks(doc).find(item => item.id === trackId) ?? getActiveDocumentTrack(doc);
    if (!selected.bars.length) return null;
    const tab = tabFromDocument(doc, selected);
    return {
      ...newStudy(tab.instrument), tab, views: ['tab'], title: tab.title, bpm: tab.bpm,
      tuning: tab.tuning, strings: tab.tuning.midiNotes.map((_, i) => i + 1),
    };
  }, [doc, trackId]);

  return <div className={styles.page}>
    <PageHeader title={doc.title} subtitle={[doc.artist, track.name].filter(Boolean).join(' · ')}
      leading={<Button size="sm" variant="ghost" icon="arrow_back" aria-label={t('tabs.myTabs')} onClick={onBack} />}
      actions={<>
        {tracks.length > 1 && <select aria-label={t('ui.trackPart')} value={track.id}
          onChange={e => setTrackId(e.target.value)}>
          {tracks.map(part => <option key={part.id} value={part.id}>{part.name}</option>)}
        </select>}
        <Button icon="edit" size="sm" onClick={() => onEdit(track.id)}>{t('ui.editTab')}</Button>
      </>} />
    <Suspense fallback={t('common.loading')}>
      {study ? <StudyPlayer key={track.id} study={study} preview shortcutScope="player"
        onCreateExercise={({ from, to }) => onCreateExercise(track, { startBar: from, endBar: to })} />
        : t('studyTab.noTrack')}
    </Suspense>
  </div>;
}

function formatFolderPath(folders: readonly TabFolder[], folderId: string | null, root: string): string {
  if (!folderId) return root;
  const trail = getFolderBreadcrumbs(folders, folderId);
  return [root, ...trail.map((f) => f.name)].join(' / ');
}

export default function TabBuilderPage() {
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data } = usePractice();
  const { library: allTabs, isLoaded, commit, upsertTab, deleteTab, upsertFolder } = useTabLibrary();
  const profile = data.workspaceMode?.profile ?? 'classic';
  const library = useMemo(() => visibleTabLibrary(allTabs, profile), [allTabs, profile]);
  const { setGuard, guardAction } = useNavigationGuard();

  const editingTabId = searchParams.get('tab');
  const activeTab = editingTabId ? library.tabs.find((t) => t.id === editingTabId) ?? null : null;

  useEffect(() => {
    if (!isLoaded || !editingTabId || activeTab) return;
    const next = new URLSearchParams(searchParams);
    next.delete('tab');
    next.delete('view');
    setSearchParams(next, { replace: true });
  }, [activeTab, editingTabId, isLoaded, searchParams, setSearchParams]);

  // Explicit local draft state so edits show "Unsaved changes" and prompt before leaving or closing
  const [draftState, setDraftState] = useState<TabDraftStateSnapshot | null>(null);
  const [viewedTrack, setViewedTrack] = useState<{ tabId: string; trackId: string } | null>(null);
  const [discardSeq, setDiscardSeq] = useState(0);
  const [excerpt, setExcerpt] = useState<{ tabId: string; study: Study; part: string }>();
  // A saved local snapshot must not shadow a later library edit or let Undo restore its old score.
  if (draftState && !draftState.dirty && draftState.tabId === activeTab?.id && draftState.doc.updatedAt !== activeTab.updatedAt) {
    setDraftState(null);
    setDiscardSeq(seq => seq + 1);
  }
  if (excerpt && excerpt.tabId !== editingTabId) {
    setExcerpt(undefined);
  }

  const { workingTab, isDirty } = useMemo(
    () => resolveWorkingTabDraft(activeTab, draftState, viewedTrack),
    [activeTab, draftState, viewedTrack],
  );

  const selectDraftTrack = useCallback(
    (trackId: string) => {
      if (!activeTab) return;
      setViewedTrack({ tabId: activeTab.id, trackId });
    },
    [activeTab],
  );

  const updateDraftTab = useCallback(
    (updater: (current: CustomTabDocument) => CustomTabDocument) => {
      if (!activeTab) return;
      setDraftState((prev) => {
        const base = prev && prev.tabId === activeTab.id ? prev.doc : activeTab;
        const current =
          viewedTrack?.tabId === activeTab.id
            ? selectActiveTrack(base, viewedTrack.trackId)
            : base;
        return { tabId: activeTab.id, doc: updater(current), dirty: true };
      });
    },
    [activeTab, viewedTrack],
  );

  const handleSaveDraft = useCallback(() => {
    if (!workingTab || !isDirty) return;
    const normalizedTitle = workingTab.title.trim() || t('tabs.newTab');
    const normalizedDoc =
      normalizedTitle === workingTab.title ? workingTab : { ...workingTab, title: normalizedTitle };
    const saved = upsertTab(normalizedDoc);
    setDraftState({ tabId: saved.id, doc: saved, dirty: false });
    showAppToast({ tone: 'info', message: t('tabs.saved', { name: normalizedTitle }) });
  }, [isDirty, t, upsertTab, workingTab]);

  const handleDiscardDraft = useCallback(() => {
    setDraftState(null);
    setViewedTrack(null);
    setDiscardSeq((seq) => seq + 1);
  }, []);

  // Register global navigation & window-close guard whenever unsaved tab edits exist
  useEffect(() => {
    if (!activeTab || !isDirty) {
      setGuard(null);
      return;
    }
    setGuard({
      isDirty: true,
      title: t('tabs.unsavedTitle'),
      message: t('tabs.saveBeforeLeaving', { name: workingTab?.title || activeTab.title }),
      onSave: handleSaveDraft,
      onDiscard: handleDiscardDraft,
    });
    return () => setGuard(null);
  }, [activeTab, handleDiscardDraft, handleSaveDraft, isDirty, setGuard, t, workingTab?.title]);

  // Support Cmd/Ctrl+S keyboard shortcut to save edits immediately
  useEffect(() => {
    if (!activeTab) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        if (hasOpenModalDialog()) return;
        event.preventDefault();
        if (isDirty) handleSaveDraft();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, handleSaveDraft, isDirty]);

  const [activeView, setActiveView] = useState<DriveViewTarget>({ kind: 'folder', folderId: null });
  const [searchQuery, setSearchQuery] = useState('');

  // Drag-and-drop state for nesting folders and moving tabs between directories
  const [draggingItem, setDraggingItem] = useState<DriveDragPayload | null>(null);
  const [dropZoneKey, setDropZoneKey] = useState<string | null>(null);

  // Right-click contextual menu & modal state (rename + delete confirmation + upload)
  const isPhone = useIsPhone();
  const [driveSheetOpen, setDriveSheetOpen] = useState(false);
  const [editorSheetOpen, setEditorSheetOpen] = useState(false);
  const [detailsSheetOpen, setDetailsSheetOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<DriveContextMenuState | null>(null);
  const [nameModal, setNameModal] = useState<DriveNameModalState | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [moveTarget, setMoveTarget] = useState<DriveContextTarget | null>(null);
  const [moveFolderId, setMoveFolderId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DriveContextTarget | null>(null);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);

  const songsFolderId = useMemo(
    () => findSongsFolder(library.folders)?.id ?? null,
    [library.folders],
  );
  const currentFolderId = activeView.kind === 'folder' ? activeView.folderId : null;
  const breadcrumbs = useMemo(
    () => getFolderBreadcrumbs(library.folders, currentFolderId),
    [library.folders, currentFolderId],
  );
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const visibleFolders = useMemo(() => {
    if (activeView.kind === 'starred') return [];
    const list = normalizedQuery
      ? library.folders.filter((f) => f.name.toLowerCase().includes(normalizedQuery))
      : library.folders.filter((f) => f.parentId === currentFolderId);
    return [...list].sort((a, b) => {
      if (currentFolderId === null && !normalizedQuery) {
        const aIsSongs = a.id === SONGS_FOLDER_ID || a.name.trim().toLowerCase() === 'songs';
        const bIsSongs = b.id === SONGS_FOLDER_ID || b.name.trim().toLowerCase() === 'songs';
        if (aIsSongs && !bIsSongs) return -1;
        if (bIsSongs && !aIsSongs) return 1;
      }
      return a.name.localeCompare(b.name);
    });
  }, [activeView.kind, currentFolderId, library.folders, normalizedQuery]);

  const visibleTabs = useMemo(() => {
    if (normalizedQuery) {
      return library.tabs.filter(
        (t) =>
          t.title.toLowerCase().includes(normalizedQuery) ||
          t.artist.toLowerCase().includes(normalizedQuery),
      );
    }
    if (activeView.kind === 'starred') {
      return library.tabs.filter((t) => t.starred);
    }
    return library.tabs.filter((t) => t.folderId === currentFolderId);
  }, [activeView.kind, currentFolderId, library.tabs, normalizedQuery]);

  const openTabInEditor = (
    tabId: string,
    options?: { readonly preserveViewedTrack?: boolean },
  ) => {
    if (!options?.preserveViewedTrack && activeTab?.id !== tabId) {
      setViewedTrack(null);
    }
    setSearchParams({ tab: tabId }, { replace: false });
  };
  const closeEditor = () => {
    setViewedTrack(null);
    setExcerpt(undefined);
    setSearchParams({}, { replace: false });
  };

  const handleCreateTab = () => {
    const fresh = createBlankTabDocument(
      profile === 'advanced' ? t('tabs.newTab') : t('tabs.untitledRiff'),
      currentFolderId,
      120,
      data.guitarTuning,
    );
    if (profile === 'advanced') {
      fresh.artist = '';
      delete fresh.bars[0]!.section;
    }
    upsertTab(fresh);
    openTabInEditor(fresh.id);
  };

  const handleImportedTab = (doc: CustomTabDocument) => {
    upsertTab(doc);
    setActiveView({ kind: 'folder', folderId: doc.folderId });
    openTabInEditor(doc.id);
    showAppToast({ tone: 'info', message: t('tabs.imported', { name: doc.title, bars: doc.bars.length }) });
  };

  const openCreateFolderModal = (parentId: string | null) => {
    setNameDraft('');
    setNameModal({ mode: 'create-folder', parentId });
  };

  const openContextMenuAtCoords = (target: DriveContextTarget, x: number, y: number) => {
    setContextMenu((prev) => ({ target, x, y, seq: (prev?.seq ?? 0) + 1 }));
  };

  const handleItemContextMenu = (target: DriveContextTarget, e: MouseEvent) => {
    handleTabContextMenu(e, (x, y) => openContextMenuAtCoords(target, x, y));
  };

  const handleContextRename = (target: DriveContextTarget) => {
    if (target.kind === 'folder') {
      setNameDraft(target.item.name);
      setNameModal({ mode: 'rename-folder', folderId: target.item.id, currentName: target.item.name });
      return;
    }
    setNameDraft(target.item.title);
    setNameModal({ mode: 'rename-tab', tabId: target.item.id, currentName: target.item.title });
  };

  const handleOpenMoveModal = (target: DriveContextTarget) => {
    setMoveTarget(target);
    setMoveFolderId(target.kind === 'folder' ? target.item.parentId : target.item.folderId);
  };

  const handleConfirmMove = () => {
    if (!moveTarget) return;
    if (moveTarget.kind === 'folder') {
      commit((prev) => moveFolderInLibrary(prev, moveTarget.item.id, moveFolderId));
    } else {
      commit((prev) => moveTabInLibrary(prev, moveTarget.item.id, moveFolderId));
    }
    setMoveTarget(null);
  };

  const handleSaveNameModal = () => {
    const trimmed = nameDraft.trim();
    if (!trimmed || !nameModal) return;
    const now = new Date().toISOString();
    if (nameModal.mode === 'create-folder') {
      upsertFolder({
        id: createUid('folder'),
        name: trimmed,
        parentId: nameModal.parentId,
        createdAt: now,
        updatedAt: now,
      });
    } else if (nameModal.mode === 'rename-folder') {
      const existing = library.folders.find((f) => f.id === nameModal.folderId);
      if (existing) upsertFolder({ ...existing, name: trimmed });
    } else {
      const existing = library.tabs.find((t) => t.id === nameModal.tabId);
      if (existing) upsertTab({ ...existing, title: trimmed });
    }
    setNameModal(null);
  };

  const handleExportPdf = useCallback(async (doc: CustomTabDocument) => {
    const { exportTabDocumentToPdf } = await import('../domain/pdf/exportTabPdf');
    await exportTabDocumentToPdf(customTabToPdfDocument(doc, data.savedTunings));
  }, [data.savedTunings]);

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    if (deleteTarget.kind === 'folder') {
      const folder = deleteTarget.item;
      const shouldStepOut =
        currentFolderId === folder.id ||
        (currentFolderId !== null && isFolderDescendant(library.folders, currentFolderId, folder.id));
      commit((prev) => deleteFolderCascade(prev, folder.id));
      if (shouldStepOut) {
        setActiveView({ kind: 'folder', folderId: folder.parentId });
      }
    } else {
      deleteTab(deleteTarget.item.id);
    }
    setDeleteTarget(null);
  };

  const handleDragStartItem = (item: DriveDragPayload, e: DragEvent) => {
    e.stopPropagation();
    const raw = serializeDragPayload(item);
    e.dataTransfer.setData(DRIVE_DRAG_MIME, raw);
    e.dataTransfer.setData('text/plain', raw);
    e.dataTransfer.effectAllowed = 'move';
    setDraggingItem(item);
  };

  const handleDragEndItem = () => {
    setDraggingItem(null);
    setDropZoneKey(null);
  };

  const handleDropOnFolder = (targetFolderId: string | null, e: DragEvent) => {
    e.preventDefault();
    const payload = draggingItem ?? parseDragPayload(e.dataTransfer);
    setDraggingItem(null);
    setDropZoneKey(null);
    if (!payload) return;

    if (payload.kind === 'folder') {
      commit((prev) => moveFolderInLibrary(prev, payload.id, targetFolderId));
      return;
    }
    commit((prev) => moveTabInLibrary(prev, payload.id, targetFolderId));
  };

  const handleCardDragOver = (key: string, targetFolderId: string | null, e: DragEvent) => {
    if (draggingItem && !canAcceptDrop(draggingItem, targetFolderId, library.folders, library.tabs)) {
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDropZoneKey(key);
  };

  if (!isLoaded && editingTabId && !activeTab) {
    return (
      <div aria-busy="true" style={{ padding: 'var(--space-6)' }}>
        {t('common.loading')}
      </div>
    );
  }

  const openReader = (tab: string) => setSearchParams({ tab, view: 'read' });
  const createExercise = (track: TabEditorTrack, range: TabExcerpt | null) => {
    if (!workingTab || !activeTab || !track.bars.length) return;
    const doc = { ...workingTab, title: workingTab.title.trim() || t('tabs.newTab'), updatedAt: activeTab.updatedAt };
    const selection = range ?? { startBar: 0, endBar: track.bars.length - 1 };
    setExcerpt({ tabId: workingTab.id, study: exerciseFromTab(doc, track, selection, isDirty), part: track.name });
  };
  const exerciseDialog = excerpt && workingTab && excerpt.tabId === workingTab.id && (
    <CreateTabExerciseDialog study={excerpt.study} part={excerpt.part} close={() => setExcerpt(undefined)} />
  );
  if (workingTab && searchParams.get('view') === 'read') {
    return <>
      <TabReader key={workingTab.id} doc={workingTab} onBack={() => guardAction(closeEditor)}
        onCreateExercise={createExercise}
        onEdit={trackId => {
          if (trackId !== getActiveDocumentTrack(workingTab).id) {
            selectDraftTrack(trackId);
          }
          openTabInEditor(workingTab.id, { preserveViewedTrack: true });
        }} />
      {exerciseDialog}
    </>;
  }

  // Full-width Guitar-Pro-style Tab Editor view
  if (workingTab) {
    const docTracks = getDocumentTracks(workingTab);
    const activeTrack = getActiveDocumentTrack(workingTab);
    const activeTabTuning = normalizeGuitarTuning(activeTrack.tuning ?? workingTab.tuning);
    const anySolo = docTracks.some((t) => Boolean(t.solo));
    const isTrackAudible = (t: (typeof docTracks)[number]) =>
      anySolo ? Boolean(t.solo) && !t.muted : !t.muted;

    const backingTracks = docTracks
      .filter((t) => t.id !== activeTrack.id && isTrackAudible(t))
      .map((t) => ({
        bars: t.bars,
        volume: t.volume ?? 0.85,
        capo: t.capo,
        autoLetRing: t.autoLetRing,
        instrument: resolveTrackInstrument(t, workingTab.tuning),
      }));
    const activeTrackInstrument = resolveTrackInstrument(activeTrack, workingTab.tuning);
    const activeTrackMuted = !isTrackAudible(activeTrack);

    const handleChangeActiveTabTuning = (nextTuning: GuitarTuningConfig) => {
      updateDraftTab((cur) => {
        const curActive = getActiveDocumentTrack(cur);
        return updateActiveTrackTuning(
          cur,
          nextTuning,
          recomputeBarsMidiForTuning(curActive.bars, nextTuning),
        );
      });
    };

    const handleExportMusicXml = () => {
      const xml = exportTabDocumentToMusicXml(workingTab);
      const slug = (workingTab.title || 'guitar-tab').replace(/[^a-z0-9_-]+/gi, '-');
      downloadTextFile(`${slug}.musicxml`, xml, 'application/vnd.recordare.musicxml+xml');
      showAppToast({ tone: 'info', message: t('ui.exportedFile', { file: `${slug}.musicxml` }) });
    };

    const handleCopyAscii = async () => {
      const ascii = exportTabDocumentToAscii(workingTab);
      try {
        await navigator.clipboard.writeText(ascii);
        showAppToast({ tone: 'info', message: t('tabs.copied') });
      } catch {
        const slug = (workingTab.title || 'guitar-tab').replace(/[^a-z0-9_-]+/gi, '-');
        downloadTextFile(`${slug}.txt`, ascii, 'text/plain;charset=utf-8');
        showAppToast({ tone: 'info', message: t('ui.exportedFile', { file: `${slug}.txt` }) });
      }
    };

    const handleAddTrack = () => {
      setViewedTrack(null);
      updateDraftTab((cur) =>
        addTrackToDocument(cur, '', activeTrackInstrument === 'bass' ? 'bass' : 'lead', {
          instrument: activeTrackInstrument,
        }),
      );
    };

    const starLabel = workingTab.starred ? t('tabs.unstar') : t('tabs.star');
    const editorSheetActions: MobileSheetAction[] = [
      {
        id: 'details-tuning',
        label: `${t('tabs.details')} · ${formatTuningShortName(activeTabTuning, data.savedTunings)}`,
        icon: 'tune',
        onSelect: () => setDetailsSheetOpen(true),
      },
      {
        id: 'add-track',
        label: t('tabs.addTrack'),
        icon: 'queue_music',
        onSelect: handleAddTrack,
      },
      {
        id: 'star',
        label: starLabel,
        icon: workingTab.starred ? 'star' : 'star_outline',
        onSelect: () => updateDraftTab((cur) => ({ ...cur, starred: !cur.starred })),
      },
      {
        id: 'pdf',
        label: t('ui.exportPdf'),
        icon: 'picture_as_pdf',
        onSelect: () => void handleExportPdf(workingTab),
      },
      {
        id: 'musicxml',
        label: `${t('common.export')} MusicXML`,
        icon: 'music_note',
        onSelect: handleExportMusicXml,
      },
      {
        id: 'ascii',
        label: t('tabs.copyAscii'),
        icon: 'content_copy',
        onSelect: () => void handleCopyAscii(),
      },
      ...(isDirty
        ? [
            {
              id: 'discard',
              label: t('tabs.discard'),
              icon: 'undo',
              tone: 'danger' as const,
              onSelect: handleDiscardDraft,
            },
          ]
        : []),
    ];

    return (
      <div className={styles.page}>
        <header className={styles.editorHeader}>
          <div className={styles.editorHeaderTop}>
            <div className={styles.editorHeaderLeft}>
              <h1 className="sr-only">{workingTab.title.trim() || t('tabs.newTab')} · {t('ui.editTab')}</h1>
              <Button
                variant="secondary"
                size="sm"
                icon="arrow_back"
                aria-label={t('tabs.myTabs')}
                onClick={() => guardAction(closeEditor)}
              >
                {isPhone ? null : t('tabs.myTabs')}
              </Button>
              <input
                type="text"
                className={styles.docTitleInput}
                value={workingTab.title}
                onChange={(e) => updateDraftTab((cur) => ({ ...cur, title: e.target.value }))}
                aria-label={t('tabs.titleInput')}
              />
              {!isPhone && (
                <>
                  <input
                    type="text"
                    className={styles.docArtistInput}
                    value={workingTab.artist}
                    onChange={(e) => updateDraftTab((cur) => ({ ...cur, artist: e.target.value }))}
                    placeholder={t('tabs.artistNotes')}
                    aria-label={t('tabs.artistNotes')}
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={workingTab.starred ? 'star' : 'star_outline'}
                    onClick={() => updateDraftTab((cur) => ({ ...cur, starred: !cur.starred }))}
                    aria-label={starLabel}
                    title={starLabel}
                  />
                </>
              )}
            </div>

            <div className={styles.editorHeaderRight}>
              <Button
                size="sm"
                icon="menu_book"
                aria-label={isPhone ? t('studyTab.read') : undefined}
                title={t('studyTab.read')}
                onClick={() => openReader(workingTab.id)}
              >
                {!isPhone && t('studyTab.read')}
              </Button>
              {isPhone ? (
                <>
                  {isDirty && (
                    <Button
                      variant="primary"
                      size="sm"
                      icon="save"
                      onClick={handleSaveDraft}
                    >
                      {t('common.save')}
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    icon="more_horiz"
                    aria-label={t('tabs.actions')}
                    aria-haspopup="dialog"
                    aria-expanded={editorSheetOpen}
                    onClick={() => setEditorSheetOpen(true)}
                  />
                </>
              ) : (
                <>
                  <TabExportMenu
                    onExportPdf={() => void handleExportPdf(workingTab)}
                    onExportMusicXml={handleExportMusicXml}
                    onCopyAscii={() => void handleCopyAscii()}
                  />

                  {isDirty ? (
                    <>
                      <Badge tone="accent">{t('common.unsaved')}</Badge>
                      <Button variant="ghost" size="sm" onClick={handleDiscardDraft}>
                        {t('tabs.discard')}
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        icon="save"
                        onClick={handleSaveDraft}
                        title={`${t('common.save')} (Cmd/Ctrl+S)`}
                      >
                        {t('common.save')}
                      </Button>
                    </>
                  ) : (
                    <Badge tone="success">{t('common.saved')}</Badge>
                  )}
                </>
              )}
            </div>
          </div>

          {!isPhone && (
            <div className={styles.editorHeaderMeta}>
              <TabTuningControl
                value={activeTabTuning}
                instrument={activeTrackInstrument}
                onChange={handleChangeActiveTabTuning}
              />

              <label className={styles.folderPickerLabel}>
                <span>{t('ui.folderPath')}</span>
                <select
                  value={workingTab.folderId ?? ''}
                  onChange={(e) => updateDraftTab((cur) => ({ ...cur, folderId: e.target.value || null }))}
                  aria-label={t('ui.folderPath')}
                >
                  <option value="">{t('tabs.myTabs')}</option>
                  {library.folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {formatFolderPath(library.folders, f.id, t('tabs.myTabs'))}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </header>

        <MobileActionSheet
          open={editorSheetOpen}
          title={workingTab.title.trim() || t('tabs.actions')}
          actions={editorSheetActions}
          onClose={() => setEditorSheetOpen(false)}
        />

        {isPhone && (
          <MobileActionSheet
            open={detailsSheetOpen}
            title={t('tabs.details')}
            onClose={() => setDetailsSheetOpen(false)}
          >
            <div className={styles.mobileDetailsFields}>
              <label className={styles.mobileDetailsField}>
                <span>{t('tabs.artistNotes')}</span>
                <input
                  type="text"
                  className={styles.docArtistInput}
                  value={workingTab.artist}
                  onChange={(e) => updateDraftTab((cur) => ({ ...cur, artist: e.target.value }))}
                  placeholder={t('tabs.artistNotes')}
                />
              </label>
              <TabTuningControl
                value={activeTabTuning}
                instrument={activeTrackInstrument}
                showLabel
                onChange={handleChangeActiveTabTuning}
              />
              <label className={styles.mobileDetailsField}>
                <span>{t('ui.folderPath')}</span>
                <select
                  value={workingTab.folderId ?? ''}
                  onChange={(e) => updateDraftTab((cur) => ({ ...cur, folderId: e.target.value || null }))}
                  aria-label={t('ui.folderPath')}
                >
                  <option value="">{t('tabs.myTabs')}</option>
                  {library.folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {formatFolderPath(library.folders, f.id, t('tabs.myTabs'))}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </MobileActionSheet>
        )}

        {(!isPhone || docTracks.length > 1) && (
          <TrackStrip
            tracks={docTracks}
            activeTrackId={activeTrack.id}
            onSelectTrack={selectDraftTrack}
            onAddTrack={handleAddTrack}
            onRenameTrack={(trackId, name) =>
              updateDraftTab((cur) => updateTrackProps(cur, trackId, { name }))
            }
            onToggleMute={(trackId) =>
              updateDraftTab((cur) => {
                const t = getDocumentTracks(cur).find((x) => x.id === trackId);
                return updateTrackProps(cur, trackId, { muted: !t?.muted });
              })
            }
            onToggleSolo={(trackId) =>
              updateDraftTab((cur) => {
                const t = getDocumentTracks(cur).find((x) => x.id === trackId);
                return updateTrackProps(cur, trackId, { solo: !t?.solo });
              })
            }
            onDeleteTrack={(trackId) => {
              setViewedTrack(null);
              updateDraftTab((cur) => removeTrackFromDocument(cur, trackId));
            }}
          />
        )}

        <Suspense
          fallback={
            <div role="status" aria-busy="true" style={{ padding: 'var(--space-6)' }}>
              {t('common.loading')}
            </div>
          }
        >
          <TabBuilderEditor
            key={JSON.stringify([workingTab.id, discardSeq, docTracks.map(track => [track.id, track.tuning])])}
            onCreateExercise={selection => createExercise(activeTrack, selection)}
            tabMeta={{
              tabId: workingTab.id,
              title: workingTab.title,
              artist: workingTab.artist,
              trackId: activeTrack.id,
              trackName: activeTrack.name,
            }}
            bars={activeTrack.bars}
            backingTracks={backingTracks}
            allTracks={docTracks}
            activeTrackInstrument={activeTrackInstrument}
            activeTrackMuted={activeTrackMuted}
            capo={activeTrack.capo ?? workingTab.capo ?? 0}
            autoLetRing={Boolean(activeTrack.autoLetRing ?? workingTab.autoLetRing)}
            bpm={workingTab.bpm}
            tuning={activeTabTuning}
            onChangeBars={(bars, score) => updateDraftTab((cur) => updateActiveTrackBars(cur, bars, score))}
            onChangeBpm={(bpm) => updateDraftTab((cur) => ({ ...cur, bpm }))}
            onChangeCapo={(capo) =>
              updateDraftTab((cur) => updateTrackProps(cur, activeTrack.id, { capo }))
            }
            onChangeAutoLetRing={(autoLetRing) =>
              updateDraftTab((cur) => updateTrackProps(cur, activeTrack.id, { autoLetRing }))
            }
          />
        </Suspense>
        {exerciseDialog}
      </div>
    );
  }

  const activeFolderLabel =
    activeView.kind === 'starred'
      ? t('tabs.starred')
      : breadcrumbs.length > 0
        ? breadcrumbs[breadcrumbs.length - 1]!.name
        : t('tabs.myTabs');

  const driveSheetActions: MobileSheetAction[] = [
    {
      id: 'upload-tab',
      label: t('tabs.uploadTab'),
      icon: 'upload_file',
      onSelect: () => setUploadModalOpen(true),
    },
    {
      id: 'new-folder',
      label: t('tabs.newFolder'),
      icon: 'create_new_folder',
      onSelect: () => openCreateFolderModal(currentFolderId),
    },
    {
      id: 'starred-toggle',
      label: activeView.kind === 'starred' ? t('tabs.myTabs') : t('tabs.starred'),
      icon: activeView.kind === 'starred' ? 'folder' : 'star',
      onSelect: () => {
        setActiveView(
          activeView.kind === 'starred'
            ? { kind: 'folder', folderId: null }
            : { kind: 'starred' },
        );
        setSearchQuery('');
      },
    },
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title={t('tabs.title')}
        subtitle={t('tabs.subtitle')}
        actions={
          isPhone ? (
            <>
              <Button variant="primary" size="sm" icon="add" onClick={handleCreateTab}>
                {t('tabs.newTab')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon="more_horiz"
                aria-label={t('tabs.libraryActions')}
                onClick={() => setDriveSheetOpen(true)}
              />
            </>
          ) : (
            <>
              <Button variant="secondary" size="sm" icon="upload_file" onClick={() => setUploadModalOpen(true)}>
                {t('tabs.uploadTab')}
              </Button>
              <Button variant="secondary" size="sm" icon="create_new_folder" onClick={() => openCreateFolderModal(currentFolderId)}>
                {t('tabs.newFolder')}
              </Button>
              <Button variant="primary" size="sm" icon="add" onClick={handleCreateTab}>
                {t('tabs.newTab')}
              </Button>
            </>
          )
        }
      />

      <div className={styles.driveLayout}>
        <MobileDisclosure
          label={t('tabs.folders')}
          summaryHint={activeFolderLabel}
          icon="folder_open"
        >
          <FolderTreeSidebar
            folders={library.folders}
            tabs={library.tabs}
            activeView={activeView}
            draggingItem={draggingItem}
            onSelectView={(v) => {
              setActiveView(v);
              setSearchQuery('');
            }}
            onCreateFolder={openCreateFolderModal}
            onDragStartItem={handleDragStartItem}
            onDragEndItem={handleDragEndItem}
            onDropOnFolder={handleDropOnFolder}
            onOpenContextMenuFolder={(folder, x, y) =>
              openContextMenuAtCoords({ kind: 'folder', item: folder }, x, y)
            }
          />
        </MobileDisclosure>

        <div className={styles.driveMain}>
          <div className={styles.driveTopBar}>
            <nav className={styles.breadcrumbs} aria-label={t('ui.folderPath')}>
              <button
                type="button"
                aria-current={activeView.kind === 'folder' && currentFolderId === null ? 'location' : undefined}
                className={[
                  styles.crumbBtn,
                  activeView.kind === 'folder' && currentFolderId === null ? styles.crumbCurrent : '',
                  dropZoneKey === 'crumb-root' ? styles.dropTargetActive : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => setActiveView({ kind: 'folder', folderId: null })}
                onDragOver={(e) => handleCardDragOver('crumb-root', null, e)}
                onDragLeave={() => setDropZoneKey((prev) => (prev === 'crumb-root' ? null : prev))}
                onDrop={(e) => handleDropOnFolder(null, e)}
              >
                {t('tabs.myTabs')}
              </button>
              {activeView.kind === 'starred' ? (
                <>
                  <span className={styles.crumbSep} aria-hidden="true">/</span>
                  <span className={`${styles.crumbBtn} ${styles.crumbCurrent}`} aria-current="location">
                    {t('tabs.starred')}
                  </span>
                </>
              ) : (
                breadcrumbs.map((crumb, idx) => {
                  const key = `crumb-${crumb.id}`;
                  const isCurrentCrumb = idx === breadcrumbs.length - 1;
                  return (
                    <span key={crumb.id} className={styles.crumbPair}>
                      <span className={styles.crumbSep} aria-hidden="true">/</span>
                      <button
                        type="button"
                        aria-current={isCurrentCrumb ? 'location' : undefined}
                        className={[
                          styles.crumbBtn,
                          isCurrentCrumb ? styles.crumbCurrent : '',
                          dropZoneKey === key ? styles.dropTargetActive : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        onClick={() => setActiveView({ kind: 'folder', folderId: crumb.id })}
                        onDragOver={(e) => handleCardDragOver(key, crumb.id, e)}
                        onDragLeave={() => setDropZoneKey((prev) => (prev === key ? null : prev))}
                        onDrop={(e) => handleDropOnFolder(crumb.id, e)}
                      >
                        {crumb.name}
                      </button>
                    </span>
                  );
                })
              )}
            </nav>

            <div className={styles.searchWrap}>
              <span className="material-symbols-outlined" aria-hidden="true">
                search
              </span>
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('tabs.searchPlaceholder')}
                aria-label={t('tabs.searchPlaceholder')}
              />
            </div>
          </div>

          {visibleFolders.length > 0 && (
            <section className={styles.sectionBlock} aria-label={t('tabs.folders')}>
              <h2 className={styles.blockLabel}>{t('tabs.folders')}</h2>
              <div className={styles.folderGrid}>
                {visibleFolders.map((folder) => {
                  const nestedTabCount = library.tabs.filter((t) => t.folderId === folder.id).length;
                  const nestedSubCount = library.folders.filter((f) => f.parentId === folder.id).length;
                  const cardKey = `folder-${folder.id}`;
                  const isDraggingSelf = draggingItem?.kind === 'folder' && draggingItem.id === folder.id;

                  return (
                    <div
                      key={folder.id}
                      draggable
                      className={[
                        styles.folderCard,
                        isDraggingSelf ? styles.draggingItem : '',
                        dropZoneKey === cardKey ? styles.dropTargetActive : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      onDragStart={(e) => handleDragStartItem({ kind: 'folder', id: folder.id }, e)}
                      onDragEnd={handleDragEndItem}
                      onDragOver={(e) => handleCardDragOver(cardKey, folder.id, e)}
                      onDragLeave={() => setDropZoneKey((prev) => (prev === cardKey ? null : prev))}
                      onDrop={(e) => handleDropOnFolder(folder.id, e)}
                      onContextMenu={(e) => handleItemContextMenu({ kind: 'folder', item: folder }, e)}
                      onPointerUp={(e) => handleItemContextMenu({ kind: 'folder', item: folder }, e)}
                    >
                      <button
                        type="button"
                        className={styles.folderOpenBtn}
                        onClick={() => setActiveView({ kind: 'folder', folderId: folder.id })}
                      >
                        <span className={`material-symbols-outlined ${styles.folderIcon}`} aria-hidden="true">
                          {folder.id === SONGS_FOLDER_ID || (folder.parentId === null && folder.name.trim().toLowerCase() === 'songs')
                            ? 'library_music'
                            : 'folder'}
                        </span>
                        <div className={styles.folderMeta}>
                          <span className={styles.folderName}>{folder.name}</span>
                          <span className={`${styles.folderSub} mono-tabular`}>
                            {nestedSubCount > 0
                              ? `${nestedSubCount} ${nestedSubCount === 1 ? t('tabs.folderSingular') : t('tabs.folderPlural')} · `
                              : ''}
                            {nestedTabCount}{' '}
                            {nestedTabCount === 1 ? t('tabs.tabSingular') : t('tabs.tabPlural')}
                          </span>
                        </div>
                      </button>
                      <button
                        type="button"
                        className={styles.iconBtn}
                        aria-label={`${t('tabs.folderActions')} · ${folder.name}`}
                        aria-haspopup="menu"
                        aria-expanded={
                          contextMenu?.target.kind === 'folder' &&
                          contextMenu.target.item.id === folder.id
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          openContextMenuAtCoords({ kind: 'folder', item: folder }, rect.left, rect.bottom + 4);
                        }}
                      >
                        <span className="material-symbols-outlined" aria-hidden="true">
                          more_vert
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          <section className={styles.sectionBlock} aria-label={t('tabs.title')}>
            <h2 className={styles.blockLabel}>
              {activeView.kind === 'starred' ? t('tabs.starred') : t('tabs.title')}
            </h2>
            {visibleTabs.length === 0 ? (
              <Card className={styles.emptyFolderCard}>
                <span className="material-symbols-outlined" aria-hidden="true">
                  queue_music
                </span>
                <p>
                  {normalizedQuery
                    ? t('tabs.noSearchMatch')
                    : t(activeView.kind === 'starred' ? 'tabs.emptyStarred' : 'tabs.emptyFolder')}
                </p>
                {!normalizedQuery && (
                  <div className={styles.emptyActions}>
                    <Button variant="primary" size="sm" icon="add" onClick={handleCreateTab}>
                      {t('tabs.newTabHere')}
                    </Button>
                    <Button variant="secondary" size="sm" icon="upload_file" onClick={() => setUploadModalOpen(true)}>
                      {t('tabs.uploadTab')}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      icon="create_new_folder"
                      onClick={() => openCreateFolderModal(currentFolderId)}
                    >
                      {t('tabs.newSubfolder')}
                    </Button>
                  </div>
                )}
              </Card>
            ) : (
              <div className={styles.tabGrid}>
                {visibleTabs.map((doc) => {
                  const isDraggingSelf = draggingItem?.kind === 'tab' && draggingItem.id === doc.id;
                  return (
                    <div
                      key={doc.id}
                      draggable
                      className={isDraggingSelf ? styles.draggingItem : undefined}
                      onDragStart={(e) => handleDragStartItem({ kind: 'tab', id: doc.id }, e)}
                      onDragEnd={handleDragEndItem}
                      onContextMenu={(e) => handleItemContextMenu({ kind: 'tab', item: doc }, e)}
                      onPointerUp={(e) => handleItemContextMenu({ kind: 'tab', item: doc }, e)}
                    >
                      <Card className={styles.tabCard}>
                        <div className={styles.tabCardTop}>
                          <div className={styles.tabCardBadges}>
                            <Badge tone="neutral">
                              {doc.bars.length} {t(doc.bars.length === 1 ? 'ramp.bar' : 'ramp.bars')}
                            </Badge>
                            <Badge tone="neutral">{doc.bpm} BPM</Badge>
                            {doc.role && doc.role !== 'custom' && (
                              <Badge tone="accent">{t(`tabs.role.${doc.role}`)}</Badge>
                            )}
                            {doc.tuning && (doc.tuning.stringCount !== 6 || doc.tuning.presetId !== '6-standard') && (
                              <Badge tone="accent">{formatTuningShortName(normalizeGuitarTuning(doc.tuning), data.savedTunings)}</Badge>
                            )}
                          </div>
                          <div className={styles.itemIconActions}>
                            <button
                              type="button"
                              className={`${styles.iconBtn} ${doc.starred ? styles.starredIcon : ''}`}
                              aria-label={`${t(doc.starred ? 'tabs.unstar' : 'tabs.star')} · ${doc.title}`}
                              onClick={() => upsertTab({ ...doc, starred: !doc.starred })}
                            >
                              <span className="material-symbols-outlined" aria-hidden="true">
                                {doc.starred ? 'star' : 'star_outline'}
                              </span>
                            </button>
                            <button
                              type="button"
                              className={styles.iconBtn}
                              aria-label={`${t('tabs.actions')} · ${doc.title}`}
                              aria-haspopup="menu"
                              aria-expanded={
                                contextMenu?.target.kind === 'tab' &&
                                contextMenu.target.item.id === doc.id
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                const rect = e.currentTarget.getBoundingClientRect();
                                openContextMenuAtCoords({ kind: 'tab', item: doc }, rect.left, rect.bottom + 4);
                              }}
                            >
                              <span className="material-symbols-outlined" aria-hidden="true">
                                more_vert
                              </span>
                            </button>
                          </div>
                        </div>

                        <div>
                          <h3 className={styles.tabCardTitle}>{doc.title}</h3>
                          <p className={styles.tabCardSub}>
                            {doc.artist || t('tabs.original')}
                            {normalizedQuery || activeView.kind === 'starred'
                              ? ` · ${formatFolderPath(library.folders, doc.folderId, t('tabs.myTabs'))}`
                              : ''}
                          </p>
                        </div>

                        <div className={styles.tabCardFooter}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--space-2)' }}>
                            <Button size="sm" icon="menu_book" aria-label={t('studyTab.read') + ' · ' + doc.title}
                              title={t('studyTab.read')} onClick={() => openReader(doc.id)} />
                            <Button variant="primary" size="sm" icon="edit_note" onClick={() => openTabInEditor(doc.id)}>
                              {t('tabs.openAndEdit')}
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              icon="picture_as_pdf"
                              onClick={() => void handleExportPdf(doc)}
                            >
                              PDF
                              <span className="sr-only">
                                {' '}
                                ({t('ui.exportPdf')} · {doc.title})
                              </span>
                            </Button>
                          </div>
                          <span className={styles.dragHintTag}>{t('tabs.dragToMove')}</span>
                        </div>
                      </Card>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      <DriveContextMenu
        menuState={contextMenu}
        onClose={() => setContextMenu(null)}
        onExportPdf={(doc) => void handleExportPdf(doc)}
        onRename={handleContextRename}
        onMove={handleOpenMoveModal}
        onDelete={(target) => setDeleteTarget(target)}
      />

      <DriveModals
        library={library}
        nameModal={nameModal}
        nameDraft={nameDraft}
        onChangeNameDraft={setNameDraft}
        onCloseNameModal={() => setNameModal(null)}
        onSaveNameModal={handleSaveNameModal}
        moveTarget={moveTarget}
        moveFolderId={moveFolderId}
        onChangeMoveFolderId={setMoveFolderId}
        onCancelMove={() => setMoveTarget(null)}
        onConfirmMove={handleConfirmMove}
        deleteTarget={deleteTarget}
        onCancelDelete={() => setDeleteTarget(null)}
        onConfirmDelete={handleConfirmDelete}
      />

      {uploadModalOpen && (
        <Suspense fallback={null}>
          <UploadTabModal
            key={`${uploadModalOpen}-${currentFolderId ?? songsFolderId ?? 'root'}`}
            open={uploadModalOpen}
            defaultFolderId={currentFolderId ?? songsFolderId}
            folders={library.folders}
            onClose={() => setUploadModalOpen(false)}
            onImported={handleImportedTab}
          />
        </Suspense>
      )}

      <MobileActionSheet
        open={driveSheetOpen}
        title={t('tabs.title')}
        actions={driveSheetActions}
        onClose={() => setDriveSheetOpen(false)}
      />
    </div>
  );
}
