import { useI18n } from '../../i18n/useI18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { TabPlaybackEngine } from '../../audio/guitarSynth';
import { useLiveSongRig } from '../../audio/liveSongRigController';
import type { SavedRigPreset } from '../../domain/pedalboard';
import { filterAndSortRigs, matchesBypassQuery, summarizeRigTone } from '../../domain/rigSearch';
import { useIsPhone } from '../../hooks/useIsPhone';
import { useNavigationGuard } from '../../state/navigationGuard';
import { usePractice } from '../../state/store';
import { MobileActionSheet } from '../ui/MobileActionSheet';
import { Badge, Button, ModalDialog } from '../ui/Primitives';
import styles from './LiveRigPicker.module.css';

export interface LiveRigPickerProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

/**
 * Adaptive NAM play-through rig selector (bottom sheet on phones, modal on desktop)
 * with instant Bypass (amp modeler / direct interface), fuzzy search, A–Z ordering,
 * and 1-tap riff preview so guitarists can audition how each NAM rig sounds.
 */
export function LiveRigPicker({ open, onClose }: LiveRigPickerProps) {
  const { t } = useI18n();
  const isPhone = useIsPhone();
  const navigate = useNavigate();
  const { guardAction } = useNavigationGuard();
  const { data, selectRigPreset, setGlobalRigEnabled } = usePractice();
  const liveRig = useLiveSongRig(data.savedRigs);
  const [query, setQuery] = useState('');
  const [previewingRigId, setPreviewingRigId] = useState<string | null>(null);
  const previewEngineRef = useRef<TabPlaybackEngine | null>(null);
  const previewTimerRef = useRef<number | null>(null);

  const stopPreviewAudio = () => {
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    previewEngineRef.current?.stop();
  };

  const stopPreview = () => {
    stopPreviewAudio();
    setPreviewingRigId(null);
  };

  useEffect(() => {
    if (!open) {
      stopPreviewAudio();
      previewEngineRef.current?.dispose();
      previewEngineRef.current = null;
    }
  }, [open]);

  const activePreviewRigId = open ? previewingRigId : null;

  useEffect(() => {
    return () => {
      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current);
      }
      previewEngineRef.current?.dispose();
      previewEngineRef.current = null;
    };
  }, []);

  const handlePreviewRig = (rig: SavedRigPreset) => {
    if (activePreviewRigId === rig.id) {
      stopPreview();
      return;
    }
    stopPreview();
    let engine = previewEngineRef.current;
    if (!engine) {
      engine = new TabPlaybackEngine();
      previewEngineRef.current = engine;
    }
    engine.configure({
      bars: [],
      baseBpm: 120,
      speedRatio: 1.0,
      pedalboard: rig.board,
      volume: 0.85,
      loopEnabled: false,
      loopRange: null,
    });
    setPreviewingRigId(rig.id);
    if (rig.board.voicing === 'bass' || rig.voicing === 'bass') {
      engine.auditionBassGroove();
    } else if (/clean|jazz|ambient|twang|twin|acoustic/i.test(`${rig.name} ${rig.tagline}`)) {
      engine.auditionCleanChord();
    } else {
      engine.auditionMetalRiff();
    }
    previewTimerRef.current = window.setTimeout(() => {
      previewTimerRef.current = null;
      setPreviewingRigId((cur) => (cur === rig.id ? null : cur));
    }, 2600);
  };

  const filteredRigs = useMemo(
    () => filterAndSortRigs(data.savedRigs, query),
    [data.savedRigs, query],
  );
  const showBypass = useMemo(() => matchesBypassQuery(query), [query]);

  const handleClose = () => {
    stopPreview();
    setQuery('');
    onClose();
  };

  const handleOpenRigBuilder = () => {
    handleClose();
    guardAction(() => {
      void navigate('/rig-builder');
    });
  };

  const pickerBody = (
    <div className={styles.wrap}>
      <div className={styles.searchRow}>
        <span className={`material-symbols-outlined ${styles.searchIcon}`} aria-hidden="true">
          search
        </span>
        <input
          type="search"
          className={styles.searchInput}
          placeholder={t('songs.rigSearchPlaceholder')}
          aria-label={t('songs.rigSearchAria')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button
            type="button"
            className={styles.clearBtn}
            aria-label={t('songs.clearSearchAria')}
            onClick={() => setQuery('')}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              close
            </span>
          </button>
        )}
      </div>

      {liveRig.awaitingHeadphones && (
        <div className={styles.statusBanner} role="alert">
          <p className={styles.statusCopy}>
            {t('songs.micFeedbackWarning')}
          </p>
          <Button variant="primary" size="sm" onClick={() => liveRig.confirmHeadphones()}>
            {t('songs.wearingHeadphones')}
          </Button>
        </div>
      )}

      {(liveRig.error || liveRig.loadError) && (
        <div className={`${styles.statusBanner} ${styles.statusDanger}`} role="alert">
          <p className={styles.statusCopy}>{liveRig.error ?? liveRig.loadError}</p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setGlobalRigEnabled(false);
              void liveRig.selectBypass();
            }}
          >
            {t('songs.switchToBypass')}
          </Button>
        </div>
      )}

      {!liveRig.isNativeAvailable && (
        <p className={styles.webNote}>
          {t('songs.nativePlayThroughNote')}
        </p>
      )}

      <div className={styles.list} role="list" aria-label={t('songs.playThroughRigsAria')}>
        {showBypass && (
          <div
            role="listitem"
            className={`${styles.rowShell} ${liveRig.isBypass ? styles.rowActive : ''}`}
          >
            <button
              type="button"
              aria-pressed={liveRig.isBypass}
              className={styles.rowMainBtn}
              onClick={() => {
                setGlobalRigEnabled(false);
                void liveRig.selectBypass();
                handleClose();
              }}
            >
              <span className={`material-symbols-outlined ${styles.rowIcon}`} aria-hidden="true">
                hearing
              </span>
              <span className={styles.rowCopy}>
                <span className={styles.rowTitleLine}>
                  <span className={styles.rowTitle}>{t('songs.bypassLabel')}</span>
                  {liveRig.isBypass && <Badge tone="neutral">{t('common.active')}</Badge>}
                </span>
                <span className={styles.rowSub}>
                  {t('songs.directInput')}
                </span>
              </span>
              {liveRig.isBypass && (
                <span className={`material-symbols-outlined ${styles.checkIcon}`} aria-hidden="true">
                  check
                </span>
              )}
            </button>
          </div>
        )}

        {filteredRigs.map((rig) => {
          const isSelected = liveRig.selectedRigId === rig.id;
          const isPreviewing = activePreviewRigId === rig.id;
          return (
            <div
              key={rig.id}
              role="listitem"
              className={`${styles.rowShell} ${isSelected ? styles.rowActive : ''}`}
            >
              <button
                type="button"
                aria-pressed={isSelected}
                title={rig.name}
                className={styles.rowMainBtn}
                onClick={() => {
                  stopPreview();
                  selectRigPreset(rig.id);
                  setGlobalRigEnabled(true);
                  void liveRig.selectRig(rig).then((outcome) => {
                    if (outcome === 'live' || outcome === 'web') {
                      handleClose();
                    }
                  });
                }}
              >
                <span className={`material-symbols-outlined ${styles.rowIcon}`} aria-hidden="true">
                  speaker
                </span>
                <span className={styles.rowCopy}>
                  <span className={styles.rowTitleLine}>
                    <span className={styles.rowTitle}>{rig.name}</span>
                    {!rig.isFactory && <Badge tone="accent">{t('songs.customBadge')}</Badge>}
                    {isSelected && liveRig.isLive && (
                      <Badge tone="success" className="mono-tabular">
                        {liveRig.latencyMs !== null
                          ? t('songs.liveWithLatency', { ms: liveRig.latencyMs.toFixed(1) })
                          : t('songs.liveBadge')}
                      </Badge>
                    )}
                    {isSelected && liveRig.isConnecting && (
                      <Badge tone="info">{t('ui.starting')}</Badge>
                    )}
                  </span>
                  <span className={styles.rowSub}>{summarizeRigTone(rig)}</span>
                </span>
                {isSelected && (
                  <span
                    className={`material-symbols-outlined ${styles.checkIcon}`}
                    aria-hidden="true"
                  >
                    check
                  </span>
                )}
              </button>

              <button
                type="button"
                className={`${styles.previewBtn} ${isPreviewing ? styles.previewBtnActive : ''}`}
                aria-label={
                  isPreviewing
                    ? t('songs.stopPreviewRig', { name: rig.name })
                    : t('songs.previewRig', { name: rig.name })
                }
                title={t('songs.auditionRigTitle')}
                onClick={() => handlePreviewRig(rig)}
              >
                {isPreviewing ? (
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                    <rect x="6" y="6" width="12" height="12" rx="1.5" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                    <path d="M8 5.14v13.72a1 1 0 0 0 1.53.85l10.6-6.86a1 1 0 0 0 0-1.7L9.53 4.29A1 1 0 0 0 8 5.14Z" />
                  </svg>
                )}
              </button>
            </div>
          );
        })}

        {!showBypass && filteredRigs.length === 0 && (
          <p className={styles.emptySearch}>
            {t('songs.noMatchingRigs', { query: query.trim() })}
          </p>
        )}
      </div>

      {isPhone && (
        <div className={styles.footerRow}>
          <Button variant="secondary" size="sm" icon="tune" onClick={handleOpenRigBuilder}>
            {t('songs.createOrEditRigs')}
          </Button>
        </div>
      )}
    </div>
  );

  if (isPhone) {
    return (
      <MobileActionSheet open={open} onClose={handleClose} title={t('songs.playThroughRigTitle')}>
        {pickerBody}
      </MobileActionSheet>
    );
  }

  return (
    <ModalDialog
      open={open}
      onClose={handleClose}
      title={t('songs.playThroughRigTitle')}
      scrollMode="inner"
      dialogClassName={styles.pickerDialog}
      footer={
        <>
          <Button variant="secondary" icon="tune" onClick={handleOpenRigBuilder}>
            {t('songs.openRigBuilder')}
          </Button>
          <Button variant="primary" onClick={handleClose}>
            {t('songs.done')}
          </Button>
        </>
      }
    >
      {pickerBody}
    </ModalDialog>
  );
}
