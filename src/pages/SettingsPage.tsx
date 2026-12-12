import { useId, useRef, useState } from 'react';
import type { PracticeData, ThemePreference } from '../domain/types';
import type { TabLibraryState } from '../domain/tabBuilder';
import { createDefaultTabLibrary } from '../domain/tabBuilder';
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
import { SettingsSections } from '../components/settings/SettingsSections';
import { showAppToast } from '../components/ui/AppToast';
import { AppUpdatesSettingsCard } from '../components/settings/AppUpdatesSettingsCard';
import { AudioInterfaceSettingsCard } from '../components/settings/AudioInterfaceSettingsCard';
import { DesktopStorageCard } from '../components/settings/DesktopStorageCard';
import { DeviceSyncCard } from '../components/settings/DeviceSyncCard';
import { ExperimentalFeaturesCard } from '../components/settings/ExperimentalFeaturesCard';
import { GeminiApiSettingsCard } from '../components/settings/GeminiApiSettingsCard';
import { GuitarTuningCard } from '../components/settings/GuitarTuningCard';
import { LeftHandedSettingsCard } from '../components/settings/LeftHandedSettingsCard';
import { ModelManagerCard } from '../components/settings/ModelManagerCard';
import { WorkspaceModeCard } from '../components/settings/WorkspaceModeCard';
import { PageHeader } from '../components/ui/PageHeader';
import styles from './SettingsPage.module.css';

export default function SettingsPage() {
  const { data, replaceAllData, resetStatisticsOnly, resetAllData } = usePractice();
  const { preference, systemPrefersDark, setPreference } = useTheme();
  const { locale, isLoadingLocale, setLocale, t } = useI18n();
  const { isDesktopApp, isMobileNativeApp } = getRuntimeCapabilities();
  const languageSelectId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [confirmResetStatsOpen, setConfirmResetStatsOpen] = useState(false);
  const [confirmResetAllOpen, setConfirmResetAllOpen] = useState(false);
  const [pendingImport, setPendingImport] = useState<{
    fileName: string;
    data: PracticeData;
    tabLibrary?: TabLibraryState;
  } | null>(null);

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
    try {
      const text = await file.text();
      const result = parseBackup(text, createInitialPracticeData());
      if (!result.ok) {
        showAppToast({ tone: 'danger', message: result.error });
        return;
      }
      setPendingImport({
        fileName: file.name,
        data: result.data,
        tabLibrary: result.tabLibrary,
      });
    } catch {
      showAppToast({ tone: 'danger', message: t('settings.backup.readFailed') });
    }
  };

  const handleConfirmImport = async () => {
    if (!pendingImport) return;
    const { data: importedData, tabLibrary } = pendingImport;
    setPendingImport(null);
    try {
      replaceAllData(importedData);
      if (tabLibrary) {
        await saveTabLibrary(tabLibrary);
      }
      showAppToast({
        tone: 'success',
        message: tabLibrary
          ? t('settings.backup.importToastWithTabs', { count: tabLibrary.tabs.length })
          : t('settings.backup.importToast'),
      });
    } catch {
      showAppToast({ tone: 'danger', message: t('settings.backup.restoreFailed') });
    }
  };

  return (
    <div className={styles.page}>
      <PageHeader title={t('settings.title')} subtitle={t('settings.subtitle')} />

      <SettingsSections
        general={
          <>
            <Card className={styles.section}>
              <div className={styles.rowBetween}>
                <h3 className={styles.sectionTitle}>{t('settings.appearance.title')}</h3>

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
                <h3 className={styles.sectionTitle}>{t('settings.language.title')}</h3>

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
            {!isMobileNativeApp && <AppUpdatesSettingsCard />}
          </>
        }
        instrument={
          <>
            <WorkspaceModeCard showInstrumentSelector />
            <GuitarTuningCard />
            <LeftHandedSettingsCard />
          </>
        }
        audio={isDesktopApp && <AudioInterfaceSettingsCard />}
        sync={isDesktopApp && <DeviceSyncCard />}
        ai={
          <>
            {!isMobileNativeApp && <ExperimentalFeaturesCard />}
            {isDesktopApp && !isMobileNativeApp && <ModelManagerCard />}
            <GeminiApiSettingsCard />
          </>
        }
        data={
          <>
            {isDesktopApp && !isMobileNativeApp && <DesktopStorageCard />}
            <Card className={styles.section}>
              <div className={styles.rowBetween}>
                <div>
                  <h3 className={styles.sectionTitle}>{t('settings.backup.title')}</h3>
                  <p className={styles.sectionSub}>{t('settings.backup.sub')}</p>
                  {data.geminiApiKey && (
                    <p className={styles.sectionSub}>{t('settings.backup.includesKey')}</p>
                  )}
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
                  <h3 className={styles.sectionTitle}>{t('settings.reset.title')}</h3>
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
          </>
        }
      />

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
                void saveTabLibrary(createDefaultTabLibrary());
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

      <ModalDialog
        open={pendingImport !== null}
        title={t('settings.backup.confirmTitle')}
        onClose={() => setPendingImport(null)}
        footer={
          <>
            <Button variant="secondary" autoFocus onClick={() => setPendingImport(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" icon="upload" onClick={() => void handleConfirmImport()}>
              {t('settings.backup.importBtn')}
            </Button>
          </>
        }
      >
        {pendingImport && (
          <div className={styles.section}>
            <p className={styles.sectionSub}>
              {t('settings.backup.confirm')}
              {pendingImport.tabLibrary && ` ${t('settings.backup.confirmTabs')}`}
            </p>
            <p className={styles.sectionSub}>
              <strong>{pendingImport.fileName}</strong>
            </p>
            <p className={styles.sectionSub}>
              {t('settings.backup.contents', {
                routines: pendingImport.data.customWorkouts.length,
                sessions: pendingImport.data.practiceActivities.length + pendingImport.data.sessions.length,
              })}
              {pendingImport.tabLibrary && ` · ${t('nav.tabs')} (${pendingImport.tabLibrary.tabs.length})`}
            </p>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
