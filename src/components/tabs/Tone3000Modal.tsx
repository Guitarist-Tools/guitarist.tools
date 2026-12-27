import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createPedalInstance,
  getRigVoicing,
  type PedalboardConfig,
} from '../../domain/pedalboard';
import type { RigAuditionControls } from '../../audio/guitarSynth';
import {
  clearAuditionCaches,
  listCabinetIrs,
  listNamProfiles,
  registerAuditionCabinetIr,
  registerAuditionNamJson,
  saveCabinetIrBytes,
  saveNamJson,
} from '../../audio/namLibraryDb';
import { broadcastRigAssetsUpdated } from '../../sync/rigAssetSync';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import {
  cancelT3kSignIn,
  downloadT3kModelBytes,
  fetchT3kFeed,
  fetchT3kModels,
  formatCompactCount,
  formatGearBadge,
  getT3kStatus,
  getTone3000DefaultPlacement,
  isToneFullRig,
  isToneIr,
  pickTone3000AuditionSample,
  selectToneInBrowserT3k,
  signInT3k,
  signOutT3k,
  toggleT3kFavorite,
  tone3000SavedIrId,
  tone3000SavedNamId,
  updateT3kConfig,
  type T3kConfig,
  type T3kFormatFilter,
  type T3kGearFilter,
  type T3kModel,
  type T3kSortOption,
  type T3kTabId,
  type T3kTone,
  type T3kUser,
} from '../../audio/tone3000Client';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/locales/en';
import { showAppToast } from '../ui/AppToast';
import { Badge, Button, ModalDialog, SegmentedControl } from '../ui/Primitives';
import {
  Tone3000ApiSettingsPanel,
  Tone3000CompactAccountMenu,
  Tone3000FeedSkeleton,
  Tone3000SignInView,
  Tone3000ToneDetail,
  Tone3000WebGateView,
} from './Tone3000Subviews';
import styles from './Tone3000Modal.module.css';

interface Tone3000ModalProps {
  open: boolean;
  initialFormat?: T3kFormatFilter;
  board: PedalboardConfig;
  engineStatus?: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string };
  savedNamIds?: Set<string>;
  savedIrIds?: Set<string>;
  auditionControls?: RigAuditionControls;
  onChangeBoard: (next: PedalboardConfig) => void;
  onLibraryChanged?: () => Promise<void>;
  onClose: () => void;
}

const TABS: ReadonlyArray<{ id: T3kTabId; labelKey: TranslationKey; icon: string }> = [
  { id: 'search', labelKey: 'tone3k.tabSearch', icon: 'search' },
  { id: 'trending', labelKey: 'tone3k.tabTrending', icon: 'trending_up' },
  { id: 'latest', labelKey: 'tone3k.tabLatest', icon: 'schedule' },
  { id: 'favorites', labelKey: 'tone3k.tabFavorites', icon: 'star' },
  { id: 'downloaded', labelKey: 'tone3k.tabHistory', icon: 'history' },
];

const GEARS: ReadonlyArray<{ id: T3kGearFilter; labelKey: TranslationKey }> = [
  { id: 'all', labelKey: 'tone3k.gearAll' },
  { id: 'amp', labelKey: 'tone3k.gearAmp' },
  { id: 'amp-cab', labelKey: 'tone3k.gearAmpCab' },
  { id: 'pedal', labelKey: 'tone3k.gearPedal' },
  { id: 'outboard', labelKey: 'tone3k.gearOutboard' },
];

const SORTS: ReadonlyArray<{ id: T3kSortOption; labelKey: TranslationKey }> = [
  { id: 'trending', labelKey: 'tone3k.sortTrending' },
  { id: 'best-match', labelKey: 'tone3k.sortBestMatch' },
  { id: 'downloads-all-time', labelKey: 'tone3k.sortDownloads' },
  { id: 'newest', labelKey: 'tone3k.sortNewest' },
];

const FORMAT_OPTIONS: ReadonlyArray<{ value: T3kFormatFilter; labelKey?: TranslationKey; label?: string }> = [
  { value: 'nam', label: 'NAM' },
  { value: 'ir', labelKey: 'tone3k.formatIr' },
];

interface AuditionNamSlot {
  tone: T3kTone;
  model: T3kModel;
  modelId: number;
  label: string;
  target: 'amp' | 'pre-pedal' | 'post-pedal';
  addedPedalId?: string;
  prevEnabled: boolean;
  prevProfileId: string | null;
  prevProfileName: string | null;
  prevModelTone3000: PedalboardConfig['nam']['modelTone3000'];
}

interface AuditionIrSlot {
  tone: T3kTone;
  model: T3kModel;
  modelId: number;
  label: string;
  prevIrId: string | null;
  prevIrName: string | null;
  prevIrTone3000: PedalboardConfig['nam']['irTone3000'];
}

interface AuditionState {
  nam?: AuditionNamSlot;
  ir?: AuditionIrSlot;
  /** Baseline cabEnabled captured once before any audition slot mutates it. */
  prevCabEnabled?: boolean;
}

function applyAuditionRevert(board: PedalboardConfig, audition: AuditionState): PedalboardConfig {
  let nextNam = { ...board.nam };
  let nextPedals = board.pedals;
  if (audition.nam) {
    if (audition.nam.addedPedalId) {
      nextPedals = board.pedals.filter((p) => p.id !== audition.nam!.addedPedalId);
    } else {
      nextNam = {
        ...nextNam,
        enabled: audition.nam.prevEnabled,
        activeProfileId: audition.nam.prevProfileId,
        activeProfileName: audition.nam.prevProfileName,
        modelTone3000: audition.nam.prevModelTone3000,
      };
    }
  }
  if (audition.ir) {
    nextNam = {
      ...nextNam,
      activeIrId: audition.ir.prevIrId,
      activeIrName: audition.ir.prevIrName,
      irTone3000: audition.ir.prevIrTone3000,
    };
  }
  if (audition.prevCabEnabled !== undefined) {
    nextNam = { ...nextNam, cabEnabled: audition.prevCabEnabled };
  }
  return { ...board, nam: nextNam, pedals: nextPedals };
}

const MOBILE_LANDSCAPE_MQ =
  '(orientation: landscape) and (max-height: 500px) and (max-width: 960px) and (min-width: 600px)';
const MOBILE_PORTRAIT_MQ = '(max-width: 780px)';

function useTone3000LayoutMode(): { isMobilePortrait: boolean; isPhoneLandscape: boolean } {
  const readMode = () => {
    if (typeof window === 'undefined' || !window.matchMedia) {
      return { isMobilePortrait: false, isPhoneLandscape: false };
    }
    const isPhoneLandscape = window.matchMedia(MOBILE_LANDSCAPE_MQ).matches;
    const isMobilePortrait = !isPhoneLandscape && window.matchMedia(MOBILE_PORTRAIT_MQ).matches;
    return { isMobilePortrait, isPhoneLandscape };
  };
  const [mode, setMode] = useState(readMode);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mqlLandscape = window.matchMedia(MOBILE_LANDSCAPE_MQ);
    const mqlPortrait = window.matchMedia(MOBILE_PORTRAIT_MQ);
    const update = () => setMode(readMode());
    mqlLandscape.addEventListener('change', update);
    mqlPortrait.addEventListener('change', update);
    return () => {
      mqlLandscape.removeEventListener('change', update);
      mqlPortrait.removeEventListener('change', update);
    };
  }, []);

  return mode;
}

