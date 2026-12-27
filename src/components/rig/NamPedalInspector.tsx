import { useCallback, useEffect, useRef, useState } from 'react';
import {
  listNamProfiles,
  saveUploadedNamFile,
} from '../../audio/namLibraryDb';
import type { NamProfileMetadata } from '../../domain/namBuiltins';
import {
  updateNamPedalProfile,
  type NamQualityTier,
  type PedalboardConfig,
  type PedalInstance,
} from '../../domain/pedalboard';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { useRadioGroupKeyboard } from '../../hooks/useRadioGroupKeyboard';
import { useI18n } from '../../i18n/useI18n';
import { SYNC_RIG_ASSETS_UPDATED_EVENT } from '../../sync/rigAssetSync';
import { Button, SegmentedControl } from '../ui/Primitives';
import styles from '../tabs/PedalboardModal.module.css';

interface NamPedalInspectorProps {
  board: PedalboardConfig;
  pedal: PedalInstance;
  onChangeBoard: (next: PedalboardConfig) => void;
}

/**
 * Capture picker, loudness normalization toggle, upload control, and CPU load notice
 * rendered inside `RigBlockInspector` for any `type: 'nam'` pedal block.
 */
export function NamPedalInspector({
  board,
  pedal,
  onChangeBoard,
}: NamPedalInspectorProps) {
  const { t } = useI18n();
  const radioNav = useRadioGroupKeyboard();
  const [profiles, setProfiles] = useState<NamProfileMetadata[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const reloadProfiles = useCallback(async () => {
    const next = await listNamProfiles();
    setProfiles(next);
  }, []);

  useEffect(() => {
    let active = true;
    void listNamProfiles().then((next) => {
      if (active) setProfiles(next);
    });
    const onAssetsUpdated = () => {
      void reloadProfiles();
    };
    window.addEventListener(SYNC_RIG_ASSETS_UPDATED_EVENT, onAssetsUpdated);
    return () => {
      active = false;
      window.removeEventListener(SYNC_RIG_ASSETS_UPDATED_EVENT, onAssetsUpdated);
    };
  }, [reloadProfiles]);

  const handleUpload = async (file: File | null) => {
    if (!file) return;
    setUploadError(null);
    try {
      const meta = await saveUploadedNamFile(file);
      const next = await listNamProfiles();
      setProfiles(next);
      onChangeBoard(
        updateNamPedalProfile(board, pedal.id, {
          profileId: meta.id,
          profileName: meta.name,
          tone3000: null,
        }),
      );
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : String(err));
    }
  };

  // Show custom / TONE3000 captures first so pedal captures are easy to find.
  const orderedProfiles = [
    ...profiles.filter((p) => !p.isBuiltIn),
    ...profiles.filter((p) => p.isBuiltIn),
  ];
  const hasChecked = orderedProfiles.some((p) => p.id === pedal.namProfileId);
  const normalizeOn = pedal.namNormalize !== false;
  const qualityTier: NamQualityTier = pedal.namQualityTier ?? 'full';
  const showQualityControl = getRuntimeCapabilities().isDesktopApp;

  const activeNamCount =
    (board.nam.enabled && board.nam.activeProfileId ? 1 : 0) +
    board.pedals.filter((p) => p.type === 'nam' && p.enabled && p.namProfileId).length;

  return (
    <div style={{ marginTop: '0.75rem' }}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".nam,.json"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0] ?? null;
          e.target.value = '';
          void handleUpload(file);
        }}
      />

      <div className={styles.namHeaderRow}>
        <div className={styles.toolbarGroup}>
          <button
            type="button"
            role="switch"
            aria-checked={normalizeOn}
            className={`${styles.switchChip} ${normalizeOn ? styles.switchChipOn : ''}`}
            onClick={() =>
              onChangeBoard(
                updateNamPedalProfile(board, pedal.id, { normalize: !normalizeOn }),
              )
            }
          >
            <span className={styles.switchTrack} aria-hidden="true">
              <span className={styles.switchThumb} />
            </span>
            <span>{t('nam.normalizeLoudness')}</span>
          </button>

          {showQualityControl && (
            <SegmentedControl<NamQualityTier>
              ariaLabel={t('nam.qualityTierAria')}
              value={qualityTier}
              onChange={(nextTier) =>
                onChangeBoard(
                  updateNamPedalProfile(board, pedal.id, { qualityTier: nextTier }),
                )
              }
              options={[
                { value: 'full', label: t('nam.qualityFull') },
                { value: 'balanced', label: t('nam.qualityBalanced') },
                { value: 'lite', label: t('nam.qualityLite') },
              ]}
            />
          )}
        </div>

        <div className={styles.toolbarGroup}>
          <Button
            variant="primary"
            size="sm"
            icon="upload_file"
            title={t('rig.namPedalPickHint')}
            onClick={() => fileInputRef.current?.click()}
          >
            {t('nam.loadCustomBtn')}
          </Button>
        </div>
      </div>

      {activeNamCount >= 3 && (
        <p className={styles.namHint}>
          {t('rig.namPedalCpuHint', { count: activeNamCount })}
        </p>
      )}

      {uploadError && (
        <p className={styles.namHint} role="alert" style={{ color: 'var(--danger-fg, #dc2626)' }}>
          {uploadError}
        </p>
      )}

      <div
        className={styles.namProfileList}
        role="radiogroup"
        aria-label={t('nam.capturesAria')}
        onKeyDown={radioNav.onKeyDown}
      >
        {orderedProfiles.map((profile, idx) => {
          const isSelected = pedal.namProfileId === profile.id;
          return (
            <div
              key={profile.id}
              className={`${styles.namProfileItem} ${isSelected ? styles.namProfileSelected : ''}`}
            >
              <button
                type="button"
                role="radio"
                tabIndex={radioNav.getTabIndex(isSelected, idx, hasChecked)}
                aria-checked={isSelected}
                className={styles.namProfileBtn}
                onClick={() =>
                  onChangeBoard(
                    updateNamPedalProfile(board, pedal.id, {
                      profileId: profile.id,
                      profileName: profile.name,
                      tone3000: profile.tone3000 ?? null,
                    }),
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
                  {profile.isBuiltIn ? t('rig.namPedalBundledGroup') : t('rig.namPedalSavedGroup')}
                  {profile.toneType ? ` · ${profile.toneType}` : ` · ${t('nam.customType')}`}
                </span>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
