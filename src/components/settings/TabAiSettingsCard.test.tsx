import { createElement, type FormEvent, type RefObject } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '../../i18n/locales/en';
import { I18nProvider } from '../../i18n/I18nProvider';
import { PracticeContext, type PracticeContextValue } from '../../state/practiceContext';
import { createInitialPracticeData } from '../../state/storage';
import { TabKeyError, type TabKeyStatus } from '../../audio/tabImport/tabAiTransport';

const hooks = {
  slots: [] as unknown[],
  index: 0,
};

function resetHooks() {
  hooks.slots = [];
  hooks.index = 0;
}

let useMockHooks = false;

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: <T,>(initial: T | (() => T)) => {
      if (!useMockHooks) return actual.useState(initial);
      const slot = hooks.index++;
      if (!(slot in hooks.slots)) {
        hooks.slots[slot] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = hooks.slots[slot] as T;
        hooks.slots[slot] = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      };
      return [hooks.slots[slot] as T, setState] as const;
    },
  };
});

const transportMocks = {
  isTabAiDesktop: vi.fn(() => true),
  getTabKeyStatus: vi.fn(),
  setTabKey: vi.fn(),
  forgetTabKey: vi.fn(),
  canReadHeader: vi.fn((..._args: unknown[]) => false),
  setHeaderConsent: vi.fn(),
};

vi.mock('../../audio/tabImport/tabAiTransport', async () => {
  const actual = await vi.importActual<typeof import('../../audio/tabImport/tabAiTransport')>(
    '../../audio/tabImport/tabAiTransport',
  );
  return {
    ...actual,
    isTabAiDesktop: () => transportMocks.isTabAiDesktop(),
    getTabKeyStatus: (...args: unknown[]) => transportMocks.getTabKeyStatus(...args),
    setTabKey: (...args: unknown[]) => transportMocks.setTabKey(...args),
    forgetTabKey: (...args: unknown[]) => transportMocks.forgetTabKey(...args),
    canReadHeader: (...args: unknown[]) => transportMocks.canReadHeader(...args),
    setHeaderConsent: (...args: unknown[]) => transportMocks.setHeaderConsent(...args),
  };
});

const toastMocks = {
  showAppToast: vi.fn(),
};

vi.mock('../ui/AppToast', () => ({
  showAppToast: (...args: unknown[]) => toastMocks.showAppToast(...args),
}));

let mockStatusesByProvider: Partial<Record<'openai' | 'gemini', TabKeyStatus>> | null = null;

vi.mock('./useTabKeyForm', async () => {
  const actual = await vi.importActual<typeof import('./useTabKeyForm')>('./useTabKeyForm');
  return {
    ...actual,
    useTabKeyStatuses: (isDesktop: boolean) => {
      if (mockStatusesByProvider) {
        return { statuses: mockStatusesByProvider, setProviderStatus: vi.fn() };
      }
      return actual.useTabKeyStatuses(isDesktop);
    },
  };
});

import { TabAiSettingsCard } from './TabAiSettingsCard';
import { useTabKeyForm } from './useTabKeyForm';

const t = (key: keyof typeof en) => en[key];

function renderDesktopCard(statuses: Partial<Record<'openai' | 'gemini', TabKeyStatus>>): string {
  useMockHooks = false;
  mockStatusesByProvider = statuses;
  const ctx = { data: createInitialPracticeData() } as unknown as PracticeContextValue;
  return renderToStaticMarkup(
    createElement(
      PracticeContext.Provider,
      { value: ctx },
      createElement(I18nProvider, null, createElement(TabAiSettingsCard)),
    ),
  );
}

function resetCursor() {
  hooks.index = 0;
}

function useTestTabKeyForm(
  status: TabKeyStatus | undefined,
  inputRef: RefObject<HTMLInputElement | null>,
  onStatusChange = vi.fn(),
) {
  resetCursor();
  return useTabKeyForm({
    provider: 'openai',
    isDesktop: true,
    status,
    inputRef,
    onStatusChange,
    t,
  });
}

