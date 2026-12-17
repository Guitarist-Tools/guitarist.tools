import { useCallback, useEffect, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import {
  formatStorageBytes,
  getDesktopStorageInfo,
  revealDesktopDataDir,
  setDesktopDataDir,
  type DesktopStorageInfo,
} from '../../state/desktopStorage';
import {
  cancelPendingPracticeAutosave,
  flushPracticeToDisk,
} from '../../state/practiceFlush';
import { usePractice } from '../../state/store';
import {
  cancelPendingTabLibraryPersist,
  flushTabLibraryToDisk,
  resetAndReloadTabLibraryFromDisk,
} from '../../state/tabLibraryDb';
import { clearSongsLibraryCache } from '../../tracks/songsLibraryCache';
import { Badge, Button, Card } from '../ui/Primitives';
import { useTabImport } from '../tabs/tabImportContext';
import styles from '../../pages/SettingsPage.module.css';

/**
 * Desktop-only portable data folder & storage inspector.
 * All practice logs, Tab Builder folders, audio preferences, and extracted stems live inside one
 * human-readable folder that can be backed up directly or pointed to iCloud / Dropbox / Documents.
 */
export function DesktopStorageCard() {
  const { t } = useI18n();
  const tabImport = useTabImport();
  const { reloadFromDesktopStorage } = usePractice();
  const [info, setInfo] = useState<DesktopStorageInfo | null>(null);
  const [customPath, setCustomPath] = useState('');
  const [migrateExisting, setMigrateExisting] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const refresh = useCallback(async () => {
    const next = await getDesktopStorageInfo();
    if (next) {
      setInfo(next);
      setCustomPath(next.dataDir);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void getDesktopStorageInfo()
      .then((next) => {
        if (!active || !next) return;
        setInfo(next);
        setCustomPath(next.dataDir);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleApplyFolder = async () => {
    if (!customPath.trim()) return;
    tabImport.reset();
    setBusy(true);
    setNotice(null);
    try {
      if (migrateExisting) {
        await Promise.all([
          flushPracticeToDisk().catch(() => {}),
          flushTabLibraryToDisk().catch(() => {}),
        ]);
      } else {
        cancelPendingPracticeAutosave();
        await cancelPendingTabLibraryPersist();
      }
      const updated = await setDesktopDataDir(customPath.trim(), migrateExisting);
      clearSongsLibraryCache();
      await Promise.all([
        reloadFromDesktopStorage(),
        resetAndReloadTabLibraryFromDisk(),
      ]);
      setInfo(updated);
      setCustomPath(updated.dataDir);
      setNotice({
        tone: 'success',
        text: migrateExisting
          ? t('settings.storage.copied', { path: updated.dataDir })
          : t('settings.storage.changed', { path: updated.dataDir }),
      });
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleResetDefault = async () => {
    tabImport.reset();
    setBusy(true);
    setNotice(null);
    try {
      cancelPendingPracticeAutosave();
      await cancelPendingTabLibraryPersist();
      const updated = await setDesktopDataDir(null, false);
      clearSongsLibraryCache();
      await Promise.all([
        reloadFromDesktopStorage(),
        resetAndReloadTabLibraryFromDisk(),
      ]);
      setInfo(updated);
      setCustomPath(updated.dataDir);
      setNotice({ tone: 'success', text: t('settings.storage.changed', { path: updated.dataDir }) });
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleReveal = async (subpath?: string) => {
    try {
      await revealDesktopDataDir(subpath);
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : String(err) });
    }
  };

  return (
    <Card className={styles.section}>
      <div className={styles.rowBetween}>
        <div>
          <h3 className={styles.sectionTitle}>{t('settings.storage.title')}</h3>
          <p className={styles.sectionSub}>{t('settings.storage.sub')}</p>
        </div>
        <div className={styles.btnGroup}>
          <Badge tone={info?.isCustomDir ? 'accent' : 'success'}>
            {info?.isCustomDir
              ? t('settings.storage.custom')
              : info?.isPortable ? t('settings.storage.portable') : t('settings.storage.default')}
          </Badge>
          <Button variant="primary" size="sm" icon="folder_open" onClick={() => void handleReveal()}>
            {t('settings.storage.open')}
          </Button>
          <Button variant="secondary" size="sm" icon="audio_file" onClick={() => void handleReveal('tracks')}>
            {t('settings.storage.stems')}
          </Button>
          <Button variant="ghost" size="sm" icon="refresh" onClick={() => void refresh()}>
            {t('settings.refresh')}
          </Button>
        </div>
      </div>

      {info && (
        <div className={styles.storageStats}>
          <div className={styles.storageStat}>
            <span className={styles.storageStatLabel}>{t('settings.storage.json')}</span>
            <strong className="mono-tabular">
              {formatStorageBytes(info.practiceBytes + info.tabLibraryBytes)}
            </strong>
          </div>
          <div className={styles.storageStat}>
            <span className={styles.storageStatLabel}>{t('nav.songs')} ({info.tracksJobCount})</span>
            <strong className="mono-tabular">{formatStorageBytes(info.tracksBytes)}</strong>
          </div>
          <div className={styles.storageStat}>
            <span className={styles.storageStatLabel}>{t('settings.storage.models')}</span>
            <strong className="mono-tabular">{formatStorageBytes(info.modelsBytes)}</strong>
          </div>
          <div className={styles.storageStat}>
            <span className={styles.storageStatLabel}>{t('settings.storage.total')}</span>
            <strong className="mono-tabular">{formatStorageBytes(info.totalBytes)}</strong>
          </div>
        </div>
      )}

      <div className={styles.storagePathRow}>
        <label className={styles.audioField} style={{ flex: '1 1 18rem' }}>
          <span>{t('settings.storage.path')}</span>
          <input
            type="text"
            value={customPath}
            placeholder="~/Documents/GuitaristTools"
            onChange={(e) => setCustomPath(e.target.value)}
          />
        </label>
        <div className={styles.btnGroup} style={{ alignSelf: 'flex-end' }}>
          <Button variant="secondary" size="sm" disabled={busy || !customPath.trim()} onClick={() => void handleApplyFolder()}>
            {busy ? t('settings.storage.applying') : t('settings.storage.apply')}
          </Button>
          {info?.isCustomDir && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void handleResetDefault()}>
              {t('settings.storage.reset')}
            </Button>
          )}
        </div>
      </div>

      <label className={styles.checkboxInline}>
        <input
          type="checkbox"
          checked={migrateExisting}
          onChange={(e) => setMigrateExisting(e.target.checked)}
        />
        <span>{t('settings.storage.copy')}</span>
      </label>

      {notice && (
        <div className={`${styles.banner} ${styles[`banner_${notice.tone}`]}`} role="status">
          {notice.text}
        </div>
      )}
    </Card>
  );
}
