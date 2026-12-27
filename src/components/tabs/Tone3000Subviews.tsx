import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import {
  formatCompactCount,
  formatGearBadge,
  isToneFullRig,
  isToneIr,
  tone3000SavedIrId,
  tone3000SavedNamId,
  type T3kConfig,
  type T3kModel,
  type T3kTone,
} from '../../audio/tone3000Client';
import { useI18n } from '../../i18n/useI18n';
import { Badge, Button, SegmentedControl } from '../ui/Primitives';
import styles from './Tone3000Modal.module.css';

const RELEASES_URL = 'https://github.com/Guitarist-Tools/guitarist.tools/releases/latest';
const TONE3000_SITE_URL = 'https://www.tone3000.com/';

/**
 * Shown in the static Web app (GitHub Pages) when opening TONE3000.
 * Explains that TONE3000 sign-in and direct downloads run in the native Desktop and Mobile apps,
 * mirroring TrackExtractionWebGate and JamModeWebGate.
 */
export function Tone3000WebGateView() {
  const { t } = useI18n();
  return (
    <div className={styles.webGateWrap}>
      <div className={styles.webGateHeader}>
        <span className={styles.webGateIcon} aria-hidden="true">
          <span className="material-symbols-outlined">cloud_download</span>
        </span>
        <div className={styles.webGateHeadingCol}>
          <div className={styles.webGateTitleRow}>
            <h3 className={styles.webGateTitle}>{t('tone3k.webGateTitle')}</h3>
            <Badge tone="info">{t('tone3k.webGateBadge')}</Badge>
          </div>
          <p className={styles.webGateDesc}>{t('tone3k.webGateDesc')}</p>
        </div>
      </div>

      <div className={styles.webGatePlatforms}>
        <div className={styles.webGatePlatformCard}>
          <div className={styles.webGatePlatformHead}>
            <span className="material-symbols-outlined" aria-hidden="true">
              desktop_windows
            </span>
            <div>
              <strong>{t('tone3k.webGateDesktopTitle')}</strong>
              <span className={styles.webGatePlatformMeta}>
                {t('tone3k.webGateDesktopPlatforms')}
              </span>
            </div>
          </div>
          <p>{t('tone3k.webGateDesktopBody')}</p>
        </div>

        <div className={styles.webGatePlatformCard}>
          <div className={styles.webGatePlatformHead}>
            <span className="material-symbols-outlined" aria-hidden="true">
              smartphone
            </span>
            <div>
              <strong>{t('tone3k.webGateMobileTitle')}</strong>
              <span className={styles.webGatePlatformMeta}>
                {t('tone3k.webGateMobilePlatforms')}
              </span>
            </div>
          </div>
          <p>{t('tone3k.webGateMobileBody')}</p>
        </div>
      </div>

      <details className={styles.webGateDetails}>
        <summary>{t('songs.technicalDetails')}</summary>
        <p>{t('tone3k.webGateReasonSecurity')}</p>
        <p>{t('tone3k.webGateReasonLibrary')}</p>
        <p>{t('tone3k.webGateReasonManual')}</p>
      </details>

      <div className={styles.webGateActions}>
        <a
          href={RELEASES_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={styles.webGatePrimaryLink}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            download
          </span>
          <span>{t('tone3k.webGateDownloadBtn')}</span>
        </a>
        <a
          href={TONE3000_SITE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={styles.webGateSecondaryLink}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            open_in_new
          </span>
          <span>{t('tone3k.webGateBrowseSiteBtn')}</span>
        </a>
      </div>
    </div>
  );
}

interface ApiSettingsPanelProps {
  readonly config: T3kConfig;
  readonly onChangeConfig: (next: T3kConfig) => void;
  readonly onSave: () => Promise<void>;
  readonly onCancel: () => void;
}

export function Tone3000ApiSettingsPanel({
  config,
  onChangeConfig,
  onSave,
  onCancel,
}: ApiSettingsPanelProps) {
  const { t } = useI18n();
  const pubKeyId = useId();
  const redirectId = useId();
  const keyHelpId = useId();
  const isSecretKey = config.publishableKey.trim().startsWith('t3k_cs_');

  return (
    <form
      className={styles.settingsBox}
      aria-label={t('ui.toneAdvanced')}
      onSubmit={(e) => {
        e.preventDefault();
        if (isSecretKey) return;
        void onSave();
      }}
    >
      <div className={styles.settingsHead}>
        <span className={styles.settingsTitle}>{t('ui.toneAdvanced')}</span>
        <span className={styles.settingsHint}>
          {t('ui.oauthHint')}
        </span>
      </div>
      <div className={styles.settingsFields}>
        <div className={styles.settingsField}>
          <label htmlFor={pubKeyId}>{t('ui.oauthKey')}</label>
          <input
            id={pubKeyId}
            type="text"
            className={styles.textInput}
            placeholder="t3k_pub_…"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={isSecretKey || undefined}
            aria-describedby={keyHelpId}
            value={config.publishableKey}
            onChange={(e) => onChangeConfig({ ...config, publishableKey: e.target.value })}
          />
          <span
            id={keyHelpId}
            className={isSecretKey ? styles.fieldErrorText : styles.fieldHelpText}
          >
            {isSecretKey
              ? t('ui.oauthSecret')
              : 't3k_pub_…'}
          </span>
        </div>
        <div className={styles.settingsField}>
          <label htmlFor={redirectId}>{t('ui.redirect')}</label>
          <input
            id={redirectId}
            type="text"
            inputMode="url"
            className={styles.textInput}
            placeholder={t('tone3k.redirectPlaceholder')}
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            value={config.redirectUri}
            onChange={(e) => onChangeConfig({ ...config, redirectUri: e.target.value })}
          />
          <span className={styles.fieldHelpText}>
            {t('ui.oauthCallback')}
          </span>
        </div>
      </div>
      <div className={styles.settingsActions}>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={isSecretKey}>
          {t('ui.saveSettings')}
        </Button>
      </div>
    </form>
  );
}

interface SignInViewProps {
  readonly authBusy: boolean;
  readonly authError: string | null;
  readonly config: T3kConfig;
  readonly showSettings: boolean;
  readonly onToggleSettings: () => void;
  readonly onChangeConfig: (next: T3kConfig) => void;
  readonly onSaveConfig: () => Promise<void>;
  readonly onSignIn: () => Promise<void>;
  readonly onCancelSignIn: () => void;
}

export function Tone3000SignInView({
  authBusy,
  authError,
  config,
  showSettings,
  onToggleSettings,
  onChangeConfig,
  onSaveConfig,
  onSignIn,
  onCancelSignIn,
}: SignInViewProps) {
  const { t } = useI18n();
  return (
    <div className={styles.signInWrap}>
      <div className={styles.signInHero}>
        <div className={styles.signInBadgeIcon} aria-hidden="true">
          <span className="material-symbols-outlined">cloud_download</span>
        </div>
        <h3 className={styles.signInTitle}>{t('ui.toneConnect')}</h3>
        <p className={styles.signInSubtitle}>
          {t('ui.toneIntro')}
        </p>

        <div className={styles.featureStrip}>
          <div className={styles.featureTile}>
            <span className="material-symbols-outlined" aria-hidden="true">
              search
            </span>
            <div>
              <strong>{t('common.search')}</strong>
              <span>{t('ui.gearList')}</span>
            </div>
          </div>
          <div className={styles.featureTile}>
            <span className="material-symbols-outlined" aria-hidden="true">
              hearing
            </span>
            <div>
              <strong>{t('ui.tonePreview')}</strong>
              <span>{t('ui.toneRevert')}</span>
            </div>
          </div>
          <div className={styles.featureTile}>
            <span className="material-symbols-outlined" aria-hidden="true">
              library_add_check
            </span>
            <div>
              <strong>{t('ui.toneLibrary')}</strong>
              <span>{t('ui.toneSync')}</span>
            </div>
          </div>
        </div>

        {authError && (
          <div className={styles.errorBar} role="alert">
            <span className={styles.errorText}>
              <span className="material-symbols-outlined" aria-hidden="true">
                error
              </span>
              <span>{authError}</span>
            </span>
          </div>
        )}

        <div className={styles.signInCtaRow}>
          <Button
            variant="primary"
            icon={authBusy ? 'hourglass_top' : 'login'}
            disabled={authBusy}
            onClick={() => void onSignIn()}
          >
            {t(authBusy ? 'ui.toneWait' : 'ui.toneSignIn')}
          </Button>
          {authBusy && (
            <Button variant="secondary" icon="close" onClick={onCancelSignIn}>
              {t('common.cancel')}
            </Button>
          )}
        </div>

        <div className={styles.signInAdvancedRow}>
          <Button
            variant="ghost"
            size="sm"
            icon="tune"
            aria-expanded={showSettings}
            onClick={onToggleSettings}
          >
            {t(showSettings ? 'ui.toneHide' : 'ui.toneAdvanced')}
          </Button>
        </div>
      </div>

      {showSettings && (
        <Tone3000ApiSettingsPanel
          config={config}
          onChangeConfig={onChangeConfig}
          onSave={onSaveConfig}
          onCancel={onToggleSettings}
        />
      )}
    </div>
  );
}

export function Tone3000FeedSkeleton() {
  return (
    <div className={`${styles.scrollList} ${styles.skeletonHost}`} aria-busy="true" aria-hidden="true">
      {Array.from({ length: 6 }, (_, idx) => (
        <div key={idx} className={styles.skeletonCard}>
          <div className={styles.skeletonCardTop}>
            <span className={styles.skeletonTitle} />
            <span className={styles.skeletonChip} />
          </div>
          <span className={styles.skeletonMeta} />
        </div>
      ))}
    </div>
  );
}

export function Tone3000ModelsSkeleton() {
  return (
    <div className={`${styles.scrollList} ${styles.skeletonHost}`} aria-busy="true" aria-hidden="true">
      {Array.from({ length: 4 }, (_, idx) => (
        <div key={idx} className={styles.skeletonModelRow}>
          <div className={styles.skeletonModelInfo}>
            <span className={styles.skeletonTitle} />
            <span className={styles.skeletonMetaShort} />
          </div>
          <div className={styles.skeletonModelBtns}>
            <span className={styles.skeletonBtn} />
            <span className={styles.skeletonBtn} />
          </div>
        </div>
      ))}
    </div>
  );
}

interface CompactAccountMenuProps {
  readonly username: string;
  readonly authBusy: boolean;
  readonly busyModelId: number | null;
  readonly showSettings: boolean;
  readonly onPickInBrowser: () => void;
  readonly onToggleSettings: () => void;
  readonly onSignOut: () => void;
}

export function Tone3000CompactAccountMenu({
  username,
  authBusy,
  busyModelId,
  showSettings,
  onPickInBrowser,
  onToggleSettings,
  onSignOut,
}: CompactAccountMenuProps) {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const pendingOpenFocusRef = useRef<'first' | 'last'>('first');
  const menuId = useId();

  const getEnabledMenuItems = (): HTMLButtonElement[] => {
    const menu = menuRef.current;
    if (!menu) return [];
    return Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).filter(
      (el) => !el.disabled && el.getAttribute('aria-disabled') !== 'true',
    );
  };

  useEffect(() => {
    if (!menuOpen) return;
    const items = getEnabledMenuItems();
    const initial = pendingOpenFocusRef.current === 'last' ? items[items.length - 1] : items[0];
    pendingOpenFocusRef.current = 'first';
    initial?.focus({ preventScroll: true });

    const onPointerDown = (ev: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        setMenuOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
        return;
      }
      if (ev.key === 'Tab') {
        if (menuRef.current?.contains(ev.target as Node)) {
          triggerRef.current?.focus({ preventScroll: true });
        }
        setMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [menuOpen]);

  const handleMenuKeyDown = (ev: ReactKeyboardEvent<HTMLDivElement>) => {
    if (ev.key === 'Tab') {
      if (menuRef.current?.contains(ev.target as Node)) {
        triggerRef.current?.focus({ preventScroll: true });
      }
      setMenuOpen(false);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(ev.key)) return;
    const items = getEnabledMenuItems();
    if (items.length === 0) return;

    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      ev.key === 'Home'
        ? 0
        : ev.key === 'End'
          ? items.length - 1
          : current < 0
            ? ev.key === 'ArrowUp'
              ? items.length - 1
              : 0
            : (current + (ev.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;

    ev.preventDefault();
    ev.stopPropagation();
    items[next]?.focus({ preventScroll: true });
  };

  return (
    <div ref={wrapRef} className={styles.accountMenuWrap}>
      <button
        ref={triggerRef}
        type="button"
        className={styles.accountMenuTrigger}
        aria-label={`@${username} — ${t('tone3k.accountMenuAria')}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? menuId : undefined}
        title={t('tone3k.signedInTitle', { username })}
        onClick={() => {
          pendingOpenFocusRef.current = 'first';
          setMenuOpen((prev) => !prev);
        }}
        onKeyDown={(ev) => {
          if (!menuOpen && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')) {
            ev.preventDefault();
            pendingOpenFocusRef.current = ev.key === 'ArrowUp' ? 'last' : 'first';
            setMenuOpen(true);
          }
        }}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          account_circle
        </span>
        <span className={styles.accountMenuUser}>@{username}</span>
        <span className="material-symbols-outlined" aria-hidden="true">
          {menuOpen ? 'expand_less' : 'expand_more'}
        </span>
      </button>

      {menuOpen && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={t('tone3k.accountMenuAria')}
          className={styles.accountMenuPopover}
          onKeyDown={handleMenuKeyDown}
        >
          {!authBusy && (
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={styles.accountMenuItem}
              onClick={() => {
                setMenuOpen(false);
                onPickInBrowser();
              }}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                open_in_new
              </span>
              <span>{t('tone3k.pickInBrowser')}</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={styles.accountMenuItem}
            onClick={() => {
              setMenuOpen(false);
              onToggleSettings();
            }}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              settings
            </span>
            <span>{showSettings ? t('ui.toneHide') : t('tone3k.oauthTitle')}</span>
          </button>
          <div className={styles.accountMenuDivider} role="separator" />
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={`${styles.accountMenuItem} ${styles.accountMenuDanger}`}
            disabled={busyModelId !== null}
            onClick={() => {
              setMenuOpen(false);
              onSignOut();
            }}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              logout
            </span>
            <span>{t('tone3k.signOut')}</span>
          </button>
        </div>
      )}
    </div>
  );
}

interface ToneDetailProps {
  readonly tone: T3kTone | null;
  readonly models: readonly T3kModel[];
  readonly loadingModels: boolean;
  readonly modelsError: string | null;
  readonly busyModelId: number | null;
  readonly auditionNamModelId?: number;
  readonly auditionIrModelId?: number;
  readonly namEnabled: boolean;
  readonly cabEnabled: boolean;
  readonly activeNamProfileId: string | null;
  readonly activeNamPedalProfileIds?: ReadonlySet<string>;
  readonly activeIrId: string | null;
  readonly placementTarget?: 'amp' | 'pre-pedal' | 'post-pedal';
  readonly onChangePlacementTarget?: (target: 'amp' | 'pre-pedal' | 'post-pedal') => void;
  readonly savedNamIds: ReadonlySet<string>;
  readonly savedIrIds: ReadonlySet<string>;
  readonly showMobileBackBar?: boolean;
  readonly backBtnRef?: RefObject<HTMLButtonElement | null>;
  readonly onBackToResults?: () => void;
  readonly onRetryModels: (tone: T3kTone) => void;
  readonly onToggleFavorite: (tone: T3kTone) => void;
  readonly onSearchChip: (term: string) => void;
  readonly onAuditionModel: (tone: T3kTone, model: T3kModel) => void;
  readonly onRevertAudition: () => void;
  readonly onSaveModel: (tone: T3kTone, model: T3kModel) => void;
}

export function Tone3000ToneDetail({
  tone,
  models,
  loadingModels,
  modelsError,
  busyModelId,
  auditionNamModelId,
  auditionIrModelId,
  namEnabled,
  cabEnabled,
  activeNamProfileId,
  activeNamPedalProfileIds,
  activeIrId,
  placementTarget = 'amp',
  onChangePlacementTarget,
  savedNamIds,
  savedIrIds,
  showMobileBackBar = false,
  backBtnRef,
  onBackToResults,
  onRetryModels,
  onToggleFavorite,
  onSearchChip,
  onAuditionModel,
  onRevertAudition,
  onSaveModel,
}: ToneDetailProps) {
  const { t } = useI18n();
  const [expandedToneId, setExpandedToneId] = useState<number | null>(null);
  const detailScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    detailScrollRef.current?.scrollTo({ top: 0 });
  }, [tone?.id]);

  if (!tone) {
    return (
      <div className={styles.emptyDetail}>
        <span className={`material-symbols-outlined ${styles.emptyIcon}`} aria-hidden="true">
          graphic_eq
        </span>
        <p className={styles.emptyTitle}>{t('ui.toneSelect')}</p>
        <p className={styles.emptySub}>
          {t('ui.toneSelectHelp')}
        </p>
      </div>
    );
  }

  const isIr = isToneIr(tone);
  const fullRig = isToneFullRig(tone);
  const description = tone.description?.trim() ?? '';
  const hasLongDescription = description.length > 220;
  const descExpanded = expandedToneId === tone.id;

  return (
    <div className={styles.detailWrap}>
      {showMobileBackBar && onBackToResults && (
        <div className={styles.mobileDetailTopBar} data-t3k-mobile-back-bar="true">
          <button
            ref={backBtnRef}
            type="button"
            className={styles.mobileBackBtn}
            onClick={onBackToResults}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              arrow_back
            </span>
            <span>{t('tone3k.backToResults')}</span>
          </button>

          <Button
            variant={tone.is_favorite ? 'secondary' : 'ghost'}
            size="sm"
            icon={tone.is_favorite ? 'star' : 'star_border'}
            className={`${styles.favBtn}${tone.is_favorite ? ` ${styles.favBtnActive}` : ''}`}
            aria-pressed={tone.is_favorite}
            onClick={() => onToggleFavorite(tone)}
          >
            {tone.is_favorite ? t('tone3k.favorited') : t('tone3k.favorite')}
          </Button>
        </div>
      )}

      <div ref={detailScrollRef} className={styles.detailScrollBody} data-t3k-detail-scroll="true">
      <div className={styles.detailSummary}>
        <div className={styles.detailHeader}>
          <div className={styles.detailTitleCol}>
            <div className={styles.detailTitleRow}>
              <h3 className={styles.detailTitle}>{tone.title}</h3>
            </div>
            <div className={styles.detailByline}>
              <span>
                {t('tone3k.byAuthor')}
                <strong>{tone.user.display_name || tone.user.username}</strong> (@
                {tone.user.username})
              </span>
              <span aria-hidden="true">·</span>
              <span className={`${styles.statInline} mono-tabular`}>
                <span className="material-symbols-outlined" aria-hidden="true">
                  download
                </span>
                {formatCompactCount(tone.downloads_count)}
              </span>
              <span className={`${styles.statInline} mono-tabular`}>
                <span className="material-symbols-outlined" aria-hidden="true">
                  star
                </span>
                {formatCompactCount(tone.favorites_count)}
              </span>
            </div>
          </div>

          {!showMobileBackBar && (
            <Button
              variant={tone.is_favorite ? 'secondary' : 'ghost'}
              size="sm"
              icon={tone.is_favorite ? 'star' : 'star_border'}
              className={`${styles.favBtn}${tone.is_favorite ? ` ${styles.favBtnActive}` : ''}`}
              aria-pressed={tone.is_favorite}
              onClick={() => onToggleFavorite(tone)}
            >
              {tone.is_favorite ? t('tone3k.favorited') : t('tone3k.favorite')}
            </Button>
          )}
        </div>

        <div className={styles.detailBadgesRow}>
          <Badge tone={isIr ? 'info' : 'neutral'}>{formatGearBadge(tone.gear)}</Badge>
          {fullRig && <Badge tone="accent">{t('tone3k.fullRigBadge')}</Badge>}
          {tone.a2_models_count > 0 && <Badge tone="info">NAM A2</Badge>}
          {tone.license && <Badge tone="neutral">{tone.license}</Badge>}
        </div>

        {description && (
          <div className={styles.detailDescBlock}>
            <p
              className={`${styles.detailDesc} ${
                hasLongDescription && !descExpanded ? styles.detailDescClamped : ''
              }`}
            >
              {description}
            </p>
            {hasLongDescription && (
              <button
                type="button"
                className={styles.descToggleBtn}
                aria-expanded={descExpanded}
                onClick={() => setExpandedToneId(descExpanded ? null : tone.id)}
              >
                {descExpanded ? t('tone3k.showLess') : t('tone3k.showMore')}
              </button>
            )}
          </div>
        )}

        {(tone.makes.length > 0 || tone.tags.length > 0) && (
          <div className={styles.tagRow} role="group" aria-label={t('tone3k.makesAndTagsAria')}>
            {tone.makes.slice(0, 4).map((make) => (
              <button
                key={`make-${make}`}
                type="button"
                className={styles.metaChipBtn}
                title={t('tone3k.searchForTitle', { term: make })}
                onClick={() => onSearchChip(make)}
              >
                {make}
              </button>
            ))}
            {tone.tags.slice(0, 6).map((tag) => (
              <button
                key={`tag-${tag}`}
                type="button"
                className={styles.tagChipBtn}
                title={t('tone3k.searchForTitle', { term: `#${tag}` })}
                onClick={() => onSearchChip(tag)}
              >
                #{tag}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className={styles.modelsSectionHead}>
        <span className={styles.modelsHeading}>
          {isIr ? t('tone3k.cabIrHeading') : t('tone3k.captureModelsHeading')}
        </span>
        {!loadingModels && !modelsError && (
          <span className={`${styles.modelsCount} mono-tabular`}>{models.length}</span>
        )}
      </div>

      {!isIr && onChangePlacementTarget && (
        <div style={{ padding: '0 0.75rem 0.5rem' }}>
          <SegmentedControl<'pre-pedal' | 'amp' | 'post-pedal'>
            ariaLabel={t('tone3k.placementAria')}
            value={placementTarget}
            onChange={onChangePlacementTarget}
            options={[
              { value: 'pre-pedal', label: t('tone3k.placePre') },
              { value: 'amp', label: t('tone3k.placeAmp') },
              { value: 'post-pedal', label: t('tone3k.placePost') },
            ]}
          />
        </div>
      )}

      {modelsError && (
        <div className={styles.errorBar} role="alert">
          <span className={styles.errorText}>
            <span className="material-symbols-outlined" aria-hidden="true">
              error
            </span>
            <span>{modelsError}</span>
          </span>
          <Button variant="secondary" size="sm" icon="refresh" onClick={() => onRetryModels(tone)}>
            {t('common.retry')}
          </Button>
        </div>
      )}

      {loadingModels ? (
        <Tone3000ModelsSkeleton />
      ) : modelsError ? null : models.length === 0 ? (
        <div className={styles.emptyModels}>
          <span className={`material-symbols-outlined ${styles.emptyIcon}`} aria-hidden="true">
            inventory_2
          </span>
          <p className={styles.emptyTitle}>{t('ui.noModels')}</p>
        </div>
      ) : (
        <ul className={styles.scrollList} aria-label={t('tone3k.availableModelsAria')}>
          {models.map((model) => {
            const isBusy = busyModelId === model.id;
            const anyBusy = busyModelId !== null;
            const isAud = isIr
              ? auditionIrModelId === model.id
              : auditionNamModelId === model.id;
            const savedId = isIr ? tone3000SavedIrId(model.id) : tone3000SavedNamId(model.id);
            const isSaved = isIr ? savedIrIds.has(savedId) : savedNamIds.has(savedId);
            const isActiveOnRig = isIr
              ? cabEnabled && activeIrId === savedId
              : (namEnabled && activeNamProfileId === savedId) ||
                Boolean(activeNamPedalProfileIds?.has(savedId));

            return (
              <li
                key={model.id}
                className={`${styles.modelRow} ${
                  isAud
                    ? styles.modelRowAuditioning
                    : isActiveOnRig
                      ? styles.modelRowActive
                      : ''
                }`}
              >
                <div className={styles.modelInfo}>
                  <div className={styles.modelNameRow}>
                    <span className={styles.modelName}>{model.name}</span>
                    {isAud && <Badge tone="accent">{t('tone3k.auditioningBadge')}</Badge>}
                    {!isAud && isActiveOnRig && <Badge tone="success">{t('tone3k.activeOnRigBadge')}</Badge>}
                    {!isAud && !isActiveOnRig && isSaved && <Badge tone="neutral">{t('common.saved')}</Badge>}
                  </div>
                  <div className={styles.modelMetaRow}>
                    {model.size && (
                      <span className={styles.modelMetaTag}>{model.size.toUpperCase()}</span>
                    )}
                    {model.architecture_version && (
                      <span className={styles.modelMetaTag}>
                        NAM A{model.architecture_version}
                      </span>
                    )}
                  </div>
                </div>

                <div className={styles.modelActions}>
                  <Button
                    variant={isAud ? 'secondary' : 'ghost'}
                    size="sm"
                    icon={isBusy ? 'hourglass_top' : isAud ? 'undo' : 'hearing'}
                    className={styles.auditionActionBtn}
                    disabled={anyBusy}
                    onClick={() => {
                      if (isAud) onRevertAudition();
                      else onAuditionModel(tone, model);
                    }}
                  >
                    {isBusy ? t('common.loading') : isAud ? t('tone3k.revert') : t('tone3k.auditionBtn')}
                  </Button>
                  <Button
                    variant={isActiveOnRig ? 'secondary' : 'primary'}
                    size="sm"
                    icon={isSaved ? 'check_circle' : 'download'}
                    className={styles.saveActionBtn}
                    disabled={anyBusy}
                    onClick={() => onSaveModel(tone, model)}
                  >
                    {isActiveOnRig ? t('rig.catalogLoaded') : isSaved ? t('tone3k.loadBtn') : t('tone3k.saveAndLoadBtn')}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      </div>
    </div>
  );
}
