import { memo, useMemo, useState } from 'react';
import type { TranslationKey } from '../../i18n/locales/en';
import { barRangeLabel } from '../../i18n/songSectionLabels';
import { useI18n } from '../../i18n/useI18n';
import { formatTrackTime } from '../../tracks/audioWaveforms';
import type { EffectiveBeat } from '../../tracks/beatMapMath';
import {
  MAX_MARKERS_PER_SONG,
  MAX_SECTIONS_PER_SONG,
  SONG_MARKER_COLORS,
  formatNumberedMarkerLabel,
  formatSavedSectionDisplay,
  groupSectionsByStart,
  resolveMarkerPairRange,
  resolveSavedSectionRange,
  type NumberedSongMarker,
  type SongMarkerColor,
  type SongPracticeMap,
  type SongSavedSection,
} from '../../tracks/songMarkersMath';
import type { SongChapter } from '../../tracks/songSectionMath';
import { MarkerReviewButton } from './MarkerReviewButton';
import { Button } from '../ui/Primitives';
import styles from './SongMarkersPanel.module.css';

function Icon({ name, className }: { readonly name: string; readonly className?: string }) {
  return (
    <span className={`material-symbols-outlined${className ? ` ${className}` : ''}`} aria-hidden="true">
      {name}
    </span>
  );
}

export interface SongMarkersPanelProps {
  readonly markers: readonly NumberedSongMarker[];
  readonly sections: readonly SongSavedSection[];
  readonly markersLocked: boolean;
  readonly showMarkerMilliseconds?: boolean;
  readonly duration: number;
  readonly effectiveBeats: readonly EffectiveBeat[];
  readonly loopEnabled: boolean;
  readonly activeFromMarkerId: string | null;
  readonly activeToMarkerId: string | null;
  readonly selectedSectionIds: readonly string[];
  readonly hasTempAdjustment: boolean;
  readonly chapters: readonly SongChapter[];
  readonly tabSource: string;
  readonly tabSourceKey: string;
  readonly syncPending: boolean;
  readonly disabled?: boolean;
  readonly onAddMarkerAtPlayhead: () => void;
  readonly onJumpToMarker: (markerId: string) => void;
  readonly onUpdateMarker: (
    markerId: string,
    patch: { readonly label?: string; readonly color?: SongMarkerColor },
  ) => void;
  readonly onNudgeMarker: (markerId: string, deltaBars: number) => void;
  readonly onDeleteMarker: (markerId: string) => void;
  readonly onToggleMarkersLocked: () => void;
  readonly onSelectMarkerRange: (fromMarkerId: string | null, toMarkerId: string | null) => void;
  readonly onToggleLoop: () => void;
  readonly onSaveSection: (name: string) => void;
  readonly onActivateSection: (sectionId: string, options?: { readonly chain?: boolean }) => void;
  readonly onStepSection: (direction: -1 | 1) => void;
  readonly onRenameSection: (sectionId: string, name: string) => void;
  readonly onUpdateSectionMastery?: (
    sectionId: string,
    patch: { readonly bestCleanSpeedPct?: number; readonly verifiedTakeAtIso?: string },
  ) => void;
  readonly onDeleteSection: (sectionId: string) => void;
  readonly onExtendLeadInBar: () => void;
  readonly onScaleLoopLength: (factor: 0.5 | 2) => void;
  readonly onResetTempAdjustment: () => void;
  readonly onImportFromTab: (updater: (prev: SongPracticeMap) => SongPracticeMap) => void;
}

const COLOR_LABELS: Record<SongMarkerColor, TranslationKey> = {
  accent: 'settings.appearance.accent',
  success: 'markers.success',
  info: 'settings.accent.blue',
  warning: 'markers.warning',
  danger: 'markers.danger',
};

