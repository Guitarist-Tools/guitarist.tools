import { useMemo } from 'react';
import {
  BEND_INTERVALS,
  getAvailableBendNoteOptions,
  isBendStringSelected,
  sanitizeBendStringFilterForMode,
  toggleBendStringInFilter,
  type BendIntervalId,
  type BendMode,
  type BendOrderMode,
  type BendPrecisionId,
  type BendStringFilter,
  type BendStringIndex,
} from '../../domain/bending';
import { BEND_CURVE_SHAPES, type BendCurveShapeId } from '../../domain/bendCurve';
import { LEGATO_DRILLS, type LegatoDrillId } from '../../domain/legato';
import { NOTES, SCALE_DEFINITIONS } from '../../domain/music';
import { RHYTHM_PATTERNS, type RhythmPatternId } from '../../domain/rhythm';
import { getHeatmapSettings, type ExerciseWidgetConfig } from '../../domain/routineWidgets';
import { getFolderBreadcrumbs, type CustomTabDocument, type TabFolder } from '../../domain/tabBuilder';
import { getActiveDocumentTrack, getDocumentTracks } from '../../domain/tabTracks';
import { ExerciseFields } from '../exercises/ExerciseFields';
import { AdvancedHeatmapFields } from '../exercises/AdvancedHeatmap';
import {
  clampSongPlaybackRate,
  DEFAULT_SONG_PLAYBACK_RATE,
  MAX_SONG_PLAYBACK_RATE,
  MIN_SONG_PLAYBACK_RATE,
} from '../../domain/trackStudioPrefs';
import { getTuningStringLabels } from '../../domain/tuning';
import type { ScaleType } from '../../domain/types';
import { usePractice } from '../../state/store';
import { STANDARD_SONG_SECTION_OPTIONS } from '../../tracks/songSectionMath';
import {
  collectSongSectionOptions,
  normalizeSongTokens,
  type SyncedTabCandidate,
} from '../../tracks/tabSyncMath';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import type { TrackJobRecord } from '../../tracks/types';
import type { TranslationKey } from '../../i18n/locales/en';
import { songSectionLabel } from '../../i18n/songSectionLabels';
import { useI18n } from '../../i18n/useI18n';
import styles from './BlockEditorModal.module.css';

interface WidgetConfigFieldsProps {
  readonly legend: string;
  readonly widget: ExerciseWidgetConfig;
  readonly extractedSongs: readonly TrackJobRecord[];
  readonly tabCandidates?: readonly SyncedTabCandidate[];
  readonly libraryTabs?: readonly CustomTabDocument[];
  readonly tabFolders?: readonly TabFolder[];
  readonly onChange: (next: ExerciseWidgetConfig) => void;
}

const BEND_STEPS: Record<BendIntervalId, string> = {
  quarter: '¼',
  half: '½',
  full: '1',
  'one-half': '1½',
  'two-step': '2',
};

const CURVE_LABELS: Record<BendCurveShapeId, TranslationKey> = {
  'bend-hold': 'bend.curve.hold',
  'bend-release': 'bend.curve.bendRel',
  'pre-bend-release': 'bend.curve.preBend',
  vibrato: 'bend.curve.vibrato',
};

const EMPTY_TAB_CANDIDATES: readonly SyncedTabCandidate[] = [];
const EMPTY_LIBRARY_TABS: readonly CustomTabDocument[] = [];
const EMPTY_TAB_FOLDERS: readonly TabFolder[] = [];

