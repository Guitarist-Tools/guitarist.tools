import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  canReadHeader,
  forgetTabKey,
  getTabKeyStatus,
  isTabAiDesktop,
  PROVIDER_NAME,
  setHeaderConsent,
  setTabKey,
  type TabKeyStatus,
  type TabProvider,
} from '../../audio/tabImport/tabAiTransport';
import { useI18n } from '../../i18n/useI18n';
import { Badge, Button, Card } from '../ui/Primitives';
import { showAppToast } from '../ui/AppToast';
import styles from '../../pages/SettingsPage.module.css';

interface ProviderKeyFormProps {
  readonly provider: TabProvider;
  readonly isDesktop: boolean;
  readonly status: TabKeyStatus | undefined;
  readonly helpId: string;
  readonly unavailableHintId?: string;
  readonly onStatusChange: (next: TabKeyStatus) => void;
}

function ProviderKeyForm({
  provider,
  isDesktop,
  status,
  helpId,
  unavailableHintId,
  onStatusChange,
}: ProviderKeyFormProps) {
  const { t } = useI18n();
  const labelId = useId();
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [hasDraft, setHasDraft] = useState(false);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  // `null` tracks `status.remembered` automatically until the user explicitly toggles the checkbox.
  const [rememberChoice, setRememberChoice] = useState<boolean | null>(null);
  const [scan, setScan] = useState(() => canReadHeader(provider));

  const name = PROVIDER_NAME[provider];
  const label = `${name} ${t('settings.gemini.apiKey')}`;
  const configured = status?.configured;
  const remembered = Boolean(status?.remembered);
  const storeAvailable = status?.storeAvailable ?? false;
  const disabled = busy || status === undefined;
  const canRemember = isDesktop && storeAvailable;
  const effectiveRemember = canRemember && (rememberChoice ?? remembered);

  async function refreshStatusAfterError() {
    const refreshed = await getTabKeyStatus(provider).catch(() => null);
    if (refreshed) {
      setRememberChoice(null);
      onStatusChange(refreshed);
    }
  }

  async function saveKey(value: string) {
    setBusy(true);
    setVisible(false);
    try {
      const next = await setTabKey(provider, value, { remember: effectiveRemember });
      if (input.current) input.current.value = '';
      setHasDraft(false);
      setHeaderConsent(provider, false);
      setScan(false);
      setRememberChoice(null);
      onStatusChange(next);
      if (next.storedForSessionOnly) {
        showAppToast({
          tone: 'info',
          message: t('settings.gemini.savedSessionFallbackToast'),
        });
      } else {
        showAppToast({
          tone: 'success',
          message: next.remembered
            ? t('settings.gemini.rememberedToast')
            : t('settings.gemini.savedToast'),
        });
      }
    } catch {
      await refreshStatusAfterError();
      showAppToast({ tone: 'danger', message: t('settings.gemini.keyError') });
    } finally {
      setBusy(false);
    }
  }

  async function removeKey() {
    setBusy(true);
    setVisible(false);
    const wasRemembered = remembered;
    try {
      const next = await forgetTabKey(provider);
      if (input.current) input.current.value = '';
      setHasDraft(false);
      setHeaderConsent(provider, false);
      setScan(false);
      setRememberChoice(false);
      onStatusChange(next);
      showAppToast({
        tone: 'success',
        message: wasRemembered
          ? t('settings.gemini.forgottenToast')
          : t('settings.gemini.clearedToast'),
      });
    } catch {
      await refreshStatusAfterError();
      showAppToast({ tone: 'danger', message: t('settings.gemini.keyError') });
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = input.current?.value.trim();
    if (!disabled && value) void saveKey(value);
  }

  const statusBadgeText = remembered
    ? t('settings.gemini.rememberedBadge')
    : configured
      ? t('settings.gemini.sessionOnlyBadge')
      : t('common.notSet');
  const statusBadgeTone = configured ? 'success' : remembered ? 'info' : 'neutral';

  return (
    <form
      className={styles.apiKeyForm}
      aria-labelledby={labelId}
      autoComplete="off"
      onSubmit={submit}
    >
      <div className={styles.inlineTitleRow}>
        <label id={labelId} htmlFor={inputId} className={styles.subOptionLabel}>
          {label}
        </label>
        {status !== undefined && (
          <Badge tone={statusBadgeTone}>{statusBadgeText}</Badge>
        )}
      </div>
      <div className={styles.apiKeyRow}>
        <input
          ref={input}
          id={inputId}
          type={visible ? 'text' : 'password'}
          data-unsaved={hasDraft || undefined}
          onChange={(event) => setHasDraft(Boolean(event.target.value.trim()))}
          aria-describedby={helpId}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="done"
          disabled={disabled}
          className={`${styles.apiKeyInput} mono-tabular`}
        />
        <Button
          size="sm"
          icon={visible ? 'visibility_off' : 'visibility'}
          aria-pressed={visible}
          onClick={() => setVisible(!visible)}
          disabled={disabled}
        >
          {visible ? t('common.hide') : t('common.show')}
          <span className="sr-only"> {label}</span>
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={disabled || !hasDraft}>
          {effectiveRemember ? t('settings.gemini.saveOnDevice') : t('settings.gemini.saveKey')}
          <span className="sr-only"> {label}</span>
        </Button>
        {(configured || remembered) && (
          <Button
            variant="ghost"
            size="sm"
            icon="delete"
            disabled={disabled}
            onClick={() => void removeKey()}
          >
            {remembered ? t('settings.gemini.forgetKey') : t('common.clear')}
            <span className="sr-only"> {label}</span>
          </Button>
        )}
      </div>
      {isDesktop && status !== undefined && (
        <label className={styles.checkboxInline}>
          <input
            type="checkbox"
            checked={effectiveRemember}
            disabled={disabled || !storeAvailable}
            aria-describedby={!storeAvailable ? unavailableHintId : undefined}
            onChange={(event) => setRememberChoice(event.target.checked)}
          />
          {t('settings.gemini.rememberOnDevice')}
        </label>
      )}
      {configured && (
        <label className={styles.checkboxInline}>
          <input
            type="checkbox"
            checked={scan}
            disabled={disabled}
            onChange={(event) => {
              setHeaderConsent(provider, event.target.checked);
              setScan(event.target.checked);
            }}
          />
          {t('settings.gemini.headerScan', { provider: name })}
        </label>
      )}
    </form>
  );
}

export function TabAiSettingsCard() {
  const { t } = useI18n();
  const isDesktop = isTabAiDesktop();
  const helpId = useId();
  const unavailableHintId = useId();
  const providers: TabProvider[] = isDesktop ? ['openai', 'gemini'] : ['gemini'];
  const [statuses, setStatuses] = useState<Partial<Record<TabProvider, TabKeyStatus>>>({});

  useEffect(() => {
    let active = true;
    const list: TabProvider[] = isDesktop ? ['openai', 'gemini'] : ['gemini'];
    void Promise.all(list.map(async (provider) => [provider, await getTabKeyStatus(provider)] as const))
      .then((entries) => {
        if (!active) return;
        const next: Partial<Record<TabProvider, TabKeyStatus>> = {};
        for (const [provider, status] of entries) {
          next[provider] = status;
        }
        setStatuses(next);
      })
      .catch(() => {
        if (!active) return;
        const fallback: Partial<Record<TabProvider, TabKeyStatus>> = {};
        for (const provider of list) {
          fallback[provider] = {
            configured: false,
            remembered: false,
            storeAvailable: false,
            storedForSessionOnly: false,
          };
        }
        setStatuses(fallback);
      });
    return () => {
      active = false;
    };
  }, [isDesktop]);

  const anyStoreUnavailable =
    isDesktop &&
    Object.values(statuses).some((entry) => entry !== undefined && !entry.storeAvailable);

  return (
    <Card className={styles.section}>
      <div>
        <h3 id="gemini" tabIndex={-1} className={styles.sectionTitle}>
          {t('settings.gemini.title')}
        </h3>
        <p id={helpId} className={styles.sectionSub}>
          {t(isDesktop ? 'settings.gemini.subDesktop' : 'settings.gemini.sub')}
        </p>
        {anyStoreUnavailable && (
          <p id={unavailableHintId} role="status" className={styles.apiKeyHint}>
            {t('settings.gemini.keychainUnavailable')}
          </p>
        )}
      </div>
      {providers.map((provider) => (
        <ProviderKeyForm
          key={provider}
          provider={provider}
          isDesktop={isDesktop}
          status={statuses[provider]}
          helpId={helpId}
          unavailableHintId={anyStoreUnavailable ? unavailableHintId : undefined}
          onStatusChange={(next) =>
            setStatuses((previous) => ({
              ...previous,
              [provider]: next,
            }))
          }
        />
      ))}
    </Card>
  );
}