export const SongMarkersPanel = memo(function SongMarkersPanel({
  markers,
  sections,
  markersLocked,
  showMarkerMilliseconds = false,
  duration,
  effectiveBeats,
  loopEnabled,
  activeFromMarkerId,
  activeToMarkerId,
  selectedSectionIds,
  hasTempAdjustment,
  chapters,
  tabSource,
  tabSourceKey,
  syncPending,
  disabled = false,
  onAddMarkerAtPlayhead,
  onJumpToMarker,
  onUpdateMarker,
  onNudgeMarker,
  onDeleteMarker,
  onToggleMarkersLocked,
  onSelectMarkerRange,
  onToggleLoop,
  onSaveSection,
  onActivateSection,
  onStepSection,
  onRenameSection,
  onUpdateSectionMastery,
  onDeleteSection,
  onExtendLeadInBar,
  onScaleLoopLength,
  onResetTempAdjustment,
  onImportFromTab,
}: SongMarkersPanelProps) {
  const { t, locale } = useI18n();
  const [editingMarkerId, setEditingMarkerId] = useState<string | null>(null);
  const [markerDraftLabel, setMarkerDraftLabel] = useState('');
  const [savingSectionOpen, setSavingSectionOpen] = useState(false);
  const [sectionDraftName, setSectionDraftName] = useState('');
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [editingSectionName, setEditingSectionName] = useState('');

  const selectedSectionSet = useMemo(() => new Set(selectedSectionIds), [selectedSectionIds]);
  const step = effectiveBeats.length > 0
    ? t('callResp.oneBar')
    : new Intl.NumberFormat(locale, { style: 'unit', unit: 'second' }).format(0.5);
  const crowdedSeconds = useMemo(() => {
    const seconds = new Set<number>();
    markers.forEach((marker, index) => {
      const previous = markers[index - 1];
      if (previous && Math.floor(previous.time) === Math.floor(marker.time)) {
        seconds.add(Math.floor(marker.time));
      }
    });
    return seconds;
  }, [markers]);
  const formatMarkerTime = (timeSec: number) =>
    formatTrackTime(timeSec, { showMilliseconds: showMarkerMilliseconds || crowdedSeconds.has(Math.floor(timeSec)) });
  const markerName = (marker: NumberedSongMarker) => marker.number <= 9
    ? formatNumberedMarkerLabel(marker, t('markers.marker'))
    : marker.label.trim() || formatMarkerTime(marker.time);
  const pickerName = (marker: NumberedSongMarker) =>
    [marker.label.trim(), formatMarkerTime(marker.time)].filter(Boolean).join(' · ');
  const canPickSection = markers.length >= 2;
  const effectiveRangeDuration =
    duration > 0 ? duration : Math.max(0, ...markers.map((m) => m.time));
  const hasValidActivePair = useMemo(
    () =>
      Boolean(
        resolveMarkerPairRange(
          markers,
          activeFromMarkerId,
          activeToMarkerId,
          effectiveRangeDuration,
        ),
      ),
    [activeFromMarkerId, activeToMarkerId, effectiveRangeDuration, markers],
  );

  const rows = useMemo(() => {
    const byStart = groupSectionsByStart(markers, sections);
    return markers.map(marker => ({ marker, loops: byStart.get(marker.id) ?? [] }));
  }, [markers, sections]);

  const editingMarker = useMemo(
    () => (editingMarkerId ? markers.find((m) => m.id === editingMarkerId) ?? null : null),
    [editingMarkerId, markers],
  );

  const openMarkerEditor = (marker: NumberedSongMarker) => {
    if (editingMarkerId === marker.id) {
      setEditingMarkerId(null);
      return;
    }
    setEditingMarkerId(marker.id);
    setMarkerDraftLabel(marker.label);
  };

  const commitMarkerLabel = () => {
    if (!editingMarker) return;
    onUpdateMarker(editingMarker.id, { label: markerDraftLabel });
  };

  const openSaveSectionForm = () => {
    const fromMarker = markers.find((m) => m.id === activeFromMarkerId);
    const suggested = fromMarker?.label.trim() || `${t('markers.section')} ${sections.length + 1}`;
    setSectionDraftName(suggested);
    setSavingSectionOpen(true);
  };

  const commitSaveSection = () => {
    onSaveSection(sectionDraftName);
    setSavingSectionOpen(false);
    setSectionDraftName('');
  };

  const openSectionRename = (section: SongSavedSection) => {
    setEditingSectionId(section.id);
    setEditingSectionName(section.name);
  };

  const commitSectionRename = () => {
    if (!editingSectionId) return;
    if (editingSectionName.trim()) {
      onRenameSection(editingSectionId, editingSectionName);
    }
    setEditingSectionId(null);
    setEditingSectionName('');
  };

  const markerEditor = editingMarker && (
    <div className={styles.editorRow} role="region" aria-label={t('markers.edit', { name: markerName(editingMarker) })}>
      <span className={`${styles.markerBadge} ${styles[`color_${editingMarker.color}`]}`}>
        {formatMarkerTime(editingMarker.time)}
      </span>
      <input
        type="text"
        className={styles.inlineInput}
        value={markerDraftLabel}
        maxLength={64}
        placeholder={t('markers.name')}
        aria-label={t('markers.name')}
        onChange={(e) => setMarkerDraftLabel(e.target.value)}
        onBlur={commitMarkerLabel}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commitMarkerLabel();
            setEditingMarkerId(null);
          } else if (e.key === 'Escape') {
            setEditingMarkerId(null);
          }
        }}
      />

      <div className={styles.colorSwatches} role="group" aria-label={t('markers.color')}>
        {SONG_MARKER_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            className={`${styles.colorDot} ${styles[`color_${color}`]} ${editingMarker.color === color ? styles.colorDotActive : ''}`}
            aria-label={t(COLOR_LABELS[color])}
            aria-pressed={editingMarker.color === color}
            onClick={() => onUpdateMarker(editingMarker.id, { color })}
          />
        ))}
      </div>

      <div className={styles.nudgeGroup}>
        <button
          type="button"
          className={styles.miniToggle}
          disabled={markersLocked}
          title={t('markers.earlier', { step })}
          onClick={() => onNudgeMarker(editingMarker.id, -1)}
        >
          −{step}
        </button>
        <button
          type="button"
          className={styles.miniToggle}
          disabled={markersLocked}
          title={t('markers.later', { step })}
          onClick={() => onNudgeMarker(editingMarker.id, 1)}
        >
          +{step}
        </button>
      </div>

      <button
        type="button"
        className={`${styles.miniToggle} ${styles.miniToggleDanger}`}
        title={t('markers.deleteHint')}
        onClick={() => {
          onDeleteMarker(editingMarker.id);
          setEditingMarkerId(null);
        }}
      >
        <Icon name="delete" className={styles.miniIcon} />
        <span>{t('common.delete')}</span>
      </button>

      <Button
        variant="secondary"
        size="sm"
        onClick={() => {
          commitMarkerLabel();
          setEditingMarkerId(null);
        }}
      >
        {t('markers.done')}
      </Button>
    </div>
  );

  const renderLoop = (section: SongSavedSection, marker: NumberedSongMarker) => {
    const { title, markerSpan } = formatSavedSectionDisplay(markers, section, t('markers.section'));
    const range = resolveSavedSectionRange(markers, section, effectiveRangeDuration);
    // Only map exact chapter boundaries to written bars. The playback beat grid can
    // have a different meter, a lead-in or extra bars for repeats.
    const first = range && chapters.find(ch => Math.abs(range.startTime - ch.startTime) < 0.001);
    const last = range && chapters.find((ch, i) =>
      Math.abs(range.endTime - (chapters[i + 1]?.startTime ?? ch.endTime)) < 0.001);
    const times = range && `${formatMarkerTime(range.startTime)}–${formatMarkerTime(range.endTime)}`;
    const written = first && last && first.startBarIndex <= last.endBarIndex
      ? `TAB · ${barRangeLabel(t, first.startBarNumber, last.endBarNumber)}` : null;
    const rangeLabel = written ?? times;
    const isSelected = selectedSectionSet.has(section.id);
    const isRenaming = editingSectionId === section.id;

    if (isRenaming) {
      const isVerified = Boolean(section.verifiedTakeAtIso);
      return (
        <div key={section.id} className={styles.saveInlineForm}>
          <input
            type="text"
            className={styles.inlineInput}
            value={editingSectionName}
            maxLength={64}
            aria-label={t('markers.rename')}
            onChange={(e) => setEditingSectionName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitSectionRename();
              if (e.key === 'Escape') setEditingSectionId(null);
            }}
          />
          {onUpdateSectionMastery && (
            <>
              <select
                className={styles.inlineInput}
                aria-label={t('sectionMatrix.speedAria', { section: title })}
                value={section.bestCleanSpeedPct ?? 0}
                onChange={(e) =>
                  onUpdateSectionMastery(section.id, {
                    bestCleanSpeedPct: Number(e.target.value),
                  })
                }
              >
                {[0, 60, 70, 80, 90, 95, 100].map((pct) => (
                  <option key={pct} value={pct}>
                    {pct === 0 ? t('sectionMatrix.notStarted') : `${pct}%`}
                  </option>
                ))}
              </select>
              <Button
                variant={isVerified ? 'primary' : 'secondary'}
                size="sm"
                icon={isVerified ? 'verified' : 'radio_button_unchecked'}
                aria-pressed={isVerified}
                onClick={() =>
                  onUpdateSectionMastery(section.id, {
                    verifiedTakeAtIso: isVerified ? undefined : new Date().toISOString(),
                    ...(isVerified
                      ? {}
                      : { bestCleanSpeedPct: Math.max(section.bestCleanSpeedPct ?? 0, 100) }),
                  })
                }
              >
                {t(isVerified ? 'sectionMatrix.verified' : 'sectionMatrix.markVerified')}
              </Button>
            </>
          )}
          <Button variant="primary" size="sm" onClick={commitSectionRename}>
            {t('common.save')}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setEditingSectionId(null)}>
            {t('common.cancel')}
          </Button>
        </div>
      );
    }

    const tooltip = [title, times, written, t('markers.chain')].filter(Boolean).join(' · ');
    return (
      <div key={section.id} className={styles.loopRow}>
        <button
          type="button"
          className={styles.sectionActivateBtn}
          disabled={disabled || !range}
          aria-pressed={isSelected}
          aria-label={[t('common.loop'), `${title} ${rangeLabel ?? '—'}`, markerSpan].filter(Boolean).join(' · ')}
          title={tooltip}
          onClick={(event) => onActivateSection(section.id, { chain: event.shiftKey })}
        >
          <Icon name="repeat" className={styles.miniIcon} />
          <span className="mono-tabular">
            {title !== marker.label && <span className={styles.sectionTitle}>{title} </span>}
            {rangeLabel ?? '—'}
          </span>
        </button>
        <span className={`${styles.progress} mono-tabular`} title={t('sectionMatrix.colCleanSpeed')}>
          {section.bestCleanSpeedPct ? `${section.bestCleanSpeedPct}%` : '—'}
          {section.verifiedTakeAtIso && <span aria-label={t('sectionMatrix.verified')} role="img"> ✓</span>}
        </span>
        <button
          type="button"
          className={styles.chipIconBtn}
          aria-label={`${t('markers.rename')} · ${title}`}
          title={t('markers.rename')}
          onClick={() => openSectionRename(section)}
        >
          <Icon name="edit" className={styles.chipIcon} />
        </button>
        <button
          type="button"
          className={`${styles.chipIconBtn} ${styles.chipIconBtnDanger}`}
          aria-label={`${t('markers.delete')} · ${title}`}
          title={t('markers.delete')}
          onClick={() => onDeleteSection(section.id)}
        >
          <Icon name="close" className={styles.chipIcon} />
        </button>
      </div>
    );
  };

  return (
    <section className={styles.panel} aria-label={t('markers.panel')}>
      <div className={styles.toolbar}>
        <div className={styles.rowLabel}>
          <Icon name="flag" className={styles.rowIcon} />
          <span>{t('markers.list')}</span>
          {markers.length > 0 && <span className={`${styles.count} mono-tabular`}>{markers.length}</span>}
        </div>

        <div className={styles.markerControls}>
          <Button
            variant="secondary"
            size="sm"
            icon="add"
            disabled={disabled || duration <= 0 || markers.length >= MAX_MARKERS_PER_SONG}
            title={`${t('shortcuts.markerAdd')} (M)`}
            onClick={onAddMarkerAtPlayhead}
          >
            {t('markers.marker')}
          </Button>

          {markers.length > 0 && (
            <button
              type="button"
              className={`${styles.miniToggle} ${markersLocked ? styles.miniToggleActive : ''}`}
              aria-pressed={markersLocked}
              title={t(markersLocked ? 'markers.unlockHint' : 'markers.lockHint')}
              onClick={onToggleMarkersLocked}
            >
              <Icon name={markersLocked ? 'lock' : 'lock_open'} className={styles.miniIcon} />
              <span>{t(markersLocked ? 'markers.locked' : 'markers.lock')}</span>
            </button>
          )}

          <MarkerReviewButton
            chapters={chapters}
            tabSource={tabSource}
            tabSourceKey={tabSourceKey}
            syncPending={syncPending}
            markers={markers}
            sections={sections}
            markersLocked={markersLocked}
            duration={duration}
            disabled={disabled}
            onImportFromTab={onImportFromTab}
          />
        </div>

        {sections.length > 0 && (
          <div className={styles.sectionNav}>
            <span className={styles.rowLabel}>
              {t('markers.saved')}
              <span className={`${styles.count} mono-tabular`}>{sections.length}</span>
            </span>
            {sections.length > 1 && (
              <div className={styles.nudgeGroup}>
                <button
                  type="button"
                  className={styles.miniToggle}
                  disabled={disabled}
                  aria-label={t('markers.previous')}
                  title={`${t('markers.previous')} (Alt+←)`}
                  onClick={() => onStepSection(-1)}
                >
                  <Icon name="chevron_left" className={styles.miniIcon} />
                </button>
                <button
                  type="button"
                  className={styles.miniToggle}
                  disabled={disabled}
                  aria-label={t('markers.next')}
                  title={`${t('markers.next')} (Alt+→)`}
                  onClick={() => onStepSection(1)}
                >
                  <Icon name="chevron_right" className={styles.miniIcon} />
                </button>
              </div>
            )}
          </div>
        )}
        {!markers.length && (
          <span className={styles.hint}>
            <kbd className={styles.kbd}>M</kbd> {t('shortcuts.markerAdd')}
          </span>
        )}
      </div>

      {canPickSection && (
        <div className={styles.row}>
          <div className={styles.rowLabel}>
            <Icon name="repeat" className={styles.rowIcon} />
            <span>{t('markers.active')}</span>
          </div>

          <div className={styles.sectionControls}>
            <label className={styles.pickerField}>
              <span>{t('markers.from')}</span>
              <select
                aria-label={t('markers.start')}
                value={activeFromMarkerId ?? ''}
                disabled={disabled}
                onChange={(e) => {
                  const nextFrom = e.target.value || null;
                  let nextTo = activeToMarkerId;
                  if (nextFrom && (!nextTo || nextTo === nextFrom)) {
                    const idx = markers.findIndex((m) => m.id === nextFrom);
                    nextTo = markers[idx + 1]?.id ?? markers[idx - 1]?.id ?? null;
                  }
                  onSelectMarkerRange(nextFrom, nextTo);
                }}
              >
                <option value="">{t('markers.select')}</option>
                {markers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {pickerName(m)}
                  </option>
                ))}
              </select>
            </label>

            <label className={styles.pickerField}>
              <span>{t('markers.to')}</span>
              <select
                aria-label={t('markers.end')}
                value={activeToMarkerId ?? ''}
                disabled={disabled}
                onChange={(e) => {
                  const nextTo = e.target.value || null;
                  let nextFrom = activeFromMarkerId;
                  if (nextTo && (!nextFrom || nextFrom === nextTo)) {
                    const idx = markers.findIndex((m) => m.id === nextTo);
                    nextFrom = markers[idx - 1]?.id ?? markers[idx + 1]?.id ?? null;
                  }
                  onSelectMarkerRange(nextFrom, nextTo);
                }}
              >
                <option value="">{t('markers.select')}</option>
                {markers.map((m) => (
                  <option key={m.id} value={m.id} disabled={m.id === activeFromMarkerId}>
                    {pickerName(m)}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              className={`${styles.miniToggle} ${loopEnabled && hasValidActivePair ? styles.miniToggleAccent : ''}`}
              role="switch"
              aria-checked={loopEnabled && hasValidActivePair}
              disabled={disabled || !hasValidActivePair}
              title={t('builder.loopSection')}
              onClick={onToggleLoop}
            >
              <Icon name="repeat" className={styles.miniIcon} />
              <span>{t(loopEnabled && hasValidActivePair ? 'markers.loopOn' : 'markers.loopOff')}</span>
            </button>

            {hasValidActivePair && (
              <>
                <div className={styles.nudgeGroup} role="group" aria-label={t('markers.adjust')}>
                  <button
                    type="button"
                    className={styles.miniToggle}
                    disabled={disabled}
                    title={t('markers.leadIn')}
                    onClick={onExtendLeadInBar}
                  >
                    −{t('callResp.oneBar')}
                  </button>
                  <button
                    type="button"
                    className={styles.miniToggle}
                    disabled={disabled}
                    title={t('markers.halve')}
                    onClick={() => onScaleLoopLength(0.5)}
                  >
                    ÷2
                  </button>
                  <button
                    type="button"
                    className={styles.miniToggle}
                    disabled={disabled}
                    title={t('markers.double')}
                    onClick={() => onScaleLoopLength(2)}
                  >
                    ×2
                  </button>
                  {hasTempAdjustment && (
                    <button
                      type="button"
                      className={`${styles.miniToggle} ${styles.miniToggleActive}`}
                      title={t('markers.reset')}
                      onClick={onResetTempAdjustment}
                    >
                      {t('common.reset')}
                    </button>
                  )}
                </div>

                {savingSectionOpen ? (
                  <div className={styles.saveInlineForm}>
                    <input
                      type="text"
                      className={styles.inlineInput}
                      value={sectionDraftName}
                      maxLength={64}
                      placeholder={t('markers.nameSection')}
                      aria-label={t('markers.nameSection')}
                      onChange={(e) => setSectionDraftName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitSaveSection();
                        if (e.key === 'Escape') setSavingSectionOpen(false);
                      }}
                    />
                    <Button variant="primary" size="sm" onClick={commitSaveSection}>
                      {t('common.save')}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setSavingSectionOpen(false)}>
                      {t('common.cancel')}
                    </Button>
                  </div>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    icon="bookmark_add"
                    disabled={disabled || sections.length >= MAX_SECTIONS_PER_SONG}
                    onClick={openSaveSectionForm}
                  >
                    {t('markers.saveSection')}
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {markers.length > 0 && (
        <div className={styles.details}>
          <div className={styles.headings} aria-hidden="true">
            <span>{t('tabs.time')}</span>
            <span>{t('markers.marker')}</span>
            {sections.length > 0 && <>
              <span>{t('common.loop')}</span>
              <span>{t('ui.progress')}</span>
            </>}
          </div>
          <div role="list" aria-label={t('markers.list')}>
            {rows.map(({ marker, loops }) => {
              const isEndpoint = marker.id === activeFromMarkerId || marker.id === activeToMarkerId;
              const isEditing = editingMarkerId === marker.id;
              const name = markerName(marker);
              const editLabel = t('markers.edit', { name });
              const shortcut = marker.number <= 9 ? String(marker.number) : undefined;
              return (
                <div key={marker.id} role="listitem" className={styles.markerRow}>
                  <div className={styles.markerCell}>
                    <button
                      type="button"
                      className={`${styles.markerJumpBtn} ${isEndpoint || isEditing ? styles.markerActive : ''}`}
                      disabled={disabled}
                      aria-keyshortcuts={shortcut}
                      aria-description={t('markers.jump', { name })}
                      title={`${t('markers.jump', { name })} (${formatMarkerTime(marker.time)})`}
                      onClick={() => onJumpToMarker(marker.id)}
                    >
                      <span className={`${styles.markerTime} mono-tabular`}>{formatMarkerTime(marker.time)}</span>
                      <span className={`${styles.flag} ${styles[`color_${marker.color}`]}`} />
                      <span className={styles.markerName}>{marker.label.trim() || t('markers.marker')}</span>
                      {shortcut && <kbd className={styles.kbd}>{shortcut}</kbd>}
                    </button>
                    <button
                      type="button"
                      className={styles.chipIconBtn}
                      aria-label={editLabel}
                      aria-expanded={isEditing}
                      title={editLabel}
                      onClick={() => openMarkerEditor(marker)}
                    >
                      <Icon name="edit" className={styles.chipIcon} />
                    </button>
                  </div>
                  {loops.length > 0 && (
                    <div className={styles.loops}>{loops.map(section => renderLoop(section, marker))}</div>
                  )}
                  {isEditing && markerEditor}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
});
