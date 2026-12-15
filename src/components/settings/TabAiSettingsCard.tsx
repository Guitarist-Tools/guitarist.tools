import { useId, useRef } from 'react';
import {
  isTabAiDesktop,
  PROVIDER_NAME,
  type TabKeyStatus,
  type TabProvider,
} from '../../audio/tabImport/tabAiTransport';
import { useI18n } from '../../i18n/useI18n';
import { Badge, Button, Card } from '../ui/Primitives';
import styles from '../../pages/SettingsPage.module.css';
import { useTabKeyForm, useTabKeyStatuses } from './useTabKeyForm';

interface ProviderKeyActionsProps {
  readonly label: string;
  readonly visible: boolean;
  readonly disabled: boolean;
  readonly hasDraft: boolean;
  readonly configured: boolean;
  readonly remembered: boolean;
  readonly effectiveRemember: boolean;
  readonly onToggleVisible: () => void;
  readonly onRemove: () => void;
}

function ProviderKeyActions({
  label,
  visible,
  disabled,
  hasDraft,
  configured,
  remembered,
  effectiveRemember,
  onToggleVisible,
  onRemove,
}: ProviderKeyActionsProps) {
  const { t } = useI18n();
  return (
    <>
      <Button
        size="sm"
        icon={visible ? 'visibility_off' : 'visibility'}
        aria-pressed={visible}
        onClick={onToggleVisible}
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
          onClick={onRemove}
        >
          {remembered ? t('settings.gemini.forgetKey') : t('common.clear')}
          <span className="sr-only"> {label}</span>
        </Button>
      )}
    </>
  );
}

interface ProviderKeyCheckboxesProps {
  readonly isDesktop: boolean;
  readonly statusLoaded: boolean;
  readonly label: string;
  readonly providerName: string;
  readonly configured: boolean;
  readonly storeAvailable: boolean;
  readonly disabled: boolean;
  readonly rememberLocked: boolean;
  readonly effectiveRemember: boolean;
  readonly unavailableHintId?: string;
  readonly scan: boolean;
  readonly onRememberChange: (checked: boolean) => void;
  readonly onScanChange: (checked: boolean) => void;
}

function ProviderKeyCheckboxes({
  isDesktop,
  statusLoaded,
  label,
  providerName,
  configured,
  storeAvailable,
  disabled,
  rememberLocked,
  effectiveRemember,
  unavailableHintId,
  scan,
  onRememberChange,
  onScanChange,
}: ProviderKeyCheckboxesProps) {
  const { t } = useI18n();
  const requiresKeyHintId = useId();
  const showRequiresKeyHint = isDesktop && statusLoaded && storeAvailable && rememberLocked;
  const rememberDescribedBy = !storeAvailable
    ? unavailableHintId
    : showRequiresKeyHint
      ? requiresKeyHintId
      : undefined;

  return (
    <>
      {isDesktop && statusLoaded && (
        <>
          <label className={styles.checkboxInline}>
            <input
              type="checkbox"
              checked={effectiveRemember}
              disabled={disabled || !storeAvailable || rememberLocked}
              aria-describedby={rememberDescribedBy}
              onChange={(event) => onRememberChange(event.target.checked)}
            />
            {t('settings.gemini.rememberOnDevice')}
            <span className="sr-only"> ({label})</span>
          </label>
          {showRequiresKeyHint && (
            <p id={requiresKeyHintId} className={styles.apiKeyHint}>
              {t('settings.gemini.rememberRequiresKey')}
            </p>
          )}
        </>
      )}
      {configured && (
        <label className={styles.checkboxInline}>
          <input
            type="checkbox"
            checked={scan}
            disabled={disabled}
            onChange={(event) => onScanChange(event.target.checked)}
          />
          {t('settings.gemini.headerScan', { provider: providerName })}
        </label>
      )}
    </>
  );
}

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
  const inputRef = useRef<HTMLInputElement>(null);
  const providerName = PROVIDER_NAME[provider];
  const label = `${providerName} ${t('settings.gemini.apiKey')}`;
  const form = useTabKeyForm({ provider, isDesktop, status, inputRef, onStatusChange, t });

  const statusBadgeText = form.remembered
    ? t('settings.gemini.rememberedBadge')
    : form.configured
      ? t('settings.gemini.sessionOnlyBadge')
      : t('common.notSet');
  const statusBadgeTone = form.configured ? 'success' : form.remembered ? 'info' : 'neutral';

  return (
    <form
      className={styles.apiKeyForm}
      aria-labelledby={labelId}
      autoComplete="off"
      onSubmit={form.onSubmit}
    >
      <div className={styles.inlineTitleRow}>
        <label id={labelId} htmlFor={inputId} className={styles.subOptionLabel}>
          {label}
        </label>
        {status !== undefined && <Badge tone={statusBadgeTone}>{statusBadgeText}</Badge>}
      </div>
      <div className={styles.apiKeyRow}>
        <input
          ref={inputRef}
          id={inputId}
          type={form.visible ? 'text' : 'password'}
          data-unsaved={form.hasDraft || undefined}
          onChange={(event) => form.onDraftChange(event.target.value)}
          aria-describedby={helpId}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="done"
          disabled={form.disabled}
          className={`${styles.apiKeyInput} mono-tabular`}
        />
        <ProviderKeyActions
          label={label}
          visible={form.visible}
          disabled={form.disabled}
          hasDraft={form.hasDraft}
          configured={form.configured}
          remembered={form.remembered}
          effectiveRemember={form.effectiveRemember}
          onToggleVisible={() => form.setVisible(!form.visible)}
          onRemove={() => void form.removeKey()}
        />
      </div>
      <ProviderKeyCheckboxes
        isDesktop={isDesktop}
        statusLoaded={status !== undefined}
        label={label}
        providerName={providerName}
        configured={form.configured}
        storeAvailable={form.storeAvailable}
        disabled={form.disabled}
        rememberLocked={form.rememberLocked}
        effectiveRemember={form.effectiveRemember}
        unavailableHintId={unavailableHintId}
        scan={form.scan}
        onRememberChange={form.setRememberChoice}
        onScanChange={form.onScanChange}
      />
    </form>
  );
}

/** Settings card for managing desktop/web AI tab import provider API keys. */
export function TabAiSettingsCard() {
  const { t } = useI18n();
  const isDesktop = isTabAiDesktop();
  const helpId = useId();
  const unavailableHintId = useId();
  const providers: TabProvider[] = isDesktop ? ['openai', 'gemini'] : ['gemini'];
  const { statuses, setProviderStatus } = useTabKeyStatuses(isDesktop);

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
          onStatusChange={(next) => setProviderStatus(provider, next)}
        />
      ))}
    </Card>
  );
}
