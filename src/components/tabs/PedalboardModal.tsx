import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  clonePedalboardConfig,
  formatChainSummary,
  type PedalboardConfig,
  type SavedRigPreset,
} from '../../domain/pedalboard';
import type { RigAuditionControls } from '../../audio/guitarSynth';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import {
  clearPendingT3kModalResume,
  peekPendingT3kModalResume,
  type PendingT3kModalResume,
} from '../../audio/tone3000WebOAuth';
import { useI18n } from '../../i18n/useI18n';
import { useNavigationGuard } from '../../state/navigationGuard';
import { usePractice } from '../../state/store';
import { RigBoardView } from '../rig/RigBoardView';
import { Button, ModalDialog } from '../ui/Primitives';
import { Tone3000Modal } from './Tone3000Modal';
import rigStyles from '../rig/RigBuilder.module.css';

interface PedalboardModalProps {
  open: boolean;
  board: PedalboardConfig;
  namStatus: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string };
  auditionControls?: RigAuditionControls;
  onChange: (next: PedalboardConfig) => void;
  onAuditionClean: () => void;
  onAuditionRiff: () => void;
  onClose: () => void;
}

/**
 * In-place Guitar Rig configurator modal sharing the full dual-rail tactile Stompbox + NAM Rig Builder UI.
 * Supports switching saved rigs, quick-saving a custom preset, auditioning riffs, or jumping to Studio -> Rig Builder.
 */
export function PedalboardModal({
  open,
  board,
  namStatus,
  auditionControls,
  onChange,
  onAuditionClean,
  onAuditionRiff,
  onClose,
}: PedalboardModalProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { guardAction } = useNavigationGuard();
  const { data, selectRigPreset, saveRigPreset } = usePractice();
  const { isTone3000Available } = getRuntimeCapabilities();
  const [newRigName, setNewRigName] = useState('');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [pendingT3kResume, setPendingT3kResume] = useState<PendingT3kModalResume | null>(() =>
    isTone3000Available ? peekPendingT3kModalResume() : null,
  );
  const [t3kOpen, setT3kOpen] = useState(() => pendingT3kResume !== null);

  useEffect(() => {
    if (open && pendingT3kResume) {
      clearPendingT3kModalResume();
    }
  }, [open, pendingT3kResume]);

  const resolvedAuditionControls = useMemo<RigAuditionControls>(
    () =>
      auditionControls ?? {
        prepare: () => {},
        play: (sample) => {
          if (sample === 'chord') onAuditionClean();
          else onAuditionRiff();
        },
        stop: () => {},
      },
    [auditionControls, onAuditionClean, onAuditionRiff],
  );

  const handleQuickSave = () => {
    const trimmed = newRigName.trim();
    if (!trimmed) return;
    const preset: SavedRigPreset = {
      id: `rig-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      tagline: formatChainSummary(board),
      isFactory: false,
      board: clonePedalboardConfig(board),
      updatedAt: new Date().toISOString(),
    };
    saveRigPreset(preset);
    setNewRigName('');
    setSavedNotice(t('ui.savedRig', { name: trimmed }));
  };

  const handleClose = () => {
    setT3kOpen(false);
    onClose();
  };

  const handleOpenRigBuilder = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    handleClose();
    guardAction(() => navigate('/rig-builder'));
  };

  return (
    <ModalDialog
      open={open}
      title={t('pedalboard.modalTitle')}
      size="xl"
      onClose={handleClose}
      footer={
        <>
          <Link
            to="/rig-builder"
            onClick={handleOpenRigBuilder}
            style={{
              marginInlineEnd: 'auto',
              display: 'inline-flex',
              alignItems: 'center',
              minBlockSize: 'max(1.875rem, var(--target-size))',
              fontSize: 'var(--text-xs)',
              color: 'var(--accent-primary)',
              fontWeight: 500,
            }}
          >
            {t('pedalboard.openFullBuilder')}
          </Link>
          <Button variant="secondary" size="md" icon="music_note" onClick={onAuditionClean}>
            {t('pedalboard.testChord')}
          </Button>
          <Button variant="secondary" size="md" icon="electric_bolt" onClick={onAuditionRiff}>
            {t('pedalboard.testRiff')}
          </Button>
          <Button variant="primary" size="md" onClick={handleClose}>
            {t('songs.done')}
          </Button>
        </>
      }
    >
      <div className={rigStyles.page}>
        <div className={rigStyles.presetBar}>
          <div className={rigStyles.presetRow}>
            <div className={rigStyles.presetFields}>
              <label className={rigStyles.fieldCol}>
                <span>{t('pedalboard.loadSavedRig')}</span>
                <span className={rigStyles.selectWrap}>
                  <select
                    value={data.activeRigId ?? ''}
                    onChange={(e) => {
                      if (e.target.value) {
                        selectRigPreset(e.target.value);
                        setSavedNotice(null);
                      }
                    }}
                  >
                    {data.savedRigs.map((rig) => (
                      <option key={rig.id} value={rig.id}>
                        {rig.name}
                      </option>
                    ))}
                  </select>
                </span>
              </label>

              <label className={`${rigStyles.fieldCol} ${rigStyles.fieldColName}`}>
                <span>{t('pedalboard.saveAsNewPreset')}</span>
                <input
                  type="text"
                  value={newRigName}
                  placeholder={t('pedalboard.newPresetPlaceholder')}
                  onChange={(e) => setNewRigName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleQuickSave();
                    }
                  }}
                />
              </label>
            </div>

            <div className={rigStyles.presetActions}>
              {isTone3000Available && (
                <Button
                  variant="secondary"
                  size="sm"
                  icon="cloud_download"
                  aria-label={t('rig.browseTone')}
                  onClick={() => setT3kOpen(true)}
                >
                  TONE3000…
                </Button>
              )}
              <Button
                variant="secondary"
                size="sm"
                icon="save"
                disabled={!newRigName.trim()}
                onClick={handleQuickSave}
              >
                {t('pedalboard.savePreset')}
              </Button>
            </div>
          </div>
        </div>

        {savedNotice && (
          <p role="status" style={{ fontSize: 'var(--text-xs)', color: 'var(--status-success)' }}>
            {savedNotice}
          </p>
        )}

        <RigBoardView
          board={board}
          namStatus={namStatus}
          onChangeBoard={onChange}
        />

        {isTone3000Available && (
          <Tone3000Modal
            open={open && t3kOpen}
            initialFormat={pendingT3kResume?.format ?? 'nam'}
            initialResume={pendingT3kResume}
            board={board}
            engineStatus={namStatus}
            auditionControls={resolvedAuditionControls}
            onChangeBoard={onChange}
            onClose={() => {
              setPendingT3kResume(null);
              setT3kOpen(false);
            }}
          />
        )}
      </div>
    </ModalDialog>
  );
}