/** Renders widget-specific configuration controls inside `BlockEditorModal`. */
export function WidgetConfigFields({
  legend,
  widget,
  extractedSongs,
  tabCandidates = EMPTY_TAB_CANDIDATES,
  libraryTabs = EMPTY_LIBRARY_TABS,
  tabFolders = EMPTY_TAB_FOLDERS,
  onChange,
}: WidgetConfigFieldsProps) {
  const { t, locale } = useI18n();
  const { data } = usePractice();
  const guitarTuning = data.guitarTuning;
  const tuningStringLabels = useMemo(() => getTuningStringLabels(guitarTuning), [guitarTuning]);
  const legatoStringOptions = useMemo(
    () =>
      tuningStringLabels.map((label, idx) => ({
        value: idx,
        label: t('chords.editor.string', { index: idx + 1, note: label }),
      })),
    [t, tuningStringLabels],
  );
  const selectedSongTitle = widget.type === 'song' ? widget.songTitle ?? '' : '';
  const selectedSongArtist = widget.type === 'song' ? widget.artist ?? '' : '';
  const selectedJob =
    widget.type === 'song' && widget.trackJobId
      ? extractedSongs.find((job) => job.id === widget.trackJobId)
      : undefined;

  // Unique tab-only songs (not already represented in extractedSongs) for convenient selection
  const tabOnlySongs = useMemo(() => {
    const extractedNorms = new Set(
      extractedSongs.map((job) => normalizeSongTokens(getTrackDisplayMetadata(job).title).join(' ')),
    );
    const seen = new Set<string>();
    const out: Array<{ key: string; title: string; artist: string }> = [];
    for (const cand of tabCandidates) {
      const norm = normalizeSongTokens(cand.title).join(' ');
      if (!norm || extractedNorms.has(norm) || seen.has(norm)) continue;
      seen.add(norm);
      out.push({ key: `tab:${cand.songId}`, title: cand.title, artist: cand.artist });
    }
    return out;
  }, [extractedSongs, tabCandidates]);

  const tabSectionsForSelectedSong = useMemo(() => {
    if (widget.type !== 'song') return [];
    const lookupTitle = selectedJob
      ? `${getTrackDisplayMetadata(selectedJob).title} ${selectedJob.original_filename}`
      : selectedSongTitle;
    const lookupArtist = selectedJob
      ? getTrackDisplayMetadata(selectedJob).artist ?? selectedSongArtist
      : selectedSongArtist;
    return collectSongSectionOptions(lookupTitle, lookupArtist, tabCandidates);
  }, [widget.type, selectedJob, selectedSongTitle, selectedSongArtist, tabCandidates]);

  if (widget.type === 'timer' || widget.type === 'study') return null;
  if (widget.type === 'tab') {
    const selectedTab = libraryTabs.find((doc) => doc.id === widget.tabId);
    const tracks = selectedTab ? getDocumentTracks(selectedTab) : [];
    const activeTrackId = widget.trackId ?? selectedTab?.activeTrackId ?? tracks[0]?.id ?? '';
    return (
      <fieldset className={styles.cagedBox}>
        <legend className={styles.cagedHeading}>{legend}</legend>
        <div className={styles.cagedCompactRow}>
          <label className={styles.cagedInlineField}>
            <span>{t('stats.source.tab')}</span>
            <select
              value={widget.tabId}
              onChange={(e) => {
                const nextId = e.target.value;
                const doc = libraryTabs.find((item) => item.id === nextId);
                if (!doc) {
                  onChange({ type: 'tab', tabId: '' });
                  return;
                }
                const nextTracks = getDocumentTracks(doc);
                const active = getActiveDocumentTrack(doc);
                onChange({
                  type: 'tab',
                  tabId: doc.id,
                  tabTitle: doc.title,
                  artist: doc.artist || undefined,
                  trackId: active.id,
                  trackName: nextTracks.length > 1 ? active.name : undefined,
                  sourceBpm: doc.bpm,
                });
              }}
            >
              <option value="">{t('ui.loadTab')}…</option>
              {libraryTabs.map((doc) => {
                const crumbs = getFolderBreadcrumbs(tabFolders, doc.folderId);
                const prefix = crumbs.length > 0 ? `${crumbs.map((f) => f.name).join(' / ')} / ` : '';
                const barLabel = t(doc.bars.length === 1 ? 'ramp.bar' : 'ramp.bars');
                return (
                  <option key={doc.id} value={doc.id}>
                    {`${prefix}${doc.title} (${doc.bars.length} ${barLabel} · ${doc.bpm} BPM)`}
                  </option>
                );
              })}
            </select>
          </label>
          {tracks.length > 1 && (
            <label className={styles.cagedInlineField}>
              <span>{t('ui.trackPart')}</span>
              <select
                value={activeTrackId}
                onChange={(e) => {
                  const chosen = tracks.find((item) => item.id === e.target.value);
                  onChange({
                    ...widget,
                    trackId: chosen?.id,
                    trackName: chosen?.name,
                  });
                }}
              >
                {tracks.map((part) => (
                  <option key={part.id} value={part.id}>
                    {part.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </fieldset>
    );
  }
  if (widget.type === 'exercise') {
    return <ExerciseFields workout definition={widget.definition}
      onChange={(definition) => onChange({ type: 'exercise', definition })} />;
  }

  if (widget.type === 'caged') {
    return (
      <fieldset className={styles.cagedBox}>
        <legend className={styles.cagedHeading}>{legend}</legend>
        <div className={styles.cagedCompactRow}>
          <label className={styles.cagedInlineField}>
            <span>{t('chords.transpose.mode')}</span>
            <select
              value={widget.drillMode ?? 'shapes'}
              onChange={(e) =>
                onChange({ ...widget, drillMode: e.target.value as 'shapes' | 'heatmap' })
              }
            >
              <option value="heatmap">{t('exercises.tab.scaleHeatmap')}</option>
              <option value="shapes">{t('exercises.tab.cagedShapes')}</option>
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>{t('tools.key')}</span>
            <select
              value={widget.keyIndex ?? 4}
              onChange={(e) => onChange({ ...widget, keyIndex: Number(e.target.value) })}
            >
              {NOTES.map((n, idx) => (
                <option key={n} value={idx}>
                  {n}
                </option>
              ))}
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>{t('tools.scale')}</span>
            <select
              value={widget.scaleType ?? 'minor-pentatonic'}
              onChange={(e) => onChange({ ...widget, scaleType: e.target.value as ScaleType })}
            >
              {(Object.keys(SCALE_DEFINITIONS) as ScaleType[]).map((key) => (
                <option key={key} value={key}>
                  {t(`builder.scale.${key}`)}
                </option>
              ))}
            </select>
          </label>

          <div className={styles.checkRow}>
            <label className={styles.checkLabel}>
              <input
                type="checkbox"
                checked={widget.showPentatonic ?? true}
                onChange={(e) => onChange({ ...widget, showPentatonic: e.target.checked })}
              />
              {t('tools.pentatonic')}
            </label>
            <label className={styles.checkLabel}>
              <input
                type="checkbox"
                checked={widget.showChord ?? false}
                onChange={(e) => onChange({ ...widget, showChord: e.target.checked })}
              />
              {t('tools.triads')}
            </label>
            <label className={styles.checkLabel}>
              <input
                type="checkbox"
                checked={widget.showBluesNote ?? false}
                onChange={(e) => onChange({ ...widget, showBluesNote: e.target.checked })}
              />
              {t('tools.blueNote')}
            </label>
          </div>
        </div>
      </fieldset>
    );
  }

  if (widget.type === 'gallop') {
    return (
      <fieldset className={styles.cagedBox}>
        <legend className={styles.cagedHeading}>{legend}</legend>
        <div className={styles.cagedCompactRow}>
          <label className={styles.cagedInlineField}>
            <span>{t('rhythm.pattern')}</span>
            <select
              value={widget.patternId}
              onChange={(e) =>
                onChange({ ...widget, patternId: e.target.value as RhythmPatternId })
              }
            >
              {RHYTHM_PATTERNS.map((pat) => (
                <option key={pat.id} value={pat.id}>
                  {t(`builder.rhythm.${pat.id}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </fieldset>
    );
  }

  if (widget.type === 'bending') {
    const bendMode: BendMode = widget.mode ?? 'regular';
    const bendInterval: BendIntervalId | 'mix' = widget.intervalId ?? 'full';
    const bendString: BendStringFilter = sanitizeBendStringFilterForMode(
      widget.stringFilter ?? 'all',
      bendMode,
    );
    const bendAutoAdvance = widget.autoAdvance ?? true;
    const bendCurveShape: BendCurveShapeId = widget.curveShape ?? 'bend-release';
    const seconds = new Intl.NumberFormat(locale, { style: 'unit', unit: 'second' });
    const bendCurveDurationMs = widget.curveDurationMs ?? 3000;
    const noteOptions = getAvailableBendNoteOptions({
      mode: bendMode,
      intervalId: bendInterval,
      stringFilter: bendString,
      tuning: guitarTuning,
    });
    const bendStringChips: readonly { value: 'all' | BendStringIndex; label: string; unisonAllowed: boolean }[] = [
      { value: 'all', label: t('bend.allStrings'), unisonAllowed: true },
      { value: 0, label: `${tuningStringLabels[0] ?? 'e'} (1)`, unisonAllowed: false },
      { value: 1, label: `${tuningStringLabels[1] ?? 'B'} (2)`, unisonAllowed: true },
      { value: 2, label: `${tuningStringLabels[2] ?? 'G'} (3)`, unisonAllowed: true },
      { value: 3, label: `${tuningStringLabels[3] ?? 'D'} (4)`, unisonAllowed: true },
    ];

    return (
      <fieldset className={styles.cagedBox}>
        <legend className={styles.cagedHeading}>{legend}</legend>
        <div className={styles.cagedCompactRow}>
          <label className={styles.cagedInlineField}>
            <span>{t('chords.transpose.mode')}</span>
            <select
              value={bendMode}
              onChange={(e) => {
                const nextMode = e.target.value as BendMode;
                const safeInterval =
                  nextMode === 'unison' &&
                  bendInterval !== 'mix' &&
                  !BEND_INTERVALS.find((b) => b.id === bendInterval)?.supportedInUnison
                    ? 'full'
                    : bendInterval;
                onChange({
                  ...widget,
                  mode: nextMode,
                  intervalId: safeInterval,
                  stringFilter: sanitizeBendStringFilterForMode(bendString, nextMode),
                });
              }}
            >
              <option value="regular">{t('bend.mode.regular')}</option>
              <option value="unison">{t('bend.mode.unison')}</option>
              <option value="curve">{t('bend.mode.curve')}</option>
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>{t('chords.transpose.interval')}</span>
            <select
              value={bendInterval}
              onChange={(e) =>
                onChange({ ...widget, intervalId: e.target.value as BendIntervalId | 'mix' })
              }
            >
              {BEND_INTERVALS.map((spec) => (
                <option
                  key={spec.id}
                  value={spec.id}
                  disabled={bendMode === 'unison' && !spec.supportedInUnison}
                >
                  {BEND_STEPS[spec.id]} (+{spec.cents}¢)
                </option>
              ))}
              <option value="mix">{t('bend.randomMix')}</option>
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>{t('bend.tolerance')}</span>
            <select
              value={widget.precision ?? 'standard'}
              onChange={(e) =>
                onChange({ ...widget, precision: e.target.value as BendPrecisionId })
              }
            >
              <option value="standard">{t('bend.toleranceStandard')}</option>
              <option value="studio">{t('bend.toleranceStudio')}</option>
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>{t('builder.bendOrder')}</span>
            <select
              value={widget.orderMode ?? 'random'}
              onChange={(e) => onChange({ ...widget, orderMode: e.target.value as BendOrderMode })}
            >
              <option value="random">{t('bend.random')}</option>
              <option value="sequential">{t('bend.sequential')}</option>
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>{t('bend.startNote')}</span>
            <select
              value={typeof widget.startMidi === 'number' ? String(widget.startMidi) : ''}
              onChange={(e) =>
                onChange({
                  ...widget,
                  startMidi: e.target.value ? Number(e.target.value) : null,
                })
              }
            >
              <option value="">{t('bend.anyLowest')}</option>
              {noteOptions.map((opt) => (
                <option key={opt.midi} value={opt.midi}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>{t('bend.endNote')}</span>
            <select
              value={typeof widget.endMidi === 'number' ? String(widget.endMidi) : ''}
              onChange={(e) =>
                onChange({
                  ...widget,
                  endMidi: e.target.value ? Number(e.target.value) : null,
                })
              }
            >
              <option value="">{t('bend.anyHighest')}</option>
              {noteOptions.map((opt) => (
                <option key={opt.midi} value={opt.midi}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          {bendMode === 'curve' && (
            <>
              <label className={styles.cagedInlineField}>
                <span>{t('builder.curve')}</span>
                <select
                  value={bendCurveShape}
                  onChange={(e) =>
                    onChange({ ...widget, curveShape: e.target.value as BendCurveShapeId })
                  }
                >
                  {BEND_CURVE_SHAPES.map((shape) => (
                    <option key={shape.id} value={shape.id}>
                      {t(CURVE_LABELS[shape.id])}
                    </option>
                  ))}
                </select>
              </label>

              <label className={styles.cagedInlineField}>
                <span>{t('stats.metric.duration')}</span>
                <select
                  value={String(bendCurveDurationMs)}
                  onChange={(e) =>
                    onChange({ ...widget, curveDurationMs: Number(e.target.value) })
                  }
                >
                  {[2200, 3000, 4000].map((ms) => (
                    <option key={ms} value={ms}>{seconds.format(ms / 1000)}</option>
                  ))}
                </select>
              </label>
            </>
          )}
        </div>

        <div className={styles.cagedInlineField}>
          <span>{t('builder.strings')}</span>
          <div className={styles.chipGroup} role="group" aria-label={t('builder.strings')}>
            {bendStringChips.map((chip) => {
              const disabled = bendMode === 'unison' && !chip.unisonAllowed;
              const active =
                chip.value === 'all'
                  ? bendString === 'all'
                  : isBendStringSelected(bendString, chip.value);
              return (
                <button
                  key={String(chip.value)}
                  type="button"
                  disabled={disabled}
                  aria-pressed={active}
                  className={`${styles.chipBtn} ${active ? styles.chipBtnActive : ''}`}
                  onClick={() => {
                    const nextFilter: BendStringFilter =
                      chip.value === 'all'
                        ? 'all'
                        : toggleBendStringInFilter(bendString, chip.value, bendMode);
                    onChange({ ...widget, stringFilter: nextFilter });
                  }}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className={styles.checkRow}>
          <label className={styles.checkLabel}>
            <input
              type="checkbox"
              checked={bendAutoAdvance}
              onChange={(e) => onChange({ ...widget, autoAdvance: e.target.checked })}
            />
            <span>{t('builder.autoNext')}</span>
          </label>
        </div>
      </fieldset>
    );
  }

  if (widget.type === 'legato') {
    return (
      <fieldset className={styles.cagedBox}>
        <legend className={styles.cagedHeading}>{legend}</legend>
        <div className={styles.cagedCompactRow}>
          <label className={styles.cagedInlineField}>
            <span>{t('builder.pattern')}</span>
            <select
              value={widget.drillId ?? 'hammer-climb'}
              onChange={(e) => onChange({ ...widget, drillId: e.target.value as LegatoDrillId })}
            >
              {LEGATO_DRILLS.map((drill) => (
                <option key={drill.id} value={drill.id}>
                  {t(`builder.legato.${drill.id}`)}
                </option>
              ))}
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>{t('builder.baseFret')}</span>
            <select
              value={widget.baseFret ?? 7}
              onChange={(e) => onChange({ ...widget, baseFret: Number(e.target.value) })}
            >
              {[5, 7, 9, 12].map((fret) => (
                <option key={fret} value={fret}>
                  {t('chords.editor.fret', { fret })}
                </option>
              ))}
            </select>
          </label>

          <label className={styles.cagedInlineField}>
            <span>{t('bass.drill.stringLabel')}</span>
            <select
              value={Math.min(widget.stringIndex ?? 2, Math.max(0, legatoStringOptions.length - 1))}
              onChange={(e) => onChange({ ...widget, stringIndex: Number(e.target.value) })}
            >
              {legatoStringOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </fieldset>
    );
  }

  if (widget.type === 'scale-heatmap') {
    return (
      <fieldset className={styles.cagedBox}>
        <legend className={styles.cagedHeading}>{legend}</legend>
        <AdvancedHeatmapFields
          value={getHeatmapSettings(widget)}
          onChange={(advanced) => onChange({ type: 'scale-heatmap', advanced })}
        />
      </fieldset>
    );
  }

  if (widget.type !== 'song') {
    const _exhaustive: never = widget;
    return _exhaustive;
  }

  const rate = clampSongPlaybackRate(widget.playbackRate ?? DEFAULT_SONG_PLAYBACK_RATE);
  const speedPct = Math.round(rate * 100);
  const hasSelectedSong = Boolean(widget.trackJobId || widget.songTitle?.trim());
  const activeSongSelectValue = widget.trackJobId
    ? `job:${widget.trackJobId}`
    : tabOnlySongs.find(
          (s) => normalizeSongTokens(s.title).join(' ') === normalizeSongTokens(widget.songTitle ?? '').join(' '),
        )?.key ?? '';
  const availableSections =
    tabSectionsForSelectedSong.length > 0
      ? tabSectionsForSelectedSong
      : hasSelectedSong
        ? STANDARD_SONG_SECTION_OPTIONS
        : [];
  const currentSection = widget.sectionQuery?.trim() ?? '';
  const hasCurrentInOptions =
    !currentSection ||
    availableSections.some((opt) => opt.value.toLowerCase() === currentSection.toLowerCase());
  const matchedOptionValue =
    availableSections.find((opt) => opt.value.toLowerCase() === currentSection.toLowerCase())?.value ??
    currentSection;

  const handleSelectSong = (rawValue: string) => {
    if (!rawValue) {
      onChange({
        ...widget,
        trackJobId: undefined,
        strictTrackJobId: undefined,
        songTitle: undefined,
        artist: undefined,
        sourceBpm: undefined,
        sectionQuery: undefined,
        sectionRange: undefined,
        autoLoop: false,
      });
      return;
    }

    let nextTrackJobId: string | undefined;
    let nextTitle = '';
    let nextArtist: string | undefined;
    let nextSourceBpm: number | undefined;
    let lookupTitle = '';

    if (rawValue.startsWith('job:')) {
      const id = rawValue.slice(4);
      const match = extractedSongs.find((job) => job.id === id);
      if (!match) return;
      const meta = getTrackDisplayMetadata(match);
      nextTrackJobId = match.id;
      nextTitle = meta.title;
      nextArtist = meta.artist ?? undefined;
      nextSourceBpm = match.median_bpm ?? undefined;
      lookupTitle = `${meta.title} ${match.original_filename}`;
    } else if (rawValue.startsWith('tab:')) {
      const tabSong = tabOnlySongs.find((s) => s.key === rawValue);
      if (!tabSong) return;
      nextTitle = tabSong.title;
      nextArtist = tabSong.artist || undefined;
      lookupTitle = tabSong.title;
    }

    const nextSections = collectSongSectionOptions(lookupTitle, nextArtist ?? '', tabCandidates);
    const keepSection =
      currentSection &&
      (nextSections.length > 0 ? nextSections : STANDARD_SONG_SECTION_OPTIONS).some(
        (s) => s.value.toLowerCase() === currentSection.toLowerCase(),
      );

    onChange({
      ...widget,
      trackJobId: nextTrackJobId,
      strictTrackJobId: nextTrackJobId ? widget.strictTrackJobId : undefined,
      songTitle: nextTitle,
      artist: nextArtist,
      sourceBpm: nextSourceBpm,
      sectionQuery: keepSection ? widget.sectionQuery : undefined,
      sectionRange: nextTrackJobId === widget.trackJobId ? widget.sectionRange : undefined,
      autoLoop: keepSection ? Boolean(widget.autoLoop) : false,
    });
  };

  return (
    <fieldset className={styles.cagedBox}>
      <legend className={styles.cagedHeading}>{legend}</legend>
      <div className={styles.cagedCompactRow}>
        <label className={styles.cagedInlineField}>
          <span>{t('stats.source.song')}</span>
          <select
            value={activeSongSelectValue}
            onChange={(e) => handleSelectSong(e.target.value)}
          >
            <option value="">
              {extractedSongs.length > 0 || tabOnlySongs.length > 0
                ? t('builder.chooseSong')
                : t('builder.noSongs', { songs: t('nav.songs'), tabs: t('nav.tabs') })}
            </option>
            {extractedSongs.length > 0 && (
              <optgroup label={t('builder.stems')}>
                {extractedSongs.map((job) => {
                  const meta = getTrackDisplayMetadata(job);
                  return (
                    <option key={job.id} value={`job:${job.id}`}>
                      {meta.title}
                      {meta.artist ? ` — ${meta.artist}` : ''}
                    </option>
                  );
                })}
              </optgroup>
            )}
            {tabOnlySongs.length > 0 && (
              <optgroup label={t('tabs.myTabs')}>
                {tabOnlySongs.map((song) => (
                  <option key={song.key} value={song.key}>
                    {song.title}
                    {song.artist ? ` — ${song.artist}` : ''}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>

        <label className={styles.cagedInlineField}>
          <span>{t('markers.section')}</span>
          <select
            value={matchedOptionValue}
            disabled={!hasSelectedSong}
            onChange={(e) => {
              const nextSection = e.target.value;
              onChange({
                ...widget,
                sectionQuery: nextSection || undefined,
                sectionRange: undefined,
                autoLoop: nextSection ? true : false,
                autoCountIn: nextSection ? true : widget.autoCountIn,
              });
            }}
          >
            <option value="">
              {t(hasSelectedSong ? 'builder.fullSong' : 'builder.chooseSong')}
            </option>
            {tabSectionsForSelectedSong.length > 0 ? (
              <optgroup label={t('builder.tabSections')}>
                {tabSectionsForSelectedSong.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {songSectionLabel(t, opt)}
                  </option>
                ))}
              </optgroup>
            ) : hasSelectedSong ? (
              <optgroup label={t('builder.estimatedSections')}>
                {STANDARD_SONG_SECTION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {songSectionLabel(t, opt)}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {!hasCurrentInOptions && currentSection && (
              <option value={currentSection}>{currentSection}</option>
            )}
          </select>
        </label>

        <label className={styles.cagedInlineField}>
          <span>{t('common.speed')} ({speedPct}%)</span>
          <input
            type="range"
            min={Math.round(MIN_SONG_PLAYBACK_RATE * 100)}
            max={Math.round(MAX_SONG_PLAYBACK_RATE * 100)}
            step={1}
            value={speedPct}
            onChange={(e) =>
              onChange({ ...widget, playbackRate: clampSongPlaybackRate(Number(e.target.value) / 100) })
            }
          />
        </label>

        <div className={styles.checkRow}>
          <label className={styles.checkLabel}>
            <input
              type="checkbox"
              checked={Boolean(widget.autoLoop)}
              onChange={(e) => onChange({ ...widget, autoLoop: e.target.checked })}
            />
            {t('builder.loopSection')}
          </label>
          <label className={styles.checkLabel}>
            <input
              type="checkbox"
              checked={Boolean(widget.autoCountIn)}
              onChange={(e) => onChange({ ...widget, autoCountIn: e.target.checked })}
            />
            {t('songs.countIn')}
          </label>
        </div>
      </div>
    </fieldset>
  );
}
