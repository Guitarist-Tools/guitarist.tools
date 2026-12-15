import { useEffect, useState, type FormEvent, type RefObject } from 'react';
import {
  canReadHeader,
  forgetTabKey,
  getTabKeyStatus,
  setHeaderConsent,
  setTabKey,
  TabKeyError,
  type TabKeyStatus,
  type TabProvider,
} from '../../audio/tabImport/tabAiTransport';
import type { TranslateFn } from '../../i18n/useI18n';
import { showAppToast } from '../ui/AppToast';

const EMPTY_STATUS: TabKeyStatus = {
  configured: false,
  remembered: false,
  storeAvailable: false,
  storedForSessionOnly: false,
};

function getKeyErrorMessage(error: unknown, t: TranslateFn): string {
  if (error instanceof TabKeyError) {
    if (error.code === 'keystore_delete_failed') {
      return t('settings.gemini.forgetError');
    }
    if (error.code === 'keystore_save_failed') {
      return t('settings.gemini.saveDeviceError');
    }
  }
  return t('settings.gemini.keyError');
}

/** Loads current desktop/web key storage statuses for all active tab import providers. */
export function useTabKeyStatuses(isDesktop: boolean) {
  const [statuses, setStatuses] = useState<Partial<Record<TabProvider, TabKeyStatus>>>({});

  useEffect(() => {
    let active = true;
    const list: TabProvider[] = isDesktop ? ['openai', 'gemini'] : ['gemini'];
    void Promise.all(list.map(async (provider) => [provider, await getTabKeyStatus(provider)] as const))
      .then((entries) => {
        if (!active) return;
        const next: Partial<Record<TabProvider, TabKeyStatus>> = {};
        for (const [provider, status] of entries) next[provider] = status;
        setStatuses(next);
      })
      .catch(() => {
        if (!active) return;
        const fallback: Partial<Record<TabProvider, TabKeyStatus>> = {};
        for (const provider of list) fallback[provider] = EMPTY_STATUS;
        setStatuses(fallback);
      });
    return () => {
      active = false;
    };
  }, [isDesktop]);

  const setProviderStatus = (provider: TabProvider, next: TabKeyStatus) => {
    setStatuses((previous) => ({ ...previous, [provider]: next }));
  };

  return { statuses, setProviderStatus };
}

interface UseTabKeyFormArgs {
  readonly provider: TabProvider;
  readonly isDesktop: boolean;
  readonly status: TabKeyStatus | undefined;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onStatusChange: (next: TabKeyStatus) => void;
  readonly t: TranslateFn;
}

/** Manages draft input, persistence opt-in, and save/forget IPC lifecycle for one provider. */
export function useTabKeyForm({
  provider,
  isDesktop,
  status,
  inputRef,
  onStatusChange,
  t,
}: UseTabKeyFormArgs) {
  const [hasDraft, setHasDraft] = useState(false);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rememberChoice, setRememberChoice] = useState<boolean | null>(null);
  const [scan, setScan] = useState(() => canReadHeader(provider));

  const configured = Boolean(status?.configured);
  const remembered = Boolean(status?.remembered);
  const storeAvailable = status?.storeAvailable ?? false;
  const disabled = busy || status === undefined;
  const canRemember = isDesktop && storeAvailable;
  const rememberLocked = configured && !hasDraft;
  const effectiveRemember = canRemember && (rememberLocked ? remembered : (rememberChoice ?? remembered));

  async function refreshStatusAfterError() {
    const refreshed = await getTabKeyStatus(provider).catch(() => null);
    if (!refreshed) return;
    setRememberChoice(null);
    onStatusChange(refreshed);
  }

  function resetFormAfterMutation(nextRememberChoice: boolean | null) {
    if (inputRef.current) inputRef.current.value = '';
    setHasDraft(false);
    setHeaderConsent(provider, false);
    setScan(false);
    setRememberChoice(nextRememberChoice);
  }

  async function saveKey(value: string) {
    setBusy(true);
    setVisible(false);
    try {
      const next = await setTabKey(provider, value, { remember: effectiveRemember });
      resetFormAfterMutation(null);
      onStatusChange(next);
      showAppToast(
        next.storedForSessionOnly
          ? { tone: 'info', message: t('settings.gemini.savedSessionFallbackToast') }
          : {
              tone: 'success',
              message: next.remembered
                ? t('settings.gemini.rememberedToast')
                : t('settings.gemini.savedToast'),
            },
      );
    } catch (error) {
      await refreshStatusAfterError();
      showAppToast({ tone: 'danger', message: getKeyErrorMessage(error, t) });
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
      resetFormAfterMutation(false);
      onStatusChange(next);
      showAppToast({
        tone: 'success',
        message: wasRemembered
          ? t('settings.gemini.forgottenToast')
          : t('settings.gemini.clearedToast'),
      });
    } catch (error) {
      await refreshStatusAfterError();
      showAppToast({ tone: 'danger', message: getKeyErrorMessage(error, t) });
    } finally {
      setBusy(false);
    }
  }

  function onDraftChange(rawValue: string) {
    const nextHasDraft = Boolean(rawValue.trim());
    setHasDraft(nextHasDraft);
    if (!nextHasDraft && configured) {
      setRememberChoice(null);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = inputRef.current?.value.trim();
    if (!disabled && value) void saveKey(value);
  }

  function onScanChange(checked: boolean) {
    setHeaderConsent(provider, checked);
    setScan(checked);
  }

  return {
    hasDraft,
    visible,
    setVisible,
    configured,
    remembered,
    storeAvailable,
    disabled,
    rememberLocked,
    effectiveRemember,
    setRememberChoice,
    scan,
    onDraftChange,
    onSubmit,
    onScanChange,
    removeKey,
  };
}
