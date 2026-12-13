import { DEFAULT_LOCALE, readStoredLocale, type LocaleCode } from '../i18n/catalog';
import { loadLocaleDictionary, translateFromDict } from '../i18n/loader';
import { en } from '../i18n/locales/en';

export interface OAuthCallbackViewOptions {
  readonly title?: string;
  readonly message?: string;
  readonly error?: string | null;
  readonly canceled?: boolean;
}

/**
 * Renders the standalone TONE3000 Web OAuth completion view inside semantic `<main>` + `<h1>` landmarks.
 */
export function renderOAuthCompleteView(
  rootEl: HTMLElement,
  options?: OAuthCallbackViewOptions,
): void {
  const doc = rootEl.ownerDocument;
  const main = doc.createElement('main');
  main.style.padding = '2rem';
  main.style.fontFamily = 'system-ui, sans-serif';

  const heading = doc.createElement('h1');
  heading.textContent = options?.title ?? en['oauth.title'];

  const msg = doc.createElement('p');
  msg.textContent =
    options?.message ??
    (options?.canceled
      ? en['oauth.canceled']
      : options?.error
        ? translateFromDict(en, 'oauth.error', { error: options.error })
        : en['oauth.complete']);

  main.append(heading, msg);
  rootEl.replaceChildren(main);
}

/**
 * Renders the TONE3000 Web OAuth callback status using the user's stored locale
 * (lazily loading the non-English dictionary only when needed).
 */
export async function renderLocalizedOAuthCompleteView(
  rootEl: HTMLElement,
  options?: {
    readonly error?: string | null;
    readonly canceled?: boolean;
    readonly locale?: LocaleCode;
  },
): Promise<void> {
  const locale = options?.locale ?? readStoredLocale();
  const dict =
    locale === DEFAULT_LOCALE
      ? en
      : await loadLocaleDictionary(locale).catch(() => en);

  if (rootEl.ownerDocument?.documentElement) {
    rootEl.ownerDocument.documentElement.lang = locale;
  }

  const message = options?.canceled
    ? translateFromDict(dict, 'oauth.canceled')
    : options?.error
      ? translateFromDict(dict, 'oauth.error', { error: options.error })
      : translateFromDict(dict, 'oauth.complete');

  renderOAuthCompleteView(rootEl, {
    title: translateFromDict(dict, 'oauth.title'),
    message,
  });
}
