import { useId, useRef, useState } from 'react';
import type { ThemePreference } from '../domain/types';
import { parseBackup, serializeBackup } from '../domain/backup';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import {
  getLanguageOption,
  SUPPORTED_LANGUAGES,
  type LocaleCode,
} from '../i18n/catalog';
import { loadLocaleDictionary, translateFromDict } from '../i18n/loader';
import { useI18n } from '../i18n/useI18n';
import { createInitialPracticeData } from '../state/storage';
import { loadTabLibrary, saveTabLibrary } from '../state/tabLibraryDb';
import { usePractice } from '../state/store';
import { useTheme } from '../state/useTheme';
import { Button, Card, ModalDialog, SegmentedControl } from '../components/ui/Primitives';
import { showAppToast } from '../components/ui/AppToast';
import { AudioInterfaceSettingsCard } from '../components/settings/AudioInterfaceSettingsCard';
import { DesktopStorageCard } from '../components/settings/DesktopStorageCard';
import { GeminiApiSettingsCard } from '../components/settings/GeminiApiSettingsCard';
import { GuitarTuningCard } from '../components/settings/GuitarTuningCard';
import { ModelManagerCard } from '../components/settings/ModelManagerCard';
import styles from './SettingsPage.module.css';

export default function SettingsPage() {
  const { data, replaceAllData, resetStatisticsOnly, resetAllData } = usePractice();
  const { preference, systemPrefersDark, setPreference } = useTheme();
  const { locale, isLoadingLocale, setLocale, t } = useI18n();
  const { isDesktopApp } = getRuntimeCapabilities();
  const languageSelectId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [confirmResetStatsOpen, setConfirmResetStatsOpen] = useState(false);
  const [confirmResetAllOpen, setConfirmResetAllOpen] = useState(false);

  const handleLanguageChange = (nextCode: LocaleCode) => {
    setLocale(nextCode);
    const chosen = getLanguageOption(nextCode);
    void loadLocaleDictionary(nextCode).then((nextDict) => {
      showAppToast({
        tone: 'success',
        message: translateFromDict(nextDict, 'settings.language.toast', {
          name: chosen.nativeName,
        }),
      });
    });
  };

  const handleExport = async () => {
    const tabLibrary = await loadTabLibrary();
    const json = serializeBackup(data, tabLibrary);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const link = document.createElement('a');
    link.href = url;
    link.download = `guitarist-tools-backup-${dateStamp}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showAppToast({
      tone: 'success',
      message: t('settings.backup.exportToast', { count: tabLibrary.tabs.length }),
    });
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    const result = parseBackup(text, createInitialPracticeData());
    if (!result.ok) {
      showAppToast({ tone: 'danger', message: result.error });
      return;
    }
    replaceAllData(result.data);
    if (result.tabLibrary) {
      await saveTabLibrary(result.tabLibrary);
    }
    showAppToast({
      tone: 'success',
      message: result.tabLibrary
        ? t('settings.backup.importToastWithTabs', { count: result.tabLibrary.tabs.length })
        : t('settings.backup.importToast'),
    });
  };

  return (
    <div className={styles.page}>
      <header>
        <span className={styles.kicker}>{t('settings.kicker')}</span>
        <h1 className={styles.title}>{t('settings.title')}</h1>
      </header>

      <Card className={styles.section}>
        <div className={styles.rowBetween}>
          <div>
            <h2 className={styles.sectionTitle}>{t('settings.appearance.title')}</h2>
            <p className={styles.sectionSub}>{t('settings.appearance.sub')}</p>
          </div>

          <SegmentedControl<ThemePreference>
            ariaLabel={t('settings.appearance.title')}
            value={preference}
            onChange={setPreference}
            options={[
              {
                value: 'system',
                label: t('settings.appearance.system', {
                  mode: systemPrefersDark
                    ? t('settings.appearance.dark')
                    : t('settings.appearance.light'),
                }),
              },
              { value: 'dark', label: t('settings.appearance.dark') },
              { value: 'light', label: t('settings.appearance.light') },
            ]}
          />
        </div>
      </Card>

      <Card className={styles.section}>
        <div className={styles.rowBetween}>
          <div>
            <h2 className={styles.sectionTitle}>{t('settings.language.title')}</h2>
            <p className={styles.sectionSub}>{t('settings.language.sub')}</p>
          </div>

          <div className={styles.languageControl}>
            <label htmlFor={languageSelectId} className="sr-only">
              {t('settings.language.label')}
            </label>
            <span className={`material-symbols-outlined ${styles.languageIcon}`} aria-hidden="true">
              translate
            </span>
            <select
              id={languageSelectId}
              className={styles.languageSelect}
              value={locale}
              aria-busy={isLoadingLocale}
              onChange={(e) => handleLanguageChange(e.target.value as LocaleCode)}
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.code === 'en'
                    ? lang.nativeName
                    : `${lang.nativeName} (${lang.englishName})`}
                </option>
              ))}
            </select>
          </div>
        </div>
      </Card>

      {isDesktopApp && <ModelManagerCard />}

      <GeminiApiSettingsCard />

      <GuitarTuningCard />

      {isDesktopApp && <AudioInterfaceSettingsCard />}
      {isDesktopApp && <DesktopStorageCard />}

      <Card className={styles.section}>
        <div className={styles.rowBetween}>
          <div>
            <h2 className={styles.sectionTitle}>{t('settings.backup.title')}</h2>
            <p className={styles.sectionSub}>{t('settings.backup.sub')}</p>
          </div>

          <div className={styles.btnGroup}>
            <Button variant="primary" icon="download" onClick={() => void handleExport()}>
              {t('settings.backup.exportBtn')}
            </Button>
            <Button variant="secondary" icon="upload" onClick={() => fileInputRef.current?.click()}>
              {t('settings.backup.importBtn')}
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              className="sr-only"
              tabIndex={-1}
              aria-label={t('settings.backup.importBtn')}
              onChange={(e) => {
                void handleImportFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
        </div>
      </Card>

      <Card className={styles.section}>
        <div className={styles.rowBetween}>
          <div>
            <h2 className={styles.sectionTitle}>{t('settings.reset.title')}</h2>
            <p className={styles.sectionSub}>{t('settings.reset.sub')}</p>
          </div>
          <div className={styles.btnGroup}>
            <Button
              variant="secondary"
              icon="bar_chart"
              onClick={() => setConfirmResetStatsOpen(true)}
            >
              {t('settings.reset.statsOnlyBtn')}
            </Button>
            <Button
              variant="danger"
              icon="restart_alt"
              onClick={() => setConfirmResetAllOpen(true)}
            >
              {t('settings.reset.allBtn')}
            </Button>
          </div>
        </div>
      </Card>

      <ModalDialog
        open={confirmResetStatsOpen}
        title={t('settings.reset.statsModalTitle')}
        onClose={() => setConfirmResetStatsOpen(false)}
        footer={
          <>
            <Button variant="secondary" autoFocus onClick={() => setConfirmResetStatsOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                resetStatisticsOnly();
                setConfirmResetStatsOpen(false);
                showAppToast({
                  tone: 'success',
                  message: t('settings.reset.statsToast'),
                });
              }}
            >
              {t('settings.reset.statsConfirm')}
            </Button>
          </>
        }
      >
        <p className={styles.sectionSub}>{t('settings.reset.statsModalBody')}</p>
      </ModalDialog>

      <ModalDialog
        open={confirmResetAllOpen}
        title={t('settings.reset.allModalTitle')}
        onClose={() => setConfirmResetAllOpen(false)}
        footer={
          <>
            <Button variant="secondary" autoFocus onClick={() => setConfirmResetAllOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                resetAllData();
                setConfirmResetAllOpen(false);
                showAppToast({ tone: 'success', message: t('settings.reset.allToast') });
              }}
            >
              {t('settings.reset.allBtn')}
            </Button>
          </>
        }
      >
        <p className={styles.sectionSub}>{t('settings.reset.allModalBody')}</p>
      </ModalDialog>
    </div>
  );
}
