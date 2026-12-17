import { useRef, type RefObject } from 'react';
import type { LocalModelCategory } from '../../audio/localModelsApi';
import type { TranslationKey } from '../../i18n/locales/en';
import { useI18n } from '../../i18n/useI18n';
import type { JamEngineStatus } from '../../jam/types';
import settingsStyles from '../../pages/SettingsPage.module.css';
import type { TracksEngineStatus } from '../../tracks/types';
import { Button, Card } from '../ui/Primitives';
import { EngineStatusBadges } from './EngineStatusBadges';
import { ModelManagerRow } from './ModelManagerRow';
import { useModelManagerState } from './useModelManagerState';
import styles from './ModelManagerCard.module.css';

const CATEGORY_ORDER: readonly { readonly id: LocalModelCategory; readonly title: TranslationKey }[] = [
  { id: 'core-separation', title: 'settings.models.separation' },
  { id: 'ultra-separation', title: 'settings.models.ultra' },
  { id: 'ai-jam', title: 'settings.models.jam' },
];

function RuntimeProgressBar({
  label,
  statusText,
  metaText,
  percent,
}: {
  readonly label: string;
  readonly statusText: string;
  readonly metaText: string;
  readonly percent?: number;
}) {
  return (
    <div className={styles.progressWrap}>
      <div className={styles.progressRow}>
        <span>{statusText}</span>
        <span className="mono-tabular">{metaText}</span>
      </div>
      <progress aria-label={label} className={styles.nativeProgress} max={100} value={percent} />
    </div>
  );
}

