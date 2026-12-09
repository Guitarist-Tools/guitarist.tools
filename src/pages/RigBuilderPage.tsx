import { useEffect, useMemo, useRef, useState } from 'react';
import {
  clonePedalboardConfig,
  formatChainSummary,
  getRigVoicing,
  type SavedRigPreset,
} from '../domain/pedalboard';
import { TabPlaybackEngine } from '../audio/guitarSynth';
import { useI18n } from '../i18n/useI18n';
import { usePractice } from '../state/store';
import { useWorkspaceMode } from '../state/useWorkspaceMode';
import { RigBoardView } from '../components/rig/RigBoardView';
import { LiveInputPanel } from '../components/rig/LiveInputPanel';
import { Badge, Button, Card, ModalDialog } from '../components/ui/Primitives';
import { showAppToast } from '../components/ui/AppToast';
import styles from '../components/rig/RigBuilder.module.css';

export default function RigBuilderPage() {
  const { t } = useI18n();
  const { data, setPedalboard, selectRigPreset, saveRigPreset, deleteRigPreset } = usePractice();
  const mode = useWorkspaceMode();
  const engineRef = useRef<TabPlaybackEngine | null>(null);
  const [namStatus, setNamStatus] = useState<{
    state: 'idle' | 'loading' | 'ready' | 'error';
    message?: string;
  }>({ state: 'idle' });

  const activeInstrument = mode.state.instrument;
  const boardVoicing = getRigVoicing(data.pedalboard);
  const isBassBoard = boardVoicing === 'bass';

  const { guitarRigs, bassRigs } = useMemo(() => {
    const guitar: SavedRigPreset[] = [];
    const bass: SavedRigPreset[] = [];
    for (const rig of data.savedRigs) {
      if (getRigVoicing(rig) === 'bass') bass.push(rig);
      else guitar.push(rig);
    }
    return { guitarRigs: guitar, bassRigs: bass };
  }, [data.savedRigs]);

  const orderedRigGroups = useMemo(
    () =>
      activeInstrument === 'bass'
        ? [
            { key: 'bass', label: t('rig.bassRigs'), rigs: bassRigs },
            { key: 'guitar', label: t('rig.guitarRigs'), rigs: guitarRigs },
          ]
        : [
            { key: 'guitar', label: t('rig.guitarRigs'), rigs: guitarRigs },
            { key: 'bass', label: t('rig.bassRigs'), rigs: bassRigs },
          ],
    [activeInstrument, bassRigs, guitarRigs, t],
  );

  const activeSavedRig = data.savedRigs.find((r) => r.id === data.activeRigId) ?? data.savedRigs[0] ?? null;
  const activeSavedRigId = activeSavedRig?.id ?? null;
  const activeRigVoicing = activeSavedRig ? getRigVoicing(activeSavedRig) : activeInstrument;
  const canDeleteActiveRig =
    Boolean(activeSavedRig) &&
    (activeRigVoicing === 'bass' ? bassRigs.length > 1 : guitarRigs.length > 1);
  const [trackedRigId, setTrackedRigId] = useState<string | null>(activeSavedRigId);
  const [rigNameDraft, setRigNameDraft] = useState(activeSavedRig?.name ?? 'My Custom Rig');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  if (trackedRigId !== activeSavedRigId) {
    setTrackedRigId(activeSavedRigId);
    setRigNameDraft(activeSavedRig?.name ?? 'My Custom Rig');
  }

  useEffect(() => {
    const engine = new TabPlaybackEngine();
    engine.onNamStatus = setNamStatus;
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.configure({
      bars: [],
      baseBpm: 120,
      speedRatio: 1.0,
      pedalboard: data.pedalboard,
      volume: 0.85,
      loopEnabled: false,
      loopRange: null,
    });
  }, [data.pedalboard]);

  const handleSelectRig = (rigId: string) => {
    selectRigPreset(rigId);
    const chosen = data.savedRigs.find((r) => r.id === rigId);
    if (chosen) setRigNameDraft(chosen.name);
  };

  const handleSaveCurrent = () => {
    const trimmed = rigNameDraft.trim() || 'Untitled Rig';
    const targetId = activeSavedRig?.id ?? `rig-${Date.now().toString(36)}`;
    const voicing = getRigVoicing(data.pedalboard);
    const next: SavedRigPreset = {
      id: targetId,
      name: trimmed,
      tagline: formatChainSummary(data.pedalboard),
      isFactory: activeSavedRig?.isFactory,
      voicing,
      board: { ...clonePedalboardConfig(data.pedalboard), voicing },
      updatedAt: new Date().toISOString(),
    };
    saveRigPreset(next);
    showAppToast({
      tone: 'success',
      message: `Saved "${trimmed}" — available across Tab Builder and Tab Player.`,
    });
  };

  const handleSaveAsNew = () => {
    const baseName = rigNameDraft.trim() || 'Custom Rig';
    const existingNames = new Set(data.savedRigs.map((r) => r.name.trim().toLowerCase()));
    let uniqueName = baseName;
    if (existingNames.has(uniqueName.toLowerCase())) {
      const copyBase = baseName.replace(/\s+Copy(\s+\d+)?$/i, '');
      uniqueName = `${copyBase} Copy`;
      let suffix = 2;
      while (existingNames.has(uniqueName.toLowerCase())) {
        uniqueName = `${copyBase} Copy ${suffix}`;
        suffix += 1;
      }
    }
    const voicing = getRigVoicing(data.pedalboard);
    const next: SavedRigPreset = {
      id: `rig-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: uniqueName,
      tagline: formatChainSummary(data.pedalboard),
      isFactory: false,
      voicing,
      board: { ...clonePedalboardConfig(data.pedalboard), voicing },
      updatedAt: new Date().toISOString(),
    };
    saveRigPreset(next);
    setRigNameDraft(uniqueName);
    showAppToast({ tone: 'success', message: `Created new rig "${uniqueName}".` });
  };

  const handleConfirmDelete = () => {
    if (!activeSavedRig || !canDeleteActiveRig) return;
    const deletedName = activeSavedRig.name;
    const sameVoicingRemaining = data.savedRigs.filter(
      (r) => r.id !== activeSavedRig.id && getRigVoicing(r) === activeRigVoicing,
    );
    deleteRigPreset(activeSavedRig.id);
    if (sameVoicingRemaining[0]) {
      selectRigPreset(sameVoicingRemaining[0].id);
      setRigNameDraft(sameVoicingRemaining[0].name);
    }
    setConfirmDeleteOpen(false);
    showAppToast({ tone: 'info', message: `Deleted rig "${deletedName}".` });
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.kicker}>{t('rig.kicker')}</span>
          <h1 className={styles.title}>{t('rig.title')}</h1>
          <p className={styles.subtitle}>{t('rig.subtitle')}</p>
        </div>

        <div className={styles.headerActions}>
          <Badge
            className={styles.namStatusBadge}
            title={namStatus.message}
            tone={
              namStatus.state === 'ready'
                ? 'success'
                : namStatus.state === 'error'
                  ? 'danger'
                  : namStatus.state === 'loading'
                    ? 'accent'
                    : 'neutral'
            }
          >
            {namStatus.state === 'ready'
              ? t('rig.namActive')
              : namStatus.state === 'loading'
                ? t('common.loading')
                : namStatus.state === 'error'
                  ? 'NAM Error'
                  : t('rig.namReady')}
          </Badge>
          {isBassBoard ? (
            <Button
              variant="primary"
              size="sm"
              icon="graphic_eq"
              onClick={() => engineRef.current?.auditionBassGroove()}
            >
              {t('rig.auditionBass')}
            </Button>
          ) : (
            <>
              <Button
                variant="secondary"
                size="sm"
                icon="music_note"
                onClick={() => engineRef.current?.auditionCleanChord()}
              >
                {t('rig.auditionChord')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                icon="electric_bolt"
                onClick={() => engineRef.current?.auditionMetalRiff()}
              >
                {t('rig.auditionRiff')}
              </Button>
            </>
          )}
        </div>
      </header>

      <LiveInputPanel board={data.pedalboard} />

      <Card>
        <div className={styles.presetBar}>
          <div className={styles.presetFields}>
            <label className={styles.fieldCol}>
              <span>{t('rig.presets')} ({data.savedRigs.length})</span>
              <select
                value={activeSavedRig?.id ?? ''}
                onChange={(e) => handleSelectRig(e.target.value)}
              >
                {orderedRigGroups.map((group) =>
                  group.rigs.length > 0 ? (
                    <optgroup key={group.key} label={group.label}>
                      {group.rigs.map((rig) => (
                        <option key={rig.id} value={rig.id}>
                          {rig.name}
                        </option>
                      ))}
                    </optgroup>
                  ) : null,
                )}
              </select>
            </label>

            <label className={styles.fieldCol} style={{ flex: 1, minInlineSize: '12rem' }}>
              <span>{t('rig.rigName')}</span>
              <input
                type="text"
                value={rigNameDraft}
                placeholder="e.g. Thrash Rhythm 5150, Texas Blues…"
                onChange={(e) => setRigNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSaveCurrent();
                  }
                }}
              />
            </label>
          </div>

          <div className={styles.presetActions}>
            <Button variant="primary" size="sm" icon="save" onClick={handleSaveCurrent}>
              {t('rig.saveRig')}
            </Button>
            <Button variant="secondary" size="sm" icon="content_copy" onClick={handleSaveAsNew}>
              {t('rig.saveAsNew')}
            </Button>
            <Button
              variant="danger"
              size="sm"
              icon="delete"
              disabled={!canDeleteActiveRig}
              onClick={() => setConfirmDeleteOpen(true)}
            >
              {t('common.delete')}
            </Button>
          </div>
        </div>
      </Card>

      <RigBoardView
        board={data.pedalboard}
        namStatus={namStatus}
        onChangeBoard={setPedalboard}
      />

      <ModalDialog
        open={confirmDeleteOpen}
        title={t('rig.deleteModalTitle')}
        onClose={() => setConfirmDeleteOpen(false)}
        footer={
          <>
            <Button variant="danger" onClick={handleConfirmDelete}>
              {t('rig.deleteRig')}
            </Button>
            <Button variant="secondary" autoFocus onClick={() => setConfirmDeleteOpen(false)}>
              {t('common.cancel')}
            </Button>
          </>
        }
      >
        <p className={styles.subtitle}>
          Remove <strong>{activeSavedRig?.name}</strong> from your saved rigs?
        </p>
      </ModalDialog>
    </div>
  );
}
