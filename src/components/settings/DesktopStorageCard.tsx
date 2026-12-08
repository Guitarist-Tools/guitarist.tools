import { useCallback, useEffect, useState } from 'react';
import {
  formatStorageBytes,
  getDesktopStorageInfo,
  revealDesktopDataDir,
  setDesktopDataDir,
  type DesktopStorageInfo,
} from '../../state/desktopStorage';
import { Badge, Button, Card } from '../ui/Primitives';
import styles from '../../pages/SettingsPage.module.css';

/**
 * Desktop-only portable data folder & storage inspector.
 * All practice logs, Tab Builder folders, audio preferences, and extracted stems live inside one
 * human-readable folder that can be backed up directly or pointed to iCloud / Dropbox / Documents.
 */
export function DesktopStorageCard() {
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
    setBusy(true);
    setNotice(null);
    try {
      const updated = await setDesktopDataDir(customPath.trim(), migrateExisting);
      setInfo(updated);
      setCustomPath(updated.dataDir);
      setNotice({
        tone: 'success',
        text: migrateExisting
          ? `Data folder updated and files copied to ${updated.dataDir}.`
          : `Data folder switched to ${updated.dataDir}.`,
      });
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleResetDefault = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const updated = await setDesktopDataDir(null, false);
      setInfo(updated);
      setCustomPath(updated.dataDir);
      setNotice({ tone: 'success', text: `Switched back to default folder: ${updated.dataDir}.` });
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
          <h2 className={styles.sectionTitle}>Desktop Data Folder &amp; Portable Storage</h2>
          <p className={styles.sectionSub}>
            Practice progress (<code>practice.json</code>), Tabs &amp; folders (<code>tab-library.json</code>), audio
            preferences, and extracted stems (<code>tracks/</code>) are stored directly on disk in one folder so you can
            back up, sync via iCloud/Dropbox, or drag stems straight into your DAW.
          </p>
        </div>
        <div className={styles.btnGroup}>
          <Badge tone={info?.isCustomDir ? 'accent' : 'success'}>
            {info?.isCustomDir ? 'Custom Folder' : info?.isPortable ? 'Portable Mode' : 'Default OS Folder'}
          </Badge>
          <Button variant="primary" size="sm" icon="folder_open" onClick={() => void handleReveal()}>
            Open Data Folder
          </Button>
          <Button variant="secondary" size="sm" icon="audio_file" onClick={() => void handleReveal('tracks')}>
            Open Stems
          </Button>
          <Button variant="ghost" size="sm" icon="refresh" onClick={() => void refresh()}>
            Refresh
          </Button>
        </div>
      </div>

      {info && (
        <div className={styles.storageStats}>
          <div className={styles.storageStat}>
            <span className={styles.storageStatLabel}>Practice &amp; Tabs JSON</span>
            <strong className="mono-tabular">
              {formatStorageBytes(info.practiceBytes + info.tabLibraryBytes)}
            </strong>
          </div>
          <div className={styles.storageStat}>
            <span className={styles.storageStatLabel}>Extracted Tracks ({info.tracksJobCount})</span>
            <strong className="mono-tabular">{formatStorageBytes(info.tracksBytes)}</strong>
          </div>
          <div className={styles.storageStat}>
            <span className={styles.storageStatLabel}>AI Models Cache</span>
            <strong className="mono-tabular">{formatStorageBytes(info.modelsBytes)}</strong>
          </div>
          <div className={styles.storageStat}>
            <span className={styles.storageStatLabel}>Total Folder Size</span>
            <strong className="mono-tabular">{formatStorageBytes(info.totalBytes)}</strong>
          </div>
        </div>
      )}

      <div className={styles.storagePathRow}>
        <label className={styles.audioField} style={{ flex: 1 }}>
          <span>Portable Data Folder Path (supports ~/Documents/GuitaristTools, iCloud, Dropbox, or external drive)</span>
          <input
            type="text"
            value={customPath}
            placeholder="~/Documents/GuitaristTools"
            onChange={(e) => setCustomPath(e.target.value)}
          />
        </label>
        <div className={styles.btnGroup} style={{ alignSelf: 'flex-end' }}>
          <Button variant="secondary" size="sm" disabled={busy || !customPath.trim()} onClick={() => void handleApplyFolder()}>
            {busy ? 'Applying…' : 'Set Folder'}
          </Button>
          {info?.isCustomDir && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void handleResetDefault()}>
              Use Default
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
        <span>Copy existing JSON data and extracted stems into the new folder when changing paths</span>
      </label>

      {notice && (
        <div className={`${styles.banner} ${styles[`banner_${notice.tone}`]}`} role="status">
          {notice.text}
        </div>
      )}
    </Card>
  );
}