function ModelManagerFallbackCard({
  isChecking,
  headingRef,
  retryBtnRef,
  onRetry,
}: {
  readonly isChecking: boolean;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly retryBtnRef: RefObject<HTMLButtonElement | null>;
  readonly onRetry: () => void;
}) {
  const { t } = useI18n();
  return (
    <Card className={settingsStyles.section}>
      <h3 ref={headingRef} tabIndex={-1} className={settingsStyles.sectionTitle}>
        {t('settings.models.title')}
      </h3>
      {isChecking ? (
        <p className={settingsStyles.sectionSub} role="status">
          {t('settings.updates.checking')}
        </p>
      ) : (
        <div className={styles.errorState}>
          <p className={`${settingsStyles.banner} ${settingsStyles.banner_danger}`} role="alert">
            {t('settings.models.loadFailed')}
          </p>
          <div>
            <Button ref={retryBtnRef} variant="ghost" size="sm" icon="refresh" onClick={onRetry}>
              {t('common.retry')}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function ModelManagerHeaderActions({
  engineStatus,
  jamStatus,
  experimentalAiJam,
  busy,
  isProbing,
  isInstallingRuntime,
  isInstallingJam,
  refreshBtnRef,
  onRefresh,
  onInstallRuntime,
  onInstallJam,
}: {
  readonly engineStatus: TracksEngineStatus | null | undefined;
  readonly jamStatus: JamEngineStatus | null | undefined;
  readonly experimentalAiJam: boolean;
  readonly busy: boolean;
  readonly isProbing: boolean;
  readonly isInstallingRuntime: boolean;
  readonly isInstallingJam: boolean;
  readonly refreshBtnRef: RefObject<HTMLButtonElement | null>;
  readonly onRefresh: () => void;
  readonly onInstallRuntime: () => void;
  readonly onInstallJam: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className={styles.headerActions}>
      <Button
        ref={refreshBtnRef}
        variant="ghost"
        size="sm"
        icon="refresh"
        disabled={busy || isProbing}
        onClick={onRefresh}
      >
        {t('settings.refresh')}
      </Button>
      {engineStatus && (
        <Button
          variant={engineStatus.pythonReady ? 'secondary' : 'primary'}
          size="sm"
          icon={engineStatus.pythonReady ? 'refresh' : 'download'}
          disabled={busy}
          onClick={onInstallRuntime}
        >
          {isInstallingRuntime
            ? t('jam.installing')
            : engineStatus.pythonReady
              ? t('settings.models.reinstall')
              : t('settings.models.install')}
        </Button>
      )}
      {experimentalAiJam && jamStatus?.supported && (
        <Button
          variant="secondary"
          size="sm"
          icon={jamStatus.pythonReady ? 'refresh' : 'auto_awesome'}
          disabled={busy}
          onClick={onInstallJam}
        >
          {isInstallingJam
            ? t('settings.models.installingJam')
            : jamStatus.pythonReady
              ? t('settings.models.reinstallJam')
              : t('settings.models.installJam')}
        </Button>
      )}
    </div>
  );
}

/**
 * Standalone Runtime & Local Model Manager settings card.
 * Shows bundled sidecar readiness (FFmpeg, AI Separation Runtime, AI Jam Runtime) and lets users
 * download or remove offline stem-separation, beat-tracking, and Magenta MRT3 Jam models.
 */
export function ModelManagerCard() {
  const { t } = useI18n();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const retryBtnRef = useRef<HTMLButtonElement | null>(null);
  const refreshBtnRef = useRef<HTMLButtonElement | null>(null);
  const state = useModelManagerState({ headingRef, retryBtnRef, refreshBtnRef });

  if (!state.summary) {
    return (
      <ModelManagerFallbackCard
        isChecking={state.summary === undefined}
        headingRef={headingRef}
        retryBtnRef={retryBtnRef}
        onRetry={state.handleRetry}
      />
    );
  }

  return (
    <Card className={settingsStyles.section}>
      <div className={styles.headerBlock}>
        <div>
          <h3 ref={headingRef} tabIndex={-1} className={settingsStyles.sectionTitle}>
            {t('settings.models.title')}
          </h3>
          <p className={settingsStyles.sectionSub}>{t('settings.models.sub')}</p>
        </div>

        <ModelManagerHeaderActions
          engineStatus={state.engineStatus}
          jamStatus={state.jamStatus}
          experimentalAiJam={state.experimentalAiJam}
          busy={state.busy}
          isProbing={state.isProbing}
          isInstallingRuntime={state.isInstallingRuntime}
          isInstallingJam={state.isInstallingJam}
          refreshBtnRef={refreshBtnRef}
          onRefresh={state.handleRefresh}
          onInstallRuntime={() => void state.handleInstallRuntimePack()}
          onInstallJam={() => void state.handleInstallJamRuntime()}
        />
      </div>

      <EngineStatusBadges
        summary={state.summary}
        engineStatus={state.engineStatus}
        jamStatus={state.jamStatus}
        showJamSection={state.showJamSection}
      />

      {state.isInstallingRuntime && (
        <RuntimeProgressBar
          label={t('settings.models.install')}
          statusText={state.runtimeProgress?.status ?? t('jam.installing')}
          metaText={
            state.runtimeProgress?.percent != null
              ? `${state.runtimeProgress.percent}%`
              : t('common.loading')
          }
          percent={state.runtimeProgress?.percent ?? undefined}
        />
      )}

      {state.isInstallingJam && (
        <RuntimeProgressBar
          label={t('settings.models.installingJam')}
          statusText={state.jamSetupLog ?? t('settings.models.installingJam')}
          metaText={t('common.loading')}
        />
      )}

      {CATEGORY_ORDER.map((group) => {
        if (group.id === 'ai-jam' && !state.showJamSection) return null;
        const groupModels = state.summary!.models.filter((m) => m.category === group.id);
        if (groupModels.length === 0) return null;
        return (
          <div key={group.id} className={styles.modelGroup}>
            <h4 className={styles.groupTitle}>{t(group.title)}</h4>
            <div className={styles.modelList}>
              {groupModels.map((model) => (
                <ModelManagerRow
                  key={model.id}
                  model={model}
                  busy={state.busy}
                  isDownloading={state.operations.get(model.id)?.kind === 'download'}
                  progress={state.downloadProgress.get(model.id) ?? null}
                  onDownload={(id) => void state.handleDownloadModel(id)}
                  onDelete={(id) => void state.handleDeleteModel(id)}
                />
              ))}
            </div>
          </div>
        );
      })}
    </Card>
  );
}
