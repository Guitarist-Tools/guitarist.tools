import { useId, useState } from 'react';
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
import { Badge, Button } from '../ui/Primitives';
import styles from './Tone3000Modal.module.css';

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
  const pubKeyId = useId();
  const redirectId = useId();
  const keyHelpId = useId();
  const isSecretKey = config.publishableKey.trim().startsWith('t3k_cs_');

  return (
    <form
      className={styles.settingsBox}
      aria-label="TONE3000 OAuth settings"
      onSubmit={(e) => {
        e.preventDefault();
        if (isSecretKey) return;
        void onSave();
      }}
    >
      <div className={styles.settingsHead}>
        <span className={styles.settingsTitle}>OAuth &amp; API Configuration</span>
        <span className={styles.settingsHint}>
          Optional — leave defaults unless using a custom TONE3000 OAuth client.
        </span>
      </div>
      <div className={styles.settingsFields}>
        <div className={styles.settingsField}>
          <label htmlFor={pubKeyId}>Publishable Key</label>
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
              ? 'Use a Publishable Key (t3k_pub_…), never a Secret Key (t3k_cs_…).'
              : 'Public client ID starting with t3k_pub_…'}
          </span>
        </div>
        <div className={styles.settingsField}>
          <label htmlFor={redirectId}>Redirect URI</label>
          <input
            id={redirectId}
            type="text"
            inputMode="url"
            className={styles.textInput}
            placeholder="http://localhost:3001 or auto"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            value={config.redirectUri}
            onChange={(e) => onChangeConfig({ ...config, redirectUri: e.target.value })}
          />
          <span className={styles.fieldHelpText}>
            Use your OAuth callback URL, or &quot;auto&quot; on desktop if port 3001 is busy.
          </span>
        </div>
      </div>
      <div className={styles.settingsActions}>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={isSecretKey}>
          Save Settings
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
  return (
    <div className={styles.signInWrap}>
      <div className={styles.signInHero}>
        <div className={styles.signInBadgeIcon} aria-hidden="true">
          <span className="material-symbols-outlined">cloud_download</span>
        </div>
        <h3 className={styles.signInTitle}>Connect to TONE3000</h3>
        <p className={styles.signInSubtitle}>
          Sign in with your free TONE3000 account via OAuth PKCE to browse community NAM amp
          captures &amp; Cabinet IRs, audition them live on your rig, and save favorites offline.
        </p>

        <div className={styles.featureStrip}>
          <div className={styles.featureTile}>
            <span className="material-symbols-outlined" aria-hidden="true">
              search
            </span>
            <div>
              <strong>Search &amp; Filter</strong>
              <span>Amps, full rigs, pedals, NAM A2 &amp; .wav IRs</span>
            </div>
          </div>
          <div className={styles.featureTile}>
            <span className="material-symbols-outlined" aria-hidden="true">
              hearing
            </span>
            <div>
              <strong>Instant Live Audition</strong>
              <span>Preview on your rig — reverts automatically on close</span>
            </div>
          </div>
          <div className={styles.featureTile}>
            <span className="material-symbols-outlined" aria-hidden="true">
              library_add_check
            </span>
            <div>
              <strong>Offline Rig Library</strong>
              <span>Save captures locally and sync them with your rigs</span>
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
            {authBusy ? 'Waiting for Browser Sign-In…' : 'Sign In with TONE3000'}
          </Button>
          {authBusy && (
            <Button variant="secondary" icon="close" onClick={onCancelSignIn}>
              Cancel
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
            {showSettings ? 'Hide OAuth Settings' : 'Advanced OAuth Settings'}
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
  readonly activeIrId: string | null;
  readonly savedNamIds: ReadonlySet<string>;
  readonly savedIrIds: ReadonlySet<string>;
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
  activeIrId,
  savedNamIds,
  savedIrIds,
  onRetryModels,
  onToggleFavorite,
  onSearchChip,
  onAuditionModel,
  onRevertAudition,
  onSaveModel,
}: ToneDetailProps) {
  const [expandedToneId, setExpandedToneId] = useState<number | null>(null);

  if (!tone) {
    return (
      <div className={styles.emptyDetail}>
        <span className={`material-symbols-outlined ${styles.emptyIcon}`} aria-hidden="true">
          graphic_eq
        </span>
        <p className={styles.emptyTitle}>Select a tone to inspect</p>
        <p className={styles.emptySub}>
          Choose any capture from the list to audition its individual models live or save them into
          your local rig library.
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
      <div className={styles.detailSummary}>
        <div className={styles.detailHeader}>
          <div className={styles.detailTitleCol}>
            <div className={styles.detailTitleRow}>
              <h3 className={styles.detailTitle}>{tone.title}</h3>
            </div>
            <div className={styles.detailByline}>
              <span>
                by <strong>{tone.user.display_name || tone.user.username}</strong> (@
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

          <Button
            variant={tone.is_favorite ? 'secondary' : 'ghost'}
            size="sm"
            icon={tone.is_favorite ? 'star' : 'star_border'}
            className={`${styles.favBtn}${tone.is_favorite ? ` ${styles.favBtnActive}` : ''}`}
            aria-pressed={tone.is_favorite}
            onClick={() => onToggleFavorite(tone)}
          >
            {tone.is_favorite ? 'Favorited' : 'Favorite'}
          </Button>
        </div>

        <div className={styles.detailBadgesRow}>
          <Badge tone={isIr ? 'info' : 'neutral'}>{formatGearBadge(tone.gear)}</Badge>
          {fullRig && <Badge tone="accent">Full Rig (includes cab)</Badge>}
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
                {descExpanded ? 'Show less' : 'Show more'}
              </button>
            )}
          </div>
        )}

        {(tone.makes.length > 0 || tone.tags.length > 0) && (
          <div className={styles.tagRow} aria-label="Makes and tags">
            {tone.makes.slice(0, 4).map((make) => (
              <button
                key={`make-${make}`}
                type="button"
                className={styles.metaChipBtn}
                title={`Search TONE3000 for ${make}`}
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
                title={`Search TONE3000 for #${tag}`}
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
          {isIr ? 'Cabinet Impulse Responses' : 'Capture Models'}
        </span>
        {!loadingModels && !modelsError && (
          <span className={`${styles.modelsCount} mono-tabular`}>{models.length}</span>
        )}
      </div>

      {modelsError && (
        <div className={styles.errorBar} role="alert">
          <span className={styles.errorText}>
            <span className="material-symbols-outlined" aria-hidden="true">
              error
            </span>
            <span>{modelsError}</span>
          </span>
          <Button variant="secondary" size="sm" icon="refresh" onClick={() => onRetryModels(tone)}>
            Retry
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
          <p className={styles.emptyTitle}>No downloadable models</p>
          <p className={styles.emptySub}>This tone entry does not expose downloadable files.</p>
        </div>
      ) : (
        <ul className={styles.scrollList} aria-label="Available models">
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
              : namEnabled && activeNamProfileId === savedId;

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
                    {isAud && <Badge tone="accent">Auditioning</Badge>}
                    {!isAud && isActiveOnRig && <Badge tone="success">Active on Rig</Badge>}
                    {!isAud && !isActiveOnRig && isSaved && <Badge tone="neutral">Saved</Badge>}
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
                    {isBusy ? 'Loading…' : isAud ? 'Revert' : 'Audition'}
                  </Button>
                  <Button
                    variant={isActiveOnRig ? 'secondary' : 'primary'}
                    size="sm"
                    icon={isSaved ? 'check_circle' : 'download'}
                    className={styles.saveActionBtn}
                    disabled={anyBusy}
                    onClick={() => onSaveModel(tone, model)}
                  >
                    {isActiveOnRig ? 'Loaded' : isSaved ? 'Load' : 'Save & Load'}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
