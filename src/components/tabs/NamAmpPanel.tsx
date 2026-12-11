import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { selectNamProfile, type PedalboardConfig } from '../../domain/pedalboard';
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
import type { T3kFormatFilter } from '../../audio/tone3000Client';
import type { RigAuditionControls } from '../../audio/guitarSynth';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { useI18n } from '../../i18n/useI18n';
import { SYNC_RIG_ASSETS_UPDATED_EVENT } from '../../sync/rigAssetSync';
import { Badge, Button, ModalDialog } from '../ui/Primitives';
import { RotaryKnob } from '../rig/RotaryKnob';
import { Tone3000Modal } from './Tone3000Modal';
import styles from './PedalboardModal.module.css';

type PendingAssetDelete =
  | { kind: 'nam'; profile: NamProfileMetadata }
  | { kind: 'ir'; ir: StoredIrMeta };

interface NamAmpPanelProps {
  board: PedalboardConfig;
  engineStatus: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string };
  activeSection?: 'amp' | 'cab' | 'all';
  defaultTone3000Format?: T3kFormatFilter;
  auditionControls?: RigAuditionControls;
  onChangeBoard: (next: PedalboardConfig) => void;
}

/** Exclusive Neural Amp Modeler (NAM WASM) amp head & real `.wav` Speaker Cabinet IR configurator. */
export function NamAmpPanel({
  board,
  engineStatus,
  activeSection = 'all',
  defaultTone3000Format = 'nam',
  auditionControls,
  onChangeBoard,
}: NamAmpPanelProps) {
  const { t } = useI18n();
  const { isTone3000Available } = getRuntimeCapabilities();
  const { nam } = board;
  const [profiles, setProfiles] = useState<NamProfileMetadata[]>([]);
  const [irs, setIrs] = useState<StoredIrMeta[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingAssetDelete | null>(null);
  const [isDeletingAsset, setIsDeletingAsset] = useState(false);
  const [t3kModal, setT3kModal] = useState<{ open: boolean; format: T3kFormatFilter }>({
    open: false,
    format: 'nam',
  });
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

  const savedNamIds = useMemo(() => new Set(profiles.map((p) => p.id)), [profiles]);
  const savedIrIds = useMemo(() => new Set(irs.map((ir) => ir.id)), [irs]);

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
        aria-label="Load custom NAM amp model file"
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
        aria-label="Load custom speaker cabinet IR WAV file"
        onChange={(e) => {
          void handleUploadIr(e.target.files?.[0] ?? null);
          e.target.value = '';
        }}
      />

      {showAmp && (
        <>
          <div className={styles.namHeaderRow}>
            <div className={styles.toolbarGroup}>
              <span className={styles.sectionLabel}>Neural Amp Modeler (NAM)</span>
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
                  ? 'NAM Active'
                  : engineStatus.state === 'loading'
                    ? 'Loading…'
                    : engineStatus.state === 'error'
                      ? 'NAM Error'
                      : 'NAM Ready'}
              </Badge>
              {activeMeta && <Badge tone="neutral">{activeMeta.architecture}</Badge>}
            </div>

            <div className={styles.toolbarGroup}>
              {isTone3000Available && (
                <Button
                  variant="secondary"
                  size="sm"
                  icon="cloud_download"
                  aria-label="Browse TONE3000 library"
                  onClick={() => setT3kModal({ open: true, format: defaultTone3000Format })}
                >
                  TONE3000…
                </Button>
              )}
              <Button variant="primary" size="sm" icon="upload_file" onClick={() => namInputRef.current?.click()}>
                Load Custom .nam
              </Button>
            </div>
          </div>

          <p className={styles.namHint}>
            48 kHz dry DI feeding <code>NeuralAmpModelerCore</code> WASM &amp; cabinet IRs.
            {isTone3000Available ? (
              <>
                {' '}
                Browse captures via <strong>TONE3000…</strong> or import files from{' '}
                <a href="https://www.tone3000.com/" target="_blank" rel="noreferrer" className={styles.namLink}>
                  TONE3000
                </a>{' '}
                /{' '}
                <a href="https://tonehunt.org/" target="_blank" rel="noreferrer" className={styles.namLink}>
                  ToneHunt
                </a>
                .
              </>
            ) : (
              ' Import local .nam files or sync saved rigs from your computer.'
            )}
          </p>

          <div className={styles.namControlsWell}>
            <div className={styles.namKnobBank}>
              <RotaryKnob
                label="Input"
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
                label="Noise Gate"
                value={nam.gateThresholdDb}
                min={-80}
                max={-20}
                step={2}
                defaultValue={-60}
                displayValue={nam.gateThresholdDb <= -79 ? 'Off' : `${nam.gateThresholdDb} dB`}
                onChange={(gateThresholdDb) => updateNam({ gateThresholdDb })}
              />
              <RotaryKnob
                label="Output"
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
                    ['bass', 'Bass'],
                    ['mid', 'Mid'],
                    ['treble', 'Treble'],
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
                <span>Normalize Loudness</span>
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
                <span>Post-NAM EQ</span>
              </button>
            </div>
          </div>

          <div className={styles.namProfileList} role="radiogroup" aria-label="Neural Amp Modeler amp captures">
            {profiles.map((profile) => {
              const isSelected = nam.activeProfileId === profile.id;
              return (
                <div
                  key={profile.id}
                  className={`${styles.namProfileItem} ${isSelected ? styles.namProfileSelected : ''}`}
                >
                  <button
                    type="button"
                    role="radio"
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
                      {profile.toneType ? `${profile.toneType}` : 'custom'}
                      {profile.character ? ` · ${profile.character}` : ''}
                    </span>
                  </button>
                  {!profile.isBuiltIn && (
                    <button
                      type="button"
                      className={styles.iconBtn}
                      onClick={() => setPendingDelete({ kind: 'nam', profile })}
                      aria-label={`Delete ${profile.name}`}
                      title="Remove saved .nam capture"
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
              <span className={styles.sectionLabel}>Speaker Cabinet IR (.wav)</span>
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
                <span>{nam.cabEnabled ? 'Cab IR On' : 'Bypassed (Full-Rig .nam)'}</span>
              </button>
            </div>
            <div className={styles.toolbarGroup}>
              {!showAmp && isTone3000Available && (
                <Button
                  variant="secondary"
                  size="sm"
                  icon="cloud_download"
                  aria-label="Browse TONE3000 library"
                  onClick={() => setT3kModal({ open: true, format: defaultTone3000Format })}
                >
                  TONE3000…
                </Button>
              )}
              <Button variant="secondary" size="sm" icon="speaker" onClick={() => irInputRef.current?.click()}>
                Load Custom .wav IR
              </Button>
            </div>
          </div>

          {nam.cabEnabled ? (
            <div className={styles.irCardGrid} role="radiogroup" aria-label="Speaker cabinet impulse responses">
              {irs.map((ir) => {
                const active = nam.activeIrId === ir.id;
                return (
                  <div
                    key={ir.id}
                    className={`${styles.namProfileItem} ${active ? styles.namProfileSelected : ''}`}
                  >
                    <button
                      type="button"
                      role="radio"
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
                        aria-label={`Delete IR ${ir.name}`}
                        title="Remove saved IR"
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
              <span>
                Speaker cabinet convolution is bypassed — ideal for Full-Rig (Amp+Cab) <code>.nam</code> captures.
              </span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => updateNam({ cabEnabled: true })}
              >
                Enable Cab IR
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

      {isTone3000Available && (
        <Tone3000Modal
          open={t3kModal.open}
          initialFormat={t3kModal.format}
          board={board}
          engineStatus={engineStatus}
          savedNamIds={savedNamIds}
          savedIrIds={savedIrIds}
          auditionControls={auditionControls}
          onChangeBoard={onChangeBoard}
          onLibraryChanged={reloadLibrary}
          onClose={() => setT3kModal((cur) => ({ ...cur, open: false }))}
        />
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
          {t('rig.deleteConfirmLead')}{' '}
          <strong>
            {pendingDelete?.kind === 'nam'
              ? pendingDelete.profile.name
              : pendingDelete?.ir.name}
          </strong>
          ? {t('rig.deleteConfirmWarning')}
        </p>
      </ModalDialog>
    </div>
  );
}
