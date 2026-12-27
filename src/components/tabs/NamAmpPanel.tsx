import { useCallback, useEffect, useRef, useState } from 'react';
import { selectNamProfile, type NamQualityTier, type PedalboardConfig } from '../../domain/pedalboard';
import { useRadioGroupKeyboard } from '../../hooks/useRadioGroupKeyboard';
import type { NamProfileMetadata } from '../../domain/namBuiltins';
import {
  deleteCabinetIr,
  deleteUploadedNamProfile,
  listCabinetIrs,
  listNamProfiles,
  saveUploadedCabinetIr,
  saveUploadedNamFile,
  type StoredIrMeta,
} from '../../audio/namLibraryDb';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { useI18n } from '../../i18n/useI18n';
import { SYNC_RIG_ASSETS_UPDATED_EVENT } from '../../sync/rigAssetSync';
import { Badge, Button, ModalDialog, SegmentedControl } from '../ui/Primitives';
import { RotaryKnob } from '../rig/RotaryKnob';
import styles from './PedalboardModal.module.css';

type PendingAssetDelete =
  | { kind: 'nam'; profile: NamProfileMetadata }
  | { kind: 'ir'; ir: StoredIrMeta };

interface NamAmpPanelProps {
  board: PedalboardConfig;
  engineStatus: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string };
  activeSection?: 'amp' | 'cab' | 'all';
  onChangeBoard: (next: PedalboardConfig) => void;
}