export function Tone3000Modal(props: Tone3000ModalProps) {
  const { t } = useI18n();
  if (!getRuntimeCapabilities().isTone3000Available) {
    return (
      <ModalDialog
        open={props.open}
        title={t('tone3k.modalTitle')}
        size="md"
        scrollMode="body"
        dialogClassName={styles.t3kWebGateDialog}
        onClose={props.onClose}
      >
        <Tone3000WebGateView />
      </ModalDialog>
    );
  }
  return <Tone3000NativeModal {...props} />;
}

function Tone3000NativeModal({
  open,
  initialFormat = 'nam',
  board,
  engineStatus,
  savedNamIds: savedNamIdsProp,
  savedIrIds: savedIrIdsProp,
  auditionControls,
  onChangeBoard,
  onLibraryChanged,
  onClose,
}: Tone3000ModalProps) {
  const { t } = useI18n();
  const { isMobilePortrait, isPhoneLandscape } = useTone3000LayoutMode();
  const isCompactMobile = isMobilePortrait || isPhoneLandscape;
  const [mobilePane, setMobilePane] = useState<'list' | 'detail'>('list');
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const mobileBackBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastMobileCardIdxRef = useRef<number>(0);
  const [internalSavedNamIds, setInternalSavedNamIds] = useState<Set<string>>(() => new Set());
  const [internalSavedIrIds, setInternalSavedIrIds] = useState<Set<string>>(() => new Set());
  const savedNamIds = savedNamIdsProp ?? internalSavedNamIds;
  const savedIrIds = savedIrIdsProp ?? internalSavedIrIds;

  const refreshSavedLibrary = useCallback(async () => {
    const [profiles, irs] = await Promise.all([listNamProfiles(), listCabinetIrs()]);
    setInternalSavedNamIds(new Set(profiles.map((p) => p.id)));
    setInternalSavedIrIds(new Set(irs.map((ir) => ir.id)));
    if (onLibraryChanged) {
      await onLibraryChanged();
    }
    broadcastRigAssetsUpdated();
  }, [onLibraryChanged]);

  useEffect(() => {
    if (!open || (savedNamIdsProp && savedIrIdsProp)) return;
    let active = true;
    void Promise.all([listNamProfiles(), listCabinetIrs()]).then(([profiles, irs]) => {
      if (!active) return;
      setInternalSavedNamIds(new Set(profiles.map((p) => p.id)));
      setInternalSavedIrIds(new Set(irs.map((ir) => ir.id)));
    });
    return () => {
      active = false;
    };
  }, [open, savedIrIdsProp, savedNamIdsProp]);
  const [config, setConfig] = useState<T3kConfig>({ publishableKey: '', redirectUri: '' });
  const [showSettings, setShowSettings] = useState(false);
  const [user, setUser] = useState<T3kUser | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [tab, setTab] = useState<T3kTabId>('search');
  const [query, setQuery] = useState('');
  const [format, setFormat] = useState<T3kFormatFilter>(initialFormat);
  const [gear, setGear] = useState<T3kGearFilter>('all');
  const [sort, setSort] = useState<T3kSortOption>('trending');
  const [a2Only, setA2Only] = useState(false);
  const [page, setPage] = useState(1);

  const [tones, setTones] = useState<T3kTone[]>([]);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loadingFeed, setLoadingFeed] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('');

  const [selectedToneId, setSelectedToneId] = useState<number | null>(null);
  const [modelsByTone, setModelsByTone] = useState<Record<number, T3kModel[]>>({});
  const [loadingModelsId, setLoadingModelsId] = useState<number | null>(null);
  const [modelsError, setModelsError] = useState<string | null>(null);

  const [busyModelId, setBusyModelId] = useState<number | null>(null);
  const [auditioning, setAuditioning] = useState<AuditionState>({});
  const [placementTarget, setPlacementTarget] = useState<'amp' | 'pre-pedal' | 'post-pedal'>('amp');

  const boardRef = useRef(board);
  const onChangeBoardRef = useRef(onChangeBoard);
  const auditionControlsRef = useRef(auditionControls);
  const openRef = useRef(open);
  const auditionRef = useRef(auditioning);
  const authBusyRef = useRef(authBusy);
  const busyModelRef = useRef(false);
  const feedSeqRef = useRef(0);
  const modelsSeqRef = useRef(0);
  const authEpochRef = useRef(0);
  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const toneCardRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    boardRef.current = board;
    onChangeBoardRef.current = onChangeBoard;
    auditionControlsRef.current = auditionControls;
    openRef.current = open;
    auditionRef.current = auditioning;
    authBusyRef.current = authBusy;
  }, [auditionControls, auditioning, authBusy, board, onChangeBoard, open]);

  useEffect(() => {
    return () => {
      auditionControlsRef.current?.stop();
      const current = auditionRef.current;
      if (current.nam || current.ir) {
        onChangeBoardRef.current(applyAuditionRevert(boardRef.current, current));
        auditionRef.current = {};
      }
      clearAuditionCaches();
      if (authBusyRef.current) {
        void cancelT3kSignIn();
      }
    };
  }, []);

  const commitBoardChange = useCallback(
    (nextBoard: PedalboardConfig) => {
      boardRef.current = nextBoard;
      onChangeBoard(nextBoard);
    },
    [onChangeBoard],
  );

  const loadModels = useCallback(
    async (tone: T3kTone, forceRefresh = false) => {
      const reqId = ++modelsSeqRef.current;
      const epoch = authEpochRef.current;
      setSelectedToneId(tone.id);
      const defaultPlacement = getTone3000DefaultPlacement(tone);
      if (defaultPlacement !== 'ir') {
        setPlacementTarget(defaultPlacement);
      }
      setModelsError(null);
      if (!forceRefresh && modelsByTone[tone.id]) {
        setLoadingModelsId(null);
        return;
      }
      setLoadingModelsId(tone.id);
      try {
        const list = await fetchT3kModels(tone.id, tone.a2_models_count > 0);
        if (!openRef.current || reqId !== modelsSeqRef.current || epoch !== authEpochRef.current) return;
        setModelsByTone((prev) => ({ ...prev, [tone.id]: list }));
      } catch (err) {
        if (!openRef.current || reqId !== modelsSeqRef.current || epoch !== authEpochRef.current) return;
        setModelsError(err instanceof Error ? err.message : String(err));
      } finally {
        if (reqId === modelsSeqRef.current) {
          setLoadingModelsId((cur) => (cur === tone.id ? null : cur));
        }
      }
    },
    [modelsByTone],
  );

  const runFeed = useCallback(
    async (opts?: {
      nextTab?: T3kTabId;
      nextPage?: number;
      nextFormat?: T3kFormatFilter;
      nextGear?: T3kGearFilter;
      nextSort?: T3kSortOption;
      nextA2?: boolean;
      nextQuery?: string;
    }) => {
      const selectedTab = opts?.nextTab ?? tab;
      const p = opts?.nextPage ?? page;
      const f = opts?.nextFormat ?? format;
      const g = opts?.nextGear ?? gear;
      const s = opts?.nextSort ?? sort;
      const a2 = opts?.nextA2 ?? a2Only;
      const q = opts?.nextQuery ?? query;
      const reqId = ++feedSeqRef.current;
      const epoch = authEpochRef.current;
      setLoadingFeed(true);
      setFeedError(null);
      setStatusMessage(t('common.loading'));
      try {
        const res = await fetchT3kFeed({
          tab: selectedTab,
          query: q,
          format: f,
          gear: g,
          sort: s,
          a2Only: a2,
          page: p,
          pageSize: 20,
        });
        if (!openRef.current || reqId !== feedSeqRef.current || epoch !== authEpochRef.current) return;
        setTones(res.data);
        setPage(res.page);
        setTotalPages(Math.max(1, res.total_pages));
        setTotal(res.total);
        setStatusMessage(
          res.data.length === 0
            ? t('ui.noTones')
            : t('ui.toneCount', { shown: res.data.length, total: res.total }),
        );
        const first = res.data[0];
        if (first) {
          void loadModels(first);
        } else {
          setSelectedToneId(null);
        }
        setMobilePane('list');
      } catch (err) {
        if (!openRef.current || reqId !== feedSeqRef.current || epoch !== authEpochRef.current) return;
        setFeedError(err instanceof Error ? err.message : String(err));
        setStatusMessage(t('ui.toneFailed'));
      } finally {
        if (reqId === feedSeqRef.current) {
          setLoadingFeed(false);
        }
      }
    },
    [a2Only, format, gear, loadModels, page, query, sort, t, tab],
  );

  useEffect(() => {
    if (!open || !getRuntimeCapabilities().isTone3000Available) return;
    let active = true;
    void getT3kStatus()
      .then((st) => {
        if (!active) return;
        setMobilePane('list');
        setMobileFiltersOpen(false);
        setTab('search');
        setAuthError(null);
        setFeedError(null);
        setModelsError(null);
        setShowSettings(false);
        setFormat(initialFormat);
        setPage(1);
        setConfig(st.config);
        setUser(st.signedIn ? st.user : null);
        if (st.signedIn && st.user) {
          void runFeed({ nextTab: 'search', nextPage: 1, nextFormat: initialFormat });
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        setAuthError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFormat, open]);

  const handleRevertAudition = useCallback(
    (silent = false) => {
      auditionControls?.stop();
      const current = auditionRef.current;
      if (!current.nam && !current.ir) return;
      commitBoardChange(applyAuditionRevert(boardRef.current, current));
      auditionRef.current = {};
      setAuditioning({});
      clearAuditionCaches();
      if (!silent) {
        showAppToast({ tone: 'info', message: t('ui.toneRestored') });
      }
    },
    [auditionControls, commitBoardChange, t],
  );

  const handleClose = useCallback(() => {
    authEpochRef.current += 1;
    feedSeqRef.current += 1;
    modelsSeqRef.current += 1;
    setLoadingFeed(false);
    setLoadingModelsId(null);
    auditionControls?.stop();
    if (auditionRef.current.nam || auditionRef.current.ir) {
      handleRevertAudition(true);
    } else {
      clearAuditionCaches();
    }
    if (authBusy) {
      void cancelT3kSignIn();
    }
    onClose();
  }, [auditionControls, authBusy, handleRevertAudition, onClose]);

  const handleSaveConfig = async () => {
    setAuthError(null);
    if (config.publishableKey.trim().startsWith('t3k_cs_')) {
      setAuthError(t('ui.oauthSecret'));
      return;
    }
    try {
      const saved = await updateT3kConfig(config);
      setConfig(saved);
      setShowSettings(false);
      showAppToast({ tone: 'success', message: t('ui.oauthSaved') });
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSignIn = async () => {
    if (config.publishableKey.trim().startsWith('t3k_cs_')) {
      setAuthError(t('ui.oauthSecret'));
      return;
    }
    setAuthBusy(true);
    setAuthError(null);
    try {
      if (showSettings) {
        await updateT3kConfig(config);
      }
      const u = await signInT3k();
      if (!openRef.current) return;
      setUser(u);
      setShowSettings(false);
      void runFeed({ nextTab: tab, nextPage: 1 });
    } catch (err) {
      if (openRef.current) {
        setAuthError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSelectInBrowser = async () => {
    if (config.publishableKey.trim().startsWith('t3k_cs_')) {
      setAuthError(t('ui.oauthSecret'));
      return;
    }
    setAuthBusy(true);
    setAuthError(null);
    try {
      if (showSettings) {
        await updateT3kConfig(config);
      }
      const res = await selectToneInBrowserT3k(format);
      if (!openRef.current) return;
      setUser(res.user);
      if (res.tone) {
        const picked = res.tone;
        setModelsByTone((prev) => ({ ...prev, [picked.id]: res.models }));
        setTones((prev) => (prev.some((t) => t.id === picked.id) ? prev : [picked, ...prev]));
        setSelectedToneId(picked.id);
        if (isMobilePortrait) {
          setMobilePane('detail');
        }
      }
    } catch (err) {
      if (openRef.current) {
        setAuthError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    authEpochRef.current += 1;
    feedSeqRef.current += 1;
    modelsSeqRef.current += 1;
    setLoadingFeed(false);
    setLoadingModelsId(null);
    auditionControls?.stop();
    if (auditionRef.current.nam || auditionRef.current.ir) {
      handleRevertAudition(true);
    } else {
      clearAuditionCaches();
    }
    await signOutT3k();
    setUser(null);
    setTones([]);
    setSelectedToneId(null);
    setModelsByTone({});
    setAuthError(null);
    setFeedError(null);
    setModelsError(null);
    setShowSettings(false);
  };

  const handleAuditionOrSave = async (
    tone: T3kTone,
    model: T3kModel,
    savePermanently: boolean,
    targetOverride?: 'amp' | 'pre-pedal' | 'post-pedal',
  ): Promise<boolean> => {
    if (busyModelRef.current) return false;
    if (!savePermanently) {
      // Unlock/warm AudioContext synchronously inside the click gesture before async network I/O.
      auditionControls?.prepare();
    }
    busyModelRef.current = true;
    const epoch = authEpochRef.current;
    setBusyModelId(model.id);
    setModelsError(null);
    try {
      const bytes = await downloadT3kModelBytes(model.model_url);
      if (!openRef.current || epoch !== authEpochRef.current) return false;
      const isIr = isToneIr(tone);
      const displayName = `${tone.title} — ${model.name}`;
      const assetRef = {
        tone_id: tone.id,
        model_id: model.id,
        tone_title: tone.title,
        model_name: model.name,
        creator: tone.user?.username ?? '',
        format: tone.format || (isIr ? 'ir' : 'nam'),
        gear: tone.gear || null,
        download_url: model.model_url || null,
      };
      const latestBoard = boardRef.current;

      if (isIr) {
        if (savePermanently) {
          const saved = await saveCabinetIrBytes(
            bytes,
            `${displayName}.wav`,
            tone3000SavedIrId(model.id),
            assetRef,
          );
          await refreshSavedLibrary();
          if (!openRef.current || epoch !== authEpochRef.current) return false;
          const currentBoard = boardRef.current;
          commitBoardChange({
            ...currentBoard,
            nam: {
              ...currentBoard.nam,
              cabEnabled: true,
              activeIrId: saved.id,
              activeIrName: saved.name,
              irTone3000: assetRef,
            },
          });
          setAuditioning((prev) => {
            // Permanent IR save commits cabEnabled=true; do not revert cabEnabled if NAM remains auditioning.
            const next: AuditionState = prev.nam ? { nam: prev.nam } : {};
            auditionRef.current = next;
            return next;
          });
          clearAuditionCaches('ir');
          showAppToast({ tone: 'success', message: t('ui.toneLoaded', { name: model.name }) });
        } else {
          const auditionId = `t3k-audition-ir-${model.id}`;
          registerAuditionCabinetIr(auditionId, bytes);
          const mutatesCab = !latestBoard.nam.cabEnabled;
          setAuditioning((prev) => {
            const next: AuditionState = {
              ...prev,
              ...(mutatesCab && prev.prevCabEnabled === undefined
                ? { prevCabEnabled: latestBoard.nam.cabEnabled }
                : {}),
              ir: {
                tone,
                model,
                modelId: model.id,
                label: displayName,
                prevIrId: prev.ir?.prevIrId ?? latestBoard.nam.activeIrId,
                prevIrName: prev.ir?.prevIrName ?? latestBoard.nam.activeIrName,
                prevIrTone3000: prev.ir ? prev.ir.prevIrTone3000 : latestBoard.nam.irTone3000,
              },
            };
            auditionRef.current = next;
            return next;
          });
          const nextBoard: PedalboardConfig = {
            ...latestBoard,
            nam: {
              ...latestBoard.nam,
              cabEnabled: true,
              activeIrId: auditionId,
              activeIrName: displayName,
              irTone3000: assetRef,
            },
          };
          commitBoardChange(nextBoard);
          auditionControls?.play(
            pickTone3000AuditionSample(getRigVoicing(nextBoard), tone),
            nextBoard,
          );
          setStatusMessage(t('ui.tonePlaying', { name: model.name }));
        }
      } else {
        const json = new TextDecoder().decode(bytes);
        const defaultTarget = getTone3000DefaultPlacement(tone);
        const resolvedTarget: 'amp' | 'pre-pedal' | 'post-pedal' =
          targetOverride ?? (defaultTarget === 'ir' ? placementTarget : placementTarget);

        if (resolvedTarget === 'pre-pedal' || resolvedTarget === 'post-pedal') {
          const position: 'pre' | 'post' = resolvedTarget === 'pre-pedal' ? 'pre' : 'post';
          if (savePermanently) {
            const meta = await saveNamJson(
              json,
              `${displayName}.nam`,
              tone3000SavedNamId(model.id),
              assetRef,
            );
            await refreshSavedLibrary();
            if (!openRef.current || epoch !== authEpochRef.current) return false;
            const currentBoard = boardRef.current;
            const prevAudition = auditionRef.current;
            const baseBoard =
              prevAudition.nam && !prevAudition.nam.addedPedalId
                ? applyAuditionRevert(currentBoard, {
                    nam: prevAudition.nam,
                    ...(prevAudition.prevCabEnabled !== undefined
                      ? { prevCabEnabled: prevAudition.prevCabEnabled }
                      : {}),
                  })
                : currentBoard;
            const auditionPedalId = prevAudition.nam?.addedPedalId;
            const hasTempPedal =
              Boolean(auditionPedalId) && baseBoard.pedals.some((p) => p.id === auditionPedalId);
            const nextPedals = hasTempPedal
              ? baseBoard.pedals.map((p) =>
                  p.id === auditionPedalId
                    ? {
                        ...p,
                        position,
                        enabled: true,
                        namProfileId: meta.id,
                        namProfileName: meta.name,
                        namTone3000: assetRef,
                      }
                    : p,
                )
              : [
                  ...baseBoard.pedals,
                  createPedalInstance('nam', {
                    position,
                    enabled: true,
                    namProfileId: meta.id,
                    namProfileName: meta.name,
                    namTone3000: assetRef,
                  }),
                ];
            commitBoardChange({ ...baseBoard, pedals: nextPedals });
            setAuditioning((prev) => {
              const next: AuditionState = prev.ir ? { ir: prev.ir } : {};
              auditionRef.current = next;
              return next;
            });
            clearAuditionCaches('nam');
            showAppToast({ tone: 'success', message: t('ui.toneLoaded', { name: model.name }) });
          } else {
            const auditionId = `t3k-audition-nam-${model.id}`;
            const meta = registerAuditionNamJson(auditionId, json, `${displayName}.nam`, assetRef);
            const prevAudition = auditionRef.current;
            const baseBoard =
              prevAudition.nam && !prevAudition.nam.addedPedalId
                ? applyAuditionRevert(latestBoard, {
                    nam: prevAudition.nam,
                    ...(prevAudition.prevCabEnabled !== undefined
                      ? { prevCabEnabled: prevAudition.prevCabEnabled }
                      : {}),
                  })
                : latestBoard;
            const tempPedalId = prevAudition.nam?.addedPedalId ?? 't3k-audition-pedal';
            const exists = baseBoard.pedals.some((p) => p.id === tempPedalId);
            const nextPedals = exists
              ? baseBoard.pedals.map((p) =>
                  p.id === tempPedalId
                    ? {
                        ...p,
                        position,
                        enabled: true,
                        namProfileId: meta.id,
                        namProfileName: displayName,
                        namTone3000: assetRef,
                      }
                    : p,
                )
              : [
                  ...baseBoard.pedals,
                  createPedalInstance('nam', {
                    id: tempPedalId,
                    position,
                    enabled: true,
                    namProfileId: meta.id,
                    namProfileName: displayName,
                    namTone3000: assetRef,
                  }),
                ];
            setAuditioning((prev) => {
              const next: AuditionState = {
                ...(prev.ir ? { ir: prev.ir } : {}),
                nam: {
                  tone,
                  model,
                  modelId: model.id,
                  label: displayName,
                  target: resolvedTarget,
                  addedPedalId: tempPedalId,
                  prevEnabled: baseBoard.nam.enabled,
                  prevProfileId: baseBoard.nam.activeProfileId,
                  prevProfileName: baseBoard.nam.activeProfileName,
                  prevModelTone3000: baseBoard.nam.modelTone3000,
                },
              };
              auditionRef.current = next;
              return next;
            });
            const nextBoard: PedalboardConfig = { ...baseBoard, pedals: nextPedals };
            commitBoardChange(nextBoard);
            auditionControls?.play(
              pickTone3000AuditionSample(getRigVoicing(nextBoard), tone),
              nextBoard,
            );
            setStatusMessage(t('ui.tonePlaying', { name: model.name }));
          }
          return true;
        }

        const fullRig = isToneFullRig(tone);
        if (savePermanently) {
          const meta = await saveNamJson(
            json,
            `${displayName}.nam`,
            tone3000SavedNamId(model.id),
            assetRef,
          );
          await refreshSavedLibrary();
          if (!openRef.current || epoch !== authEpochRef.current) return false;
          const prevAudition = auditionRef.current;
          const currentBoard = prevAudition.nam?.addedPedalId
            ? applyAuditionRevert(boardRef.current, { nam: prevAudition.nam })
            : boardRef.current;
          commitBoardChange({
            ...currentBoard,
            nam: {
              ...currentBoard.nam,
              enabled: true,
              activeProfileId: meta.id,
              activeProfileName: meta.name,
              modelTone3000: assetRef,
              cabEnabled: fullRig ? false : currentBoard.nam.cabEnabled,
            },
          });
          setAuditioning((prev) => {
            const next: AuditionState = prev.ir
              ? {
                  ir: prev.ir,
                  ...(fullRig ? {} : prev.prevCabEnabled !== undefined ? { prevCabEnabled: prev.prevCabEnabled } : {}),
                }
              : {};
            auditionRef.current = next;
            return next;
          });
          clearAuditionCaches('nam');
          showAppToast({ tone: 'success', message: t('ui.toneLoaded', { name: model.name }) });
        } else {
          const auditionId = `t3k-audition-nam-${model.id}`;
          const meta = registerAuditionNamJson(auditionId, json, `${displayName}.nam`, assetRef);
          const prevAudition = auditionRef.current;
          const baseBoard = prevAudition.nam?.addedPedalId
            ? applyAuditionRevert(latestBoard, { nam: prevAudition.nam })
            : latestBoard;
          const mutatesCab = fullRig && baseBoard.nam.cabEnabled;
          setAuditioning((prev) => {
            const prevAmpNam = prev.nam && !prev.nam.addedPedalId ? prev.nam : undefined;
            const next: AuditionState = {
              ...prev,
              ...(mutatesCab && prev.prevCabEnabled === undefined
                ? { prevCabEnabled: baseBoard.nam.cabEnabled }
                : {}),
              nam: {
                tone,
                model,
                modelId: model.id,
                label: displayName,
                target: 'amp',
                prevEnabled: prevAmpNam?.prevEnabled ?? baseBoard.nam.enabled,
                prevProfileId: prevAmpNam?.prevProfileId ?? baseBoard.nam.activeProfileId,
                prevProfileName: prevAmpNam?.prevProfileName ?? baseBoard.nam.activeProfileName,
                prevModelTone3000: prevAmpNam ? prevAmpNam.prevModelTone3000 : baseBoard.nam.modelTone3000,
              },
            };
            auditionRef.current = next;
            return next;
          });
          const nextBoard: PedalboardConfig = {
            ...baseBoard,
            nam: {
              ...baseBoard.nam,
              enabled: true,
              activeProfileId: meta.id,
              activeProfileName: displayName,
              modelTone3000: assetRef,
              cabEnabled: fullRig ? false : baseBoard.nam.cabEnabled,
            },
          };
          commitBoardChange(nextBoard);
          auditionControls?.play(
            pickTone3000AuditionSample(getRigVoicing(nextBoard), tone),
            nextBoard,
          );
          setStatusMessage(t('ui.tonePlaying', { name: model.name }));
        }
      }
      return true;
    } catch (err) {
      if (openRef.current && epoch === authEpochRef.current) {
        setModelsError(err instanceof Error ? err.message : String(err));
      }
      return false;
    } finally {
      busyModelRef.current = false;
      setBusyModelId(null);
    }
  };

  const handleSaveActiveAudition = async () => {
    const namSlot = auditionRef.current.nam;
    const irSlot = auditionRef.current.ir;
    if (namSlot) {
      const ok = await handleAuditionOrSave(namSlot.tone, namSlot.model, true, namSlot.target);
      if (!ok) return;
    }
    if (irSlot && openRef.current) {
      await handleAuditionOrSave(irSlot.tone, irSlot.model, true);
    }
  };

  const handleToggleFavorite = async (tone: T3kTone) => {
    const epoch = authEpochRef.current;
    try {
      const nextFav = await toggleT3kFavorite(tone.id, !tone.is_favorite);
      if (!openRef.current || epoch !== authEpochRef.current) return;
      setTones((prev) =>
        prev.map((t) =>
          t.id === tone.id
            ? {
                ...t,
                is_favorite: nextFav,
                favorites_count: Math.max(0, t.favorites_count + (nextFav ? 1 : -1)),
              }
            : t,
        ),
      );
      setStatusMessage(t(nextFav ? 'ui.toneAdded' : 'ui.toneRemoved', { name: tone.title }));
    } catch (err) {
      if (openRef.current && epoch === authEpochRef.current) {
        setModelsError(err instanceof Error ? err.message : String(err));
      }
    }
  };

  const selectTab = (nextTab: T3kTabId, tabIdx?: number) => {
    setTab(nextTab);
    setPage(1);
    setMobilePane('list');
    if (typeof tabIdx === 'number') {
      tabButtonRefs.current[tabIdx]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    if (user) void runFeed({ nextTab, nextPage: 1 });
  };

  const handleSearchChip = (term: string) => {
    setTab('search');
    setQuery(term);
    setPage(1);
    setMobilePane('list');
    if (user) {
      void runFeed({ nextTab: 'search', nextQuery: term, nextPage: 1 });
    }
    searchInputRef.current?.focus();
  };

  const handleOpenToneDetail = (tone: T3kTone, idx: number) => {
    lastMobileCardIdxRef.current = idx;
    void loadModels(tone);
    if (isMobilePortrait) {
      setMobilePane('detail');
      queueMicrotask(() => {
        mobileBackBtnRef.current?.focus({ preventScroll: true });
      });
    }
  };

  const handleMobileBackToResults = () => {
    setMobilePane('list');
    queueMicrotask(() => {
      toneCardRefs.current[lastMobileCardIdxRef.current]?.focus({ preventScroll: true });
    });
  };

  const activeFilterCount =
    tab === 'search'
      ? (format !== 'nam' ? 1 : 0) +
        (sort !== 'trending' ? 1 : 0) +
        (format === 'nam' && gear !== 'all' ? 1 : 0) +
        (format === 'nam' && a2Only ? 1 : 0)
      : 0;

  const hasActiveFilters = query.trim().length > 0 || activeFilterCount > 0;

  const handleResetFilters = () => {
    setQuery('');
    setGear('all');
    setA2Only(false);
    setSort('trending');
    setPage(1);
    void runFeed({
      nextQuery: '',
      nextGear: 'all',
      nextA2: false,
      nextSort: 'trending',
      nextPage: 1,
    });
  };

  const selectedTone = tones.find((t) => t.id === selectedToneId) ?? null;
  const selectedModels = selectedTone ? (modelsByTone[selectedTone.id] ?? []) : [];
  const auditionLabels = [auditioning.nam?.label, auditioning.ir?.label].filter(Boolean);
  const showMobileDetail = isMobilePortrait && mobilePane === 'detail' && selectedTone !== null;
  const showFiltersInline = !isCompactMobile || mobileFiltersOpen;
  const tabSupportsSearch = tab === 'search' || tab === 'favorites' || tab === 'downloaded';

  const searchFieldNode = (
    <div className={styles.searchFieldWrap}>
      <span
        className={`material-symbols-outlined ${styles.searchIcon}`}
        aria-hidden="true"
      >
        search
      </span>
      <input
        ref={searchInputRef}
        type="search"
        aria-label={t(tab === 'search' ? 'tone3k.searchT3kAria' : 'tone3k.filterLibAria')}
        placeholder={
          tab === 'search'
            ? t('tone3k.searchInputPlaceholder')
            : tab === 'favorites'
              ? t('ui.filterFavorites')
              : t('tone3k.filterHistoryPlaceholder')
        }
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="search"
        className={styles.searchInput}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {query && (
        <button
          type="button"
          className={styles.clearSearchBtn}
          aria-label={t('tone3k.clearSearchAria')}
          onClick={() => {
            setQuery('');
            setPage(1);
            void runFeed({ nextQuery: '', nextPage: 1 });
            searchInputRef.current?.focus();
          }}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            close
          </span>
        </button>
      )}
    </div>
  );

  const mobileFiltersToggleNode = tab === 'search' && isCompactMobile && (
    <button
      type="button"
      className={`${styles.mobileFiltersToggle}${
        mobileFiltersOpen || activeFilterCount > 0 ? ` ${styles.mobileFiltersToggleActive}` : ''
      }`}
      aria-expanded={mobileFiltersOpen}
      onClick={() => setMobileFiltersOpen((v) => !v)}
    >
      <span className="material-symbols-outlined" aria-hidden="true">
        tune
      </span>
      <span>{t('tone3k.filtersBtn')}</span>
      {activeFilterCount > 0 && (
        <span className={`${styles.filterCountBadge} mono-tabular`}>
          {activeFilterCount}
        </span>
      )}
    </button>
  );

  const formatSortGroupNode = tab === 'search' && showFiltersInline && (
    <div className={styles.formatSortGroup}>
      <SegmentedControl<T3kFormatFilter>
        ariaLabel={t('tone3k.formatAria')}
        value={format}
        options={FORMAT_OPTIONS.map((opt) => ({
          value: opt.value,
          label: opt.labelKey ? t(opt.labelKey) : (opt.label ?? ''),
        }))}
        onChange={(nextFmt) => {
          setFormat(nextFmt);
          setPage(1);
          void runFeed({ nextFormat: nextFmt, nextPage: 1 });
        }}
      />

      <select
        aria-label={t('tone3k.sortAria')}
        className={styles.sortSelect}
        value={sort}
        onChange={(e) => {
          const nextSort = e.target.value as T3kSortOption;
          setSort(nextSort);
          setPage(1);
          void runFeed({ nextSort, nextPage: 1 });
        }}
      >
        {SORTS.map((s) => (
          <option key={s.id} value={s.id}>
            {t(s.labelKey)}
          </option>
        ))}
      </select>
    </div>
  );

  const secondaryFilterRowNode = tab === 'search' && format === 'nam' && showFiltersInline && (
    <div className={styles.secondaryFilterRow}>
      <div className={styles.chipGroup} role="group" aria-label={t('tone3k.gearTypeAria')}>
        {GEARS.map((g) => (
          <button
            key={g.id}
            type="button"
            aria-pressed={gear === g.id}
            className={`${styles.filterChip} ${gear === g.id ? styles.filterChipActive : ''}`}
            onClick={() => {
              setGear(g.id);
              setPage(1);
              void runFeed({ nextGear: g.id, nextPage: 1 });
            }}
          >
            {t(g.labelKey)}
          </button>
        ))}
      </div>

      <div className={styles.secondaryFilterRight}>
        <button
          type="button"
          role="switch"
          aria-checked={a2Only}
          className={`${styles.filterChip} ${a2Only ? styles.filterChipActive : ''}`}
          onClick={() => {
            const nextA2 = !a2Only;
            setA2Only(nextA2);
            setPage(1);
            void runFeed({ nextA2, nextPage: 1 });
          }}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            {a2Only ? 'check_circle' : 'radio_button_unchecked'}
          </span>
          <span>{t('tone3k.a2Only')}</span>
        </button>

        {hasActiveFilters && (
          <Button variant="ghost" size="sm" icon="restart_alt" onClick={handleResetFilters}>
            {t('common.reset')}
          </Button>
        )}
      </div>
    </div>
  );

  const auditionBannerNode = auditionLabels.length > 0 && (
    <div
      className={`${styles.auditionBanner}${isMobilePortrait ? ` ${styles.auditionDockMobile}` : ''}`}
    >
      <div className={styles.auditionCopy} role="status" aria-live="polite">
        <span className={`material-symbols-outlined ${styles.auditionIcon}`} aria-hidden="true">
          hearing
        </span>
        <div className={styles.auditionTextCol}>
          <span className={styles.auditionTitle}>
            {t('tone3k.auditioningLive', { labels: auditionLabels.join(' + ') })}
          </span>
          <span className={styles.auditionHint}>
            {engineStatus?.state === 'error' && engineStatus.message
              ? engineStatus.message
              : t('ui.toneRevert')}
          </span>
        </div>
      </div>
      <div className={styles.auditionActions}>
        {auditionControls &&
          (getRigVoicing(board) === 'bass' ? (
            <Button
              variant="secondary"
              size="sm"
              icon="graphic_eq"
              disabled={busyModelId !== null}
              aria-label={t('tone3k.playBassAria')}
              onClick={() => auditionControls.play('bass', boardRef.current)}
            >
              {t('tone3k.playBassBtn')}
            </Button>
          ) : (
            <>
              <Button
                variant="secondary"
                size="sm"
                icon="music_note"
                disabled={busyModelId !== null}
                aria-label={t('tone3k.playChordAria')}
                onClick={() => auditionControls.play('chord', boardRef.current)}
              >
                {t('tone3k.chordBtn')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon="electric_bolt"
                disabled={busyModelId !== null}
                aria-label={t('tone3k.playRiffAria')}
                onClick={() => auditionControls.play('riff', boardRef.current)}
              >
                {t('tone3k.riffBtn')}
              </Button>
            </>
          ))}
        <Button
          variant="primary"
          size="sm"
          icon="download"
          disabled={busyModelId !== null}
          onClick={() => void handleSaveActiveAudition()}
        >
          {t('tone3k.saveToRig')}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          icon="undo"
          disabled={busyModelId !== null}
          onClick={() => handleRevertAudition(false)}
        >
          {t('tone3k.revert')}
        </Button>
      </div>
    </div>
  );

  return (
    <ModalDialog
      open={open}
      title={t('tone3k.modalTitle')}
      size="xl"
      scrollMode="inner"
      dialogClassName={styles.t3kDialog}
      onClose={handleClose}
    >
      <div className={styles.shell}>
        <p className="sr-only" role="status" aria-live="polite">
          {statusMessage}
        </p>

        {!user ? (
          <Tone3000SignInView
            authBusy={authBusy}
            authError={authError}
            config={config}
            showSettings={showSettings}
            onToggleSettings={() => setShowSettings((v) => !v)}
            onChangeConfig={setConfig}
            onSaveConfig={handleSaveConfig}
            onSignIn={handleSignIn}
            onCancelSignIn={() => void cancelT3kSignIn()}
          />
        ) : (
          <>
            {!showMobileDetail && (
              <div className={`${styles.headerBar}${isPhoneLandscape ? ` ${styles.headerBarLandscape}` : ''}`}>
                <div className={styles.tablist} role="tablist" aria-label={t('tone3k.viewsAria')}>
                  {TABS.map((tabItem, idx) => (
                    <button
                      key={tabItem.id}
                      ref={(el) => {
                        tabButtonRefs.current[idx] = el;
                      }}
                      id={`t3k-tab-${tabItem.id}`}
                      type="button"
                      role="tab"
                      aria-selected={tab === tabItem.id}
                      aria-controls="t3k-tabpanel"
                      tabIndex={tab === tabItem.id ? 0 : -1}
                      className={styles.tabBtn}
                      onClick={() => selectTab(tabItem.id, idx)}
                      onKeyDown={(e) => {
                        let nextIdx: number | null = null;
                        if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TABS.length;
                        else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TABS.length) % TABS.length;
                        else if (e.key === 'Home') nextIdx = 0;
                        else if (e.key === 'End') nextIdx = TABS.length - 1;
                        if (nextIdx !== null) {
                          e.preventDefault();
                          const targetTab = TABS[nextIdx]!;
                          selectTab(targetTab.id, nextIdx);
                          tabButtonRefs.current[nextIdx]?.focus();
                        }
                      }}
                    >
                      <span className={`material-symbols-outlined ${styles.tabIcon}`} aria-hidden="true">
                        {tabItem.icon}
                      </span>
                      <span>{t(tabItem.labelKey)}</span>
                    </button>
                  ))}
                </div>

                {isPhoneLandscape && tabSupportsSearch && (
                  <search className={styles.landscapeSearchBar} aria-label={t('tone3k.filterBarAria')}>
                    <form
                      className={styles.landscapeSearchForm}
                      onSubmit={(e) => {
                        e.preventDefault();
                        setPage(1);
                        void runFeed({ nextPage: 1 });
                      }}
                    >
                      {searchFieldNode}
                      {mobileFiltersToggleNode}
                    </form>
                  </search>
                )}

                {isCompactMobile ? (
                  <div className={styles.accountRowCompact}>
                    <Tone3000CompactAccountMenu
                      username={user.username}
                      authBusy={authBusy}
                      busyModelId={busyModelId}
                      showSettings={showSettings}
                      onPickInBrowser={() => void handleSelectInBrowser()}
                      onToggleSettings={() => setShowSettings((v) => !v)}
                      onSignOut={() => void handleSignOut()}
                    />
                  </div>
                ) : (
                  <div className={styles.accountRow}>
                    <span className={styles.userPill} title={t('tone3k.signedInTitle', { username: user.username })}>
                      <span className="material-symbols-outlined" aria-hidden="true">
                        account_circle
                      </span>
                      <span>@{user.username}</span>
                    </span>
                    {!authBusy && (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="open_in_new"
                        onClick={() => void handleSelectInBrowser()}
                      >
                        {t('tone3k.pickInBrowser')}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      icon="logout"
                      disabled={busyModelId !== null}
                      onClick={() => void handleSignOut()}
                    >
                      {t('tone3k.signOut')}
                    </Button>
                    <Button
                      variant={showSettings ? 'secondary' : 'ghost'}
                      size="sm"
                      icon="settings"
                      aria-label={t('tone3k.oauthAria')}
                      aria-expanded={showSettings}
                      title={t('tone3k.oauthTitle')}
                      onClick={() => setShowSettings((v) => !v)}
                    />
                  </div>
                )}
              </div>
            )}

            {showSettings && !showMobileDetail && (
              <Tone3000ApiSettingsPanel
                config={config}
                onChangeConfig={setConfig}
                onSave={handleSaveConfig}
                onCancel={() => setShowSettings(false)}
              />
            )}

            {authError && (
              <div className={styles.errorBar} role="alert">
                <span className={styles.errorText}>
                  <span className="material-symbols-outlined" aria-hidden="true">
                    error
                  </span>
                  <span>{authError}</span>
                </span>
              </div>
            )}

            {!isMobilePortrait && auditionBannerNode}

            <div
              role="tabpanel"
              id="t3k-tabpanel"
              aria-labelledby={`t3k-tab-${tab}`}
              className={styles.tabPanel}
            >
              {!showMobileDetail && !isPhoneLandscape && tabSupportsSearch && (
                <search className={styles.filterBar} aria-label={t('tone3k.filterBarAria')}>
                  <form
                    className={styles.searchRow}
                    onSubmit={(e) => {
                      e.preventDefault();
                      setPage(1);
                      void runFeed({ nextPage: 1 });
                    }}
                  >
                    {searchFieldNode}

                    {!isCompactMobile && (
                      <Button type="submit" variant="primary" size="sm" icon="search">
                        {t(tab === 'search' ? 'tone3k.tabSearch' : 'tone3k.filterBtn')}
                      </Button>
                    )}

                    {mobileFiltersToggleNode}
                    {formatSortGroupNode}
                  </form>

                  {secondaryFilterRowNode}
                </search>
              )}

              {isPhoneLandscape && tab === 'search' && mobileFiltersOpen && (
                <div className={styles.filterBar}>
                  <div className={styles.landscapeFilterDrawerRow}>
                    {formatSortGroupNode}
                  </div>
                  {secondaryFilterRowNode}
                </div>
              )}

              {feedError && (
                <div className={styles.errorBar} role="alert">
                  <span className={styles.errorText}>
                    <span className="material-symbols-outlined" aria-hidden="true">
                      error
                    </span>
                    <span>{feedError}</span>
                  </span>
                  <div className={styles.errorActions}>
                    <Button variant="secondary" size="sm" icon="refresh" onClick={() => void runFeed()}>
                      {t('common.retry')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon="open_in_new"
                      onClick={() => void handleSelectInBrowser()}
                    >
                      {t('tone3k.browseInBrowser')}
                    </Button>
                  </div>
                </div>
              )}

              <div className={styles.panes}>
                {(!isMobilePortrait || !showMobileDetail) && (
                <div className={styles.leftPane}>
                  <div className={styles.paneSubHeader}>
                    <span className={styles.paneLabel}>
                      {tab === 'search'
                        ? t(format === 'ir' ? 'tone3k.cabinetIrs' : 'tone3k.namCaptures')
                        : (() => {
                            const found = TABS.find((item) => item.id === tab);
                            return found ? t(found.labelKey) : undefined;
                          })()}
                    </span>
                    {!loadingFeed && total > 0 && (
                      <span className={`${styles.paneCount} mono-tabular`}>
                        {t('tone3k.resultsCount', { count: formatCompactCount(total) })}
                      </span>
                    )}
                  </div>

                  {loadingFeed ? (
                    <Tone3000FeedSkeleton />
                  ) : tones.length === 0 ? (
                    <div className={styles.emptyList}>
                      <span className={`material-symbols-outlined ${styles.emptyIcon}`} aria-hidden="true">
                        search_off
                      </span>
                      <p className={styles.emptyTitle}>{t('ui.noTones')}</p>
                      <p className={styles.emptySub}>
                        {t(hasActiveFilters ? 'ui.searchAgain' : 'ui.browseTones')}
                      </p>
                      <div className={styles.emptyActions}>
                        {hasActiveFilters && (
                          <Button variant="secondary" size="sm" icon="restart_alt" onClick={handleResetFilters}>
                            {t('tone3k.clearFilters')}
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="open_in_new"
                          onClick={() => void handleSelectInBrowser()}
                        >
                          {t('tone3k.pickInBrowser')}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <ul className={styles.scrollList} aria-label={t('tone3k.resultsAria')}>
                      {tones.map((tone, idx) => {
                        const isSelected = selectedToneId === tone.id;
                        return (
                          <li key={tone.id} className={styles.listItem}>
                            <button
                              ref={(el) => {
                                toneCardRefs.current[idx] = el;
                              }}
                              type="button"
                              aria-current={isSelected ? 'true' : undefined}
                              className={`${styles.toneCard} ${isSelected ? styles.toneCardSelected : ''}`}
                              onClick={() => handleOpenToneDetail(tone, idx)}
                              onKeyDown={(e) => {
                                if (e.key === 'ArrowDown' && idx + 1 < tones.length) {
                                  e.preventDefault();
                                  toneCardRefs.current[idx + 1]?.focus();
                                  void loadModels(tones[idx + 1]!);
                                } else if (e.key === 'ArrowUp' && idx > 0) {
                                  e.preventDefault();
                                  toneCardRefs.current[idx - 1]?.focus();
                                  void loadModels(tones[idx - 1]!);
                                }
                              }}
                            >
                              <div className={styles.toneCardTop}>
                                <span className={styles.toneTitle}>{tone.title}</span>
                                <span className={styles.toneCardTopEnd}>
                                  <Badge tone={isToneIr(tone) ? 'info' : 'neutral'}>
                                    {formatGearBadge(tone.gear)}
                                  </Badge>
                                  {isMobilePortrait && (
                                    <span
                                      className={`material-symbols-outlined ${styles.toneCardChevron}`}
                                      aria-hidden="true"
                                    >
                                      chevron_right
                                    </span>
                                  )}
                                </span>
                              </div>
                              <div className={styles.toneMetaRow}>
                                <span className={styles.toneAuthor}>@{tone.user.username}</span>
                                <span className={styles.toneStats}>
                                  <span className={`${styles.statInline} mono-tabular`}>
                                    <span className="material-symbols-outlined" aria-hidden="true">
                                      download
                                    </span>
                                    {formatCompactCount(tone.downloads_count)}
                                  </span>
                                  <span className={`${styles.statInline} mono-tabular`}>
                                    <span className="material-symbols-outlined" aria-hidden="true">
                                      {tone.is_favorite ? 'star' : 'star_border'}
                                    </span>
                                    {formatCompactCount(tone.favorites_count)}
                                  </span>
                                </span>
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {tab !== 'trending' && tab !== 'latest' && totalPages > 1 && (
                    <div className={styles.pagination}>
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="chevron_left"
                        disabled={page <= 1 || loadingFeed}
                        onClick={() => void runFeed({ nextPage: Math.max(1, page - 1) })}
                      >
                        {t('tone3k.prev')}
                      </Button>
                      <span className="mono-tabular">
                        {t('tone3k.pageOf', { page, total: totalPages })}
                      </span>
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="chevron_right"
                        disabled={page >= totalPages || loadingFeed}
                        onClick={() => void runFeed({ nextPage: page + 1 })}
                      >
                        {t('common.next')}
                      </Button>
                    </div>
                  )}
                </div>
                )}

                {(!isMobilePortrait || showMobileDetail) && (
                <div className={styles.rightPane} data-t3k-right-pane="true">
                  <Tone3000ToneDetail
                    tone={selectedTone}
                    models={selectedModels}
                    loadingModels={selectedTone !== null && loadingModelsId === selectedTone.id}
                    modelsError={modelsError}
                    busyModelId={busyModelId}
                    auditionNamModelId={auditioning.nam?.modelId}
                    auditionIrModelId={auditioning.ir?.modelId}
                    namEnabled={board.nam.enabled}
                    cabEnabled={board.nam.cabEnabled}
                    activeNamProfileId={board.nam.activeProfileId}
                    activeNamPedalProfileIds={
                      new Set(
                        board.pedals
                          .filter((p) => p.type === 'nam' && p.enabled && p.namProfileId)
                          .map((p) => p.namProfileId!),
                      )
                    }
                    activeIrId={board.nam.activeIrId}
                    placementTarget={placementTarget}
                    onChangePlacementTarget={setPlacementTarget}
                    savedNamIds={savedNamIds}
                    savedIrIds={savedIrIds}
                    showMobileBackBar={showMobileDetail}
                    backBtnRef={mobileBackBtnRef}
                    onBackToResults={handleMobileBackToResults}
                    onRetryModels={(toneToRetry) => void loadModels(toneToRetry, true)}
                    onToggleFavorite={(t) => void handleToggleFavorite(t)}
                    onSearchChip={handleSearchChip}
                    onAuditionModel={(t, m) => void handleAuditionOrSave(t, m, false)}
                    onRevertAudition={() => handleRevertAudition(false)}
                    onSaveModel={(t, m) => void handleAuditionOrSave(t, m, true)}
                  />
                </div>
                )}
              </div>
            </div>
            {isMobilePortrait && auditionBannerNode}
          </>
        )}
      </div>
    </ModalDialog>
  );
}
