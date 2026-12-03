import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { TabPlaybackEngine } from '../audio/guitarSynth';
import { RigBoardView } from '../components/rig/RigBoardView';
import rigStyles from '../components/rig/RigBuilder.module.css';
import { Badge, Button, Card } from '../components/ui/Primitives';
import {
  clonePedalboardConfig,
  RIG_PRESETS,
  type PedalboardConfig,
} from '../domain/pedalboard';
import { DEFAULT_LOCALE, normalizeLocale, type LocaleCode } from '../i18n/catalog';
import {
  getCachedDictionary,
  loadLocaleDictionary,
  translateFromDict,
  type InterpolationVars,
} from '../i18n/loader';
import { en, type TranslationDictionary, type TranslationKey } from '../i18n/locales/en';
import { I18nContext, useI18n, type I18nContextValue } from '../i18n/useI18n';
import {
  attachProportionalStage,
  getActiveMockLocale,
  subscribeMockLocale,
} from './landingMockShell';

export type RigAuditionAction = 'riff' | 'chord';

function LandingI18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<LocaleCode>(() => getActiveMockLocale());
  const [asyncDict, setAsyncDict] = useState<{
    readonly locale: LocaleCode;
    readonly dict: TranslationDictionary;
  }>(() => ({
    locale: DEFAULT_LOCALE,
    dict: getCachedDictionary(getActiveMockLocale()) ?? en,
  }));
  const seqRef = useRef(0);

  useEffect(() => {
    return subscribeMockLocale((nextLocale) => {
      setLocaleState(nextLocale);
    });
  }, []);

  useEffect(() => {
    if (getCachedDictionary(locale)) return;
    const seq = ++seqRef.current;
    void loadLocaleDictionary(locale)
      .then((loaded) => {
        if (seqRef.current === seq) {
          setAsyncDict({ locale, dict: loaded });
        }
      })
      .catch(() => {
        if (seqRef.current === seq) {
          setAsyncDict({ locale: DEFAULT_LOCALE, dict: en });
        }
      });
  }, [locale]);

  const setLocale = useCallback((next: LocaleCode) => {
    setLocaleState(normalizeLocale(next));
  }, []);

  const activeDict =
    getCachedDictionary(locale) ?? (asyncDict.locale === locale ? asyncDict.dict : en);

  const t = useCallback(
    (key: TranslationKey, vars?: InterpolationVars) => translateFromDict(activeDict, key, vars),
    [activeDict],
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale: locale || DEFAULT_LOCALE,
      isLoadingLocale: false,
      setLocale,
      t,
    }),
    [locale, setLocale, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

const PRACTICE_ITEMS: ReadonlyArray<{ readonly icon: string; readonly key: TranslationKey }> = [
  { icon: 'play_circle', key: 'nav.today' },
  { icon: 'graphic_eq', key: 'nav.exercises' },
  { icon: 'tune', key: 'nav.builder' },
  { icon: 'queue_music', key: 'nav.tabs' },
  { icon: 'bar_chart', key: 'nav.statistics' },
];

const STUDIO_ITEMS: ReadonlyArray<{
  readonly icon: string;
  readonly key: TranslationKey;
  readonly active?: boolean;
}> = [
  { icon: 'equalizer', key: 'nav.rigBuilder', active: true },
  { icon: 'album', key: 'nav.songs' },
  { icon: 'straighten', key: 'nav.tools' },
  { icon: 'settings', key: 'nav.settings' },
];

function InteractiveRigStudio({
  host,
  initialAction,
}: {
  host: HTMLElement;
  initialAction?: RigAuditionAction;
}) {
  const { t } = useI18n();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<TabPlaybackEngine | null>(null);
  const initialPreset = useMemo(
    () => RIG_PRESETS.find((p) => p.id === 'metal-5153') ?? RIG_PRESETS[0]!,
    [],
  );

  const [selectedPresetId, setSelectedPresetId] = useState<string>(initialPreset.id);
  const [rigNameDraft, setRigNameDraft] = useState<string>(initialPreset.name);
  const [board, setBoard] = useState<PedalboardConfig>(() =>
    clonePedalboardConfig(initialPreset.build()),
  );
  const [namStatus, setNamStatus] = useState<{
    state: 'idle' | 'loading' | 'ready' | 'error';
    message?: string;
  }>({ state: 'idle' });
  const pendingActionRef = useRef<RigAuditionAction | undefined>(initialAction);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    return attachProportionalStage(host, stage, 1140);
  }, [host]);

  useEffect(() => {
    const engine = new TabPlaybackEngine();
    engine.onNamStatus = setNamStatus;
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.configure({
      bars: [],
      baseBpm: 120,
      speedRatio: 1.0,
      pedalboard: board,
      volume: 0.85,
      loopEnabled: false,
      loopRange: null,
    });

    if (pendingActionRef.current) {
      const action = pendingActionRef.current;
      pendingActionRef.current = undefined;
      if (action === 'chord') {
        void engine.auditionCleanChord();
      } else {
        void engine.auditionMetalRiff();
      }
    }
  }, [board]);

  const handleSelectPreset = (presetId: string) => {
    const found = RIG_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setSelectedPresetId(found.id);
    setRigNameDraft(found.name);
    setBoard(clonePedalboardConfig(found.build()));
  };

  return (
    <div ref={stageRef} className="gm-stage">
      <div className="gm-shell">
        <aside className="gm-sidebar" aria-hidden="true">
          <div className="gm-side-brand">
            <img src="./favicon.svg" alt="" width="24" height="24" />
            <span className="gm-side-brand-text">
              guitarist<span className="gm-side-brand-tld">.tools</span>
            </span>
          </div>

          <div className="gm-quick-jump">
            <span className="material-symbols-outlined" aria-hidden="true">
              search
            </span>
            <span className="gm-quick-jump-label">{t('nav.quickJump')}</span>
            <kbd className="gm-quick-jump-kbd">⌘K</kbd>
          </div>

          <div className="gm-nav-group">
            <div className="gm-nav-group-label">{t('nav.group.practice')}</div>
            <ul className="gm-nav-list">
              {PRACTICE_ITEMS.map((item) => (
                <li key={item.key} className="gm-side-link">
                  <span className="material-symbols-outlined" aria-hidden="true">
                    {item.icon}
                  </span>
                  <span>{t(item.key)}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="gm-nav-group">
            <div className="gm-nav-group-label">{t('nav.group.studio')}</div>
            <ul className="gm-nav-list">
              {STUDIO_ITEMS.map((item) => (
                <li
                  key={item.key}
                  className={`gm-side-link${item.active ? ' gm-side-link-active' : ''}`}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    {item.icon}
                  </span>
                  <span>{t(item.key)}</span>
                </li>
              ))}
            </ul>
          </div>
        </aside>

        <div className="gm-workspace gmr-live-workspace">
          <div className={rigStyles.page}>
            <header className={rigStyles.header}>
              <div>
                <span className={rigStyles.kicker}>{t('rig.kicker')}</span>
                <h3 className={rigStyles.title}>{t('rig.title')}</h3>
                <p className={rigStyles.subtitle}>{t('rig.subtitle')}</p>
              </div>

              <div className={rigStyles.headerActions}>
                <Badge
                  tone={
                    namStatus.state === 'ready'
                      ? 'success'
                      : namStatus.state === 'error'
                        ? 'danger'
                        : 'neutral'
                  }
                >
                  {namStatus.state === 'ready'
                    ? t('rig.namActive')
                    : namStatus.state === 'loading'
                      ? (namStatus.message ?? t('common.loading'))
                      : t('rig.namReady')}
                </Badge>
                <Button
                  variant="secondary"
                  size="sm"
                  icon="music_note"
                  onClick={() => {
                    void engineRef.current?.auditionCleanChord();
                  }}
                >
                  {t('rig.auditionChord')}
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  icon="electric_bolt"
                  onClick={() => {
                    void engineRef.current?.auditionMetalRiff();
                  }}
                >
                  {t('rig.auditionRiff')}
                </Button>
              </div>
            </header>

            <Card>
              <div className={rigStyles.presetBar}>
                <div className={rigStyles.presetFields}>
                  <label className={rigStyles.fieldCol}>
                    <span>
                      {t('rig.presets')} ({RIG_PRESETS.length})
                    </span>
                    <select
                      value={selectedPresetId}
                      onChange={(e) => handleSelectPreset(e.target.value)}
                    >
                      {RIG_PRESETS.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {preset.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className={rigStyles.fieldCol} style={{ flex: 1, minInlineSize: '12rem' }}>
                    <span>{t('rig.rigName')}</span>
                    <input
                      type="text"
                      value={rigNameDraft}
                      onChange={(e) => setRigNameDraft(e.target.value)}
                    />
                  </label>
                </div>

                <div className={rigStyles.presetActions}>
                  <Button variant="primary" size="sm" icon="save" disabled>
                    {t('rig.saveRig')}
                  </Button>
                  <Button variant="secondary" size="sm" icon="content_copy" disabled>
                    {t('rig.saveAsNew')}
                  </Button>
                  <Button variant="danger" size="sm" icon="delete" disabled>
                    {t('common.delete')}
                  </Button>
                </div>
              </div>
            </Card>

            <RigBoardView board={board} namStatus={namStatus} onChangeBoard={setBoard} />
          </div>
        </div>
      </div>
    </div>
  );
}

export function LandingRigApp({
  host,
  initialAction,
}: {
  host: HTMLElement;
  initialAction?: RigAuditionAction;
}) {
  return (
    <LandingI18nProvider>
      <InteractiveRigStudio host={host} initialAction={initialAction} />
    </LandingI18nProvider>
  );
}