/** Exclusive Neural Amp Modeler (NAM WASM) amp head & real `.wav` Speaker Cabinet IR configurator. */
export function NamAmpPanel({
  board,
  engineStatus,
  activeSection = 'all',
  onChangeBoard,
}: NamAmpPanelProps) {
  const { t } = useI18n();
  const radioNav = useRadioGroupKeyboard();
  const { isTone3000Available, isDesktopApp } = getRuntimeCapabilities();
  const { nam } = board;
  const [profiles, setProfiles] = useState<NamProfileMetadata[]>([]);
  const [irs, setIrs] = useState<StoredIrMeta[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingAssetDelete | null>(null);
  const [isDeletingAsset, setIsDeletingAsset] = useState(false);
  const namInputRef = useRef<HTMLInputElement | null>(null);
  const irInputRef = useRef<HTMLInputElement | null>(null);

  const reloadLibrary = useCallback(async () => {
    const [nextProfiles, nextIrs] = await Promise.all([listNamProfiles(), listCabinetIrs()]);
    setProfiles(nextProfiles);
    setIrs(nextIrs);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([listNamProfiles(), listCabinetIrs()]).then(([nextProfiles, nextIrs]) => {
      if (!active) return;
      setProfiles(nextProfiles);
      setIrs(nextIrs);
    });
    const onAssetsUpdated = () => {
      void reloadLibrary();
    };
    window.addEventListener(SYNC_RIG_ASSETS_UPDATED_EVENT, onAssetsUpdated);
    return () => {
      active = false;
      window.removeEventListener(SYNC_RIG_ASSETS_UPDATED_EVENT, onAssetsUpdated);
    };
  }, [reloadLibrary]);

  const updateNam = (patch: Partial<PedalboardConfig['nam']>) => {
    onChangeBoard({ ...board, nam: { ...nam, ...patch } });
  };

  const handleUploadNam = async (file: File | null) => {
    if (!file) return;
    setUploadError(null);
    try {
      const meta = await saveUploadedNamFile(file);
      const updated = await listNamProfiles();
      setProfiles(updated);
      const isFullRig = meta.gearType === 'amp_cab' || meta.gearType === 'amp_pedal_cab';
      updateNam({
        enabled: true,
        activeProfileId: meta.id,
        activeProfileName: meta.name,
        modelTone3000: null,
        cabEnabled: isFullRig ? false : nam.cabEnabled,
      });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteNam = async (profile: NamProfileMetadata) => {
    setUploadError(null);
    try {
      await deleteUploadedNamProfile(profile.id);
      const updated = await listNamProfiles();
      setProfiles(updated);
      if (nam.activeProfileId === profile.id) {
        const fallback = updated[0] ?? null;
        updateNam({
          activeProfileId: fallback?.id ?? null,
          activeProfileName: fallback?.name ?? null,
          modelTone3000: fallback?.tone3000 ?? null,
        });
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUploadIr = async (file: File | null) => {
    if (!file) return;
    setUploadError(null);
    try {
      const saved = await saveUploadedCabinetIr(file);
      const updated = await listCabinetIrs();
      setIrs(updated);
      updateNam({
        cabEnabled: true,
        activeIrId: saved.id,
        activeIrName: saved.name,
        irTone3000: null,
      });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteIr = async (ir: StoredIrMeta) => {
    setUploadError(null);
    try {
      await deleteCabinetIr(ir.id);
      const updated = await listCabinetIrs();
      setIrs(updated);
      if (nam.activeIrId === ir.id) {
        const nextIr = updated[0] ?? null;
        updateNam({
          activeIrId: nextIr?.id ?? null,
          activeIrName: nextIr?.name ?? null,
          irTone3000: nextIr?.tone3000 ?? null,
        });
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleConfirmDeleteAsset = async () => {
    if (!pendingDelete || isDeletingAsset) return;
    setIsDeletingAsset(true);
    try {
      if (pendingDelete.kind === 'nam') {
        await handleDeleteNam(pendingDelete.profile);
      } else {
        await handleDeleteIr(pendingDelete.ir);
      }
      setPendingDelete(null);
    } finally {
      setIsDeletingAsset(false);
    }
  };

  const hasProfileChecked = profiles.some((p) => p.id === nam.activeProfileId);
  const hasIrChecked = irs.some((ir) => ir.id === nam.activeIrId);
  const activeMeta = profiles.find((p) => p.id === nam.activeProfileId) ?? null;
  const showAmp = activeSection === 'all' || activeSection === 'amp';
  const showCab = activeSection === 'all' || activeSection === 'cab';

  return (
    <div className={styles.namPanel}>
      <input
        ref={namInputRef}
        type="file"
        accept=".nam,application/json"
        className="sr-only"
        tabIndex={-1}
        aria-label={t('nam.loadModelInputAria')}
        onChange={(e) => {
          void handleUploadNam(e.target.files?.[0] ?? null);
          e.target.value = '';
        }}
      />
      <input
        ref={irInputRef}
        type="file"
        accept=".wav,audio/wav"
        className="sr-only"
        tabIndex={-1}
        aria-label={t('nam.loadIrInputAria')}
        onChange={(e) => {
          void handleUploadIr(e.target.files?.[0] ?? null);
          e.target.value = '';
        }}
      />

      {showAmp && (
        <>
          <div className={styles.namHeaderRow}>
            <div className={styles.toolbarGroup}>
              <span className={styles.sectionLabel}>{t('nam.sectionTitle')}</span>
              <Badge
                className={styles.namStatusBadge}
                title={engineStatus.message}
                tone={
                  engineStatus.state === 'ready'
                    ? 'success'
                    : engineStatus.state === 'error'
                      ? 'danger'
                      : 'info'
                }
              >
                {engineStatus.state === 'ready'
                  ? t('nam.statusActive')
                  : engineStatus.state === 'loading'
                    ? t('common.loading')
                    : engineStatus.state === 'error'
                      ? t('rig.namError')
                      : t('rig.namReady')}
              </Badge>
              {activeMeta && <Badge tone="neutral">{activeMeta.architecture}</Badge>}
            </div>

            <div className={styles.toolbarGroup}>
              <Button
                variant="primary"
                size="sm"
                icon="upload_file"
                title={
                  isTone3000Available
                    ? `${t('nam.hintEngine')} ${t('nam.hintDesktopPrefix')}TONE3000…${t('nam.hintDesktopMid')}TONE3000 / ToneHunt.`
                    : `${t('nam.hintEngine')} ${t('ui.syncRigs')}`
                }
                onClick={() => namInputRef.current?.click()}
              >
                {t('nam.loadCustomBtn')}
              </Button>
            </div>
          </div>

          <div className={styles.namControlsWell}>
            <div className={styles.namKnobBank}>
              <RotaryKnob
                label={t('nam.knobInput')}
                value={nam.inputDb}
                min={-20}
                max={20}
                step={1}
                defaultValue={0}
                bipolar
                displayValue={`${nam.inputDb > 0 ? `+${nam.inputDb}` : nam.inputDb} dB`}
                onChange={(inputDb) => updateNam({ inputDb })}
              />
              <RotaryKnob
                label={t('nam.knobNoiseGate')}
                value={nam.gateThresholdDb}
                min={-80}
                max={-20}
                step={2}
                defaultValue={-60}
                displayValue={nam.gateThresholdDb <= -79 ? t('common.off') : `${nam.gateThresholdDb} dB`}
                onChange={(gateThresholdDb) => updateNam({ gateThresholdDb })}
              />
              <RotaryKnob
                label={t('nam.knobOutput')}
                value={nam.outputDb}
                min={-20}
                max={20}
                step={1}
                defaultValue={0}
                bipolar
                displayValue={`${nam.outputDb > 0 ? `+${nam.outputDb}` : nam.outputDb} dB`}
                onChange={(outputDb) => updateNam({ outputDb })}
              />
              {nam.eqEnabled &&
                (
                  [
                    ['bass', t('nam.knobBass')],
                    ['mid', t('nam.knobMid')],
                    ['treble', t('nam.knobTreble')],
                  ] as const
                ).map(([key, label]) => (
                  <RotaryKnob
                    key={key}
                    label={label}
                    value={nam[key]}
                    min={0}
                    max={100}
                    step={2}
                    defaultValue={50}
                    onChange={(nextVal) => updateNam({ [key]: nextVal })}
                  />
                ))}
            </div>

            <div className={styles.namToggleRow}>
              <button
                type="button"
                role="switch"
                aria-checked={nam.normalize}
                className={`${styles.switchChip} ${nam.normalize ? styles.switchChipOn : ''}`}
                onClick={() => updateNam({ normalize: !nam.normalize })}
              >
                <span className={styles.switchTrack} aria-hidden="true">
                  <span className={styles.switchThumb} />
                </span>
                <span>{t('nam.normalizeLoudness')}</span>
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={nam.eqEnabled}
                className={`${styles.switchChip} ${nam.eqEnabled ? styles.switchChipOn : ''}`}
                onClick={() => updateNam({ eqEnabled: !nam.eqEnabled })}
              >
                <span className={styles.switchTrack} aria-hidden="true">
                  <span className={styles.switchThumb} />
                </span>
                <span>{t('nam.postNamEq')}</span>
              </button>

              {isDesktopApp && (
                <SegmentedControl<NamQualityTier>
                  ariaLabel={t('nam.qualityTierAria')}
                  value={nam.qualityTier ?? 'full'}
                  onChange={(qualityTier) => updateNam({ qualityTier })}
                  options={[
                    { value: 'full', label: t('nam.qualityFull') },
                    { value: 'balanced', label: t('nam.qualityBalanced') },
                    { value: 'lite', label: t('nam.qualityLite') },
                  ]}
                />
              )}
            </div>
          </div>

          <div
            className={styles.namProfileList}
            role="radiogroup"
            aria-label={t('nam.capturesAria')}
            onKeyDown={radioNav.onKeyDown}
          >
            {profiles.map((profile, idx) => {
              const isSelected = nam.activeProfileId === profile.id;
              return (
                <div
                  key={profile.id}
                  className={`${styles.namProfileItem} ${isSelected ? styles.namProfileSelected : ''}`}
                >
                  <button
                    type="button"
                    role="radio"
                    tabIndex={radioNav.getTabIndex(isSelected, idx, hasProfileChecked)}
                    aria-checked={isSelected}
                    className={styles.namProfileBtn}
                    onClick={() =>
                      onChangeBoard(
                        selectNamProfile(
                          board,
                          profile.id,
                          profile.name,
                          profile.defaultIrId,
                          profile.tone3000 ?? null,
                        ),
                      )
                    }
                  >
                    <span className={styles.namProfileTop}>
                      <span className={styles.namProfileName}>{profile.name}</span>
                      <span className={styles.namProfileTags}>
                        <span className={styles.namArchPill}>{profile.architecture}</span>
                        {profile.tone3000 && !profile.isBuiltIn && (
                          <span className={styles.namCloudPill}>T3K</span>
                        )}
                      </span>
                    </span>
                    <span className={styles.namProfileMeta}>
                      {profile.toneType ? `${profile.toneType}` : t('nam.customType')}
                      {profile.character ? ` · ${profile.character}` : ''}
                    </span>
                  </button>
                  {!profile.isBuiltIn && (
                    <button
                      type="button"
                      className={styles.iconBtn}
                      onClick={() => setPendingDelete({ kind: 'nam', profile })}
                      aria-label={t('nam.deleteProfileAria', { name: profile.name })}
                      title={t('nam.removeSavedNamTitle')}
                    >
                      ×
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {showCab && (
        <div className={showAmp ? styles.cabSection : styles.cabSectionStandalone}>
          <div className={styles.namHeaderRow}>
            <div className={styles.toolbarGroup}>
              <span className={styles.sectionLabel}>{t('nam.cabSectionTitle')}</span>
              <button
                type="button"
                role="switch"
                aria-checked={nam.cabEnabled}
                className={`${styles.switchChip} ${nam.cabEnabled ? styles.switchChipOn : ''}`}
                onClick={() => updateNam({ cabEnabled: !nam.cabEnabled })}
              >
                <span className={styles.switchTrack} aria-hidden="true">
                  <span className={styles.switchThumb} />
                </span>
                <span>{nam.cabEnabled ? t('nam.cabIrOn') : t('nam.cabBypassedFullRig')}</span>
              </button>
            </div>
            <div className={styles.toolbarGroup}>
              <Button variant="secondary" size="sm" icon="speaker" onClick={() => irInputRef.current?.click()}>
                {t('nam.loadCustomIrBtn')}
              </Button>
            </div>
          </div>

          {nam.cabEnabled ? (
            <div
              className={styles.irCardGrid}
              role="radiogroup"
              aria-label={t('nam.irsAria')}
              onKeyDown={radioNav.onKeyDown}
            >
              {irs.map((ir, idx) => {
                const active = nam.activeIrId === ir.id;
                return (
                  <div
                    key={ir.id}
                    className={`${styles.namProfileItem} ${active ? styles.namProfileSelected : ''}`}
                  >
                    <button
                      type="button"
                      role="radio"
                      tabIndex={radioNav.getTabIndex(active, idx, hasIrChecked)}
                      aria-checked={active}
                      className={styles.namProfileBtn}
                      onClick={() =>
                        updateNam({
                          cabEnabled: true,
                          activeIrId: ir.id,
                          activeIrName: ir.name,
                          irTone3000: ir.tone3000 ?? null,
                        })
                      }
                    >
                      <span className={styles.namProfileTop}>
                        <span className={styles.namProfileName}>{ir.name}</span>
                        {ir.tone3000 && !ir.isBuiltIn && (
                          <span className={styles.namCloudPill}>T3K</span>
                        )}
                      </span>
                      {ir.character && <span className={styles.namProfileMeta}>{ir.character}</span>}
                    </button>
                    {!ir.isBuiltIn && (
                      <button
                        type="button"
                        className={styles.iconBtn}
                        onClick={() => setPendingDelete({ kind: 'ir', ir })}
                        aria-label={t('nam.deleteIrAria', { name: ir.name })}
                        title={t('nam.removeSavedIrTitle')}
                      >
                        ×
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className={styles.cabBypassNotice}>
              <span>{t('ui.cabBypass')}</span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => updateNam({ cabEnabled: true })}
              >
                {t('nam.enableCabIr')}
              </Button>
            </div>
          )}
        </div>
      )}

      {(uploadError || (engineStatus.state === 'error' && engineStatus.message)) && (
        <div className={styles.namError} role="alert">
          {uploadError ?? engineStatus.message}
        </div>
      )}

      <ModalDialog
        open={pendingDelete !== null}
        title={
          pendingDelete?.kind === 'ir'
            ? t('rig.deleteIrModalTitle')
            : t('rig.deleteNamModalTitle')
        }
        onClose={() => setPendingDelete(null)}
        footer={
          <>
            <Button variant="secondary" autoFocus onClick={() => setPendingDelete(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              disabled={isDeletingAsset}
              onClick={() => void handleConfirmDeleteAsset()}
            >
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p className={styles.namHint}>
          {t('ui.deleteItem', {
            name: pendingDelete?.kind === 'nam' ? pendingDelete.profile.name : pendingDelete?.ir.name ?? '',
          })}{' '}
          {t('ui.deleteWarning')}
        </p>
      </ModalDialog>
    </div>
  );
}