describe('TabAiSettingsCard & useTabKeyForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetHooks();
    useMockHooks = false;
    mockStatusesByProvider = null;
    transportMocks.isTabAiDesktop.mockReturnValue(true);
  });

  afterEach(() => {
    useMockHooks = false;
    mockStatusesByProvider = null;
  });

  it('renders distinct accessible names for both desktop Remember checkboxes and buttons, and locks checkbox when configured without a draft', () => {
    const html = renderDesktopCard({
      openai: {
        configured: true,
        remembered: true,
        storeAvailable: true,
        storedForSessionOnly: false,
      },
      gemini: {
        configured: false,
        remembered: false,
        storeAvailable: true,
        storedForSessionOnly: false,
      },
    });

    expect(html).toContain('Remember on this device (OS credential store)<span class="sr-only"> (OpenAI API key)</span>');
    expect(html).toContain('Remember on this device (OS credential store)<span class="sr-only"> (Gemini API key)</span>');
    expect(html).toContain('Forget<span class="sr-only"> OpenAI API key</span>');
    expect(html).toContain('Use for this session<span class="sr-only"> Gemini API key</span>');
    expect(html).toContain(en['settings.gemini.rememberRequiresKey']);
  });

  it('shows the session-only fallback toast when OS keystore persistence falls back to memory', async () => {
    useMockHooks = true;
    const onStatusChange = vi.fn();
    const inputRef = { current: { value: 'sk-fallback' } as HTMLInputElement };
    const initial: TabKeyStatus = {
      configured: false,
      remembered: false,
      storeAvailable: true,
      storedForSessionOnly: false,
    };
    const fallbackStatus: TabKeyStatus = {
      configured: true,
      remembered: false,
      storeAvailable: false,
      storedForSessionOnly: true,
    };
    transportMocks.setTabKey.mockResolvedValueOnce(fallbackStatus);

    let form = useTestTabKeyForm(initial, inputRef, onStatusChange);
    form.setRememberChoice(true);
    form.onDraftChange('sk-fallback');
    form = useTestTabKeyForm(initial, inputRef, onStatusChange);
    expect(form.effectiveRemember).toBe(true);

    form.onSubmit({ preventDefault: vi.fn() } as unknown as FormEvent<HTMLFormElement>);
    await vi.waitFor(() => expect(onStatusChange).toHaveBeenCalledWith(fallbackStatus));

    expect(transportMocks.setTabKey).toHaveBeenCalledWith('openai', 'sk-fallback', { remember: true });
    expect(toastMocks.showAppToast).toHaveBeenCalledWith({
      tone: 'info',
      message: en['settings.gemini.savedSessionFallbackToast'],
    });
  });

  it('surfaces dedicated forgetError on keystore_delete_failed and succeeds on retry', async () => {
    useMockHooks = true;
    const onStatusChange = vi.fn();
    const inputRef = { current: { value: '' } as HTMLInputElement };
    const rememberedStatus: TabKeyStatus = {
      configured: true,
      remembered: true,
      storeAvailable: true,
      storedForSessionOnly: false,
    };
    const afterFailedForget: TabKeyStatus = {
      configured: false,
      remembered: true,
      storeAvailable: true,
      storedForSessionOnly: false,
    };
    const clearedStatus: TabKeyStatus = {
      configured: false,
      remembered: false,
      storeAvailable: true,
      storedForSessionOnly: false,
    };

    transportMocks.forgetTabKey.mockRejectedValueOnce(
      new TabKeyError('keystore_delete_failed', 'keystore_delete_failed'),
    );
    transportMocks.getTabKeyStatus.mockResolvedValueOnce(afterFailedForget);

    let form = useTestTabKeyForm(rememberedStatus, inputRef, onStatusChange);
    await form.removeKey();

    expect(onStatusChange).toHaveBeenCalledWith(afterFailedForget);
    expect(toastMocks.showAppToast).toHaveBeenCalledWith({
      tone: 'danger',
      message: en['settings.gemini.forgetError'],
    });

    transportMocks.forgetTabKey.mockResolvedValueOnce(clearedStatus);
    form = useTestTabKeyForm(afterFailedForget, inputRef, onStatusChange);
    await form.removeKey();

    expect(onStatusChange).toHaveBeenCalledWith(clearedStatus);
    expect(toastMocks.showAppToast).toHaveBeenLastCalledWith({
      tone: 'success',
      message: en['settings.gemini.forgottenToast'],
    });
  });

  it('surfaces saveDeviceError when updating a remembered key fails to write to OS keystore', async () => {
    useMockHooks = true;
    const onStatusChange = vi.fn();
    const inputRef = { current: { value: 'sk-updated' } as HTMLInputElement };
    const rememberedStatus: TabKeyStatus = {
      configured: true,
      remembered: true,
      storeAvailable: true,
      storedForSessionOnly: false,
    };
    transportMocks.setTabKey.mockRejectedValueOnce(
      new TabKeyError('keystore_save_failed', 'keystore_save_failed'),
    );
    transportMocks.getTabKeyStatus.mockResolvedValueOnce(rememberedStatus);

    let form = useTestTabKeyForm(rememberedStatus, inputRef, onStatusChange);
    expect(form.rememberLocked).toBe(true);
    form.onDraftChange('sk-updated');
    form = useTestTabKeyForm(rememberedStatus, inputRef, onStatusChange);
    expect(form.rememberLocked).toBe(false);

    form.onSubmit({ preventDefault: vi.fn() } as unknown as FormEvent<HTMLFormElement>);
    await vi.waitFor(() =>
      expect(toastMocks.showAppToast).toHaveBeenCalledWith({
        tone: 'danger',
        message: en['settings.gemini.saveDeviceError'],
      }),
    );
    expect(onStatusChange).toHaveBeenCalledWith(rememberedStatus);
  });

  it('unlocks Remember checkbox once a replacement key is typed and re-locks when cleared', () => {
    useMockHooks = true;
    const inputRef = { current: { value: '' } as HTMLInputElement };
    const configuredStatus: TabKeyStatus = {
      configured: true,
      remembered: true,
      storeAvailable: true,
      storedForSessionOnly: false,
    };

    let form = useTestTabKeyForm(configuredStatus, inputRef);
    expect(form.rememberLocked).toBe(true);
    expect(form.effectiveRemember).toBe(true);

    form.onDraftChange('sk-new');
    form = useTestTabKeyForm(configuredStatus, inputRef);
    expect(form.rememberLocked).toBe(false);

    form.setRememberChoice(false);
    form = useTestTabKeyForm(configuredStatus, inputRef);
    expect(form.effectiveRemember).toBe(false);

    form.onDraftChange('');
    form = useTestTabKeyForm(configuredStatus, inputRef);
    expect(form.rememberLocked).toBe(true);
    expect(form.effectiveRemember).toBe(true);
  });
});
