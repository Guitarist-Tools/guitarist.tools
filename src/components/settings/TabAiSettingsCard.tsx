import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  canReadHeader,
  configuredProviders,
  isTabAiDesktop,
  PROVIDER_NAME,
  setHeaderConsent,
  setTabKey,
  type TabProvider,
} from '../../audio/tabImport/tabAiTransport';
import { useI18n } from '../../i18n/useI18n';
import { Badge, Button, Card } from '../ui/Primitives';
import { showAppToast } from '../ui/AppToast';
import styles from '../../pages/SettingsPage.module.css';

interface ProviderKeyFormProps {
  provider: TabProvider;
  configured: boolean | undefined;
  helpId: string;
  onConfigured: (active: boolean) => void;
}

function ProviderKeyForm({ provider, configured, helpId, onConfigured }: ProviderKeyFormProps) {
  const { t } = useI18n();
  const labelId = useId();
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [hasDraft, setHasDraft] = useState(false);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scan, setScan] = useState(() => canReadHeader(provider));
  const name = PROVIDER_NAME[provider];
  const label = `${name} ${t('settings.gemini.apiKey')}`;
  const disabled = busy || configured === undefined;

  async function updateKey(value: string) {
    setBusy(true);
    setVisible(false);
    try {
      await setTabKey(provider, value);
      if (input.current) input.current.value = '';
      setHasDraft(false);
      setHeaderConsent(provider, false);
      setScan(false);
      onConfigured(Boolean(value));
      showAppToast({
        tone: 'success',
        message: value ? t('settings.gemini.savedToast') : t('settings.gemini.clearedToast'),
      });
    } catch {
      showAppToast({ tone: 'danger', message: t('settings.gemini.keyError') });
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = input.current?.value.trim();
    if (!disabled && value) void updateKey(value);
  }

  return (
    <form className={styles.apiKeyForm} aria-labelledby={labelId} autoComplete="off" onSubmit={submit}>
      <div className={styles.inlineTitleRow}>
        <label id={labelId} htmlFor={inputId} className={styles.subOptionLabel}>{label}</label>
        {configured !== undefined && (
          <Badge tone={configured ? 'success' : 'neutral'}>
            {configured ? t('common.configured') : t('common.notSet')}
          </Badge>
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
          {visible ? t('common.hide') : t('common.show')}<span className="sr-only"> {label}</span>
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={disabled || !hasDraft}>
          {t('settings.gemini.saveKey')}<span className="sr-only"> {label}</span>
        </Button>
        {configured && (
          <Button variant="ghost" size="sm" icon="delete" disabled={disabled} onClick={() => void updateKey('')}>
            {t('common.clear')}<span className="sr-only"> {label}</span>
          </Button>
        )}
      </div>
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
  const helpId = useId();
  const providers: TabProvider[] = isTabAiDesktop() ? ['openai', 'gemini'] : ['gemini'];
  const [configured, setConfigured] = useState<TabProvider[] | null>(null);

  useEffect(() => {
    let active = true;
    void configuredProviders().catch(() => []).then((keys) => {
      if (active) setConfigured(keys);
    });
    return () => { active = false; };
  }, []);

  return (
    <Card className={styles.section}>
      <div>
        <h3 id="gemini" tabIndex={-1} className={styles.sectionTitle}>
          {t('settings.gemini.title')}
        </h3>
        <p id={helpId} className={styles.sectionSub}>{t('settings.gemini.sub')}</p>
      </div>
      {providers.map((provider) => (
        <ProviderKeyForm
          key={provider}
          provider={provider}
          configured={configured?.includes(provider)}
          helpId={helpId}
          onConfigured={(active) => setConfigured((previous) => {
            const others = (previous ?? []).filter((item) => item !== provider);
            return active ? [...others, provider] : others;
          })}
        />
      ))}
    </Card>
  );
}
