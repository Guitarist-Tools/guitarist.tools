import { memo, useMemo, useState } from 'react';
import { formatTrackTime } from '../../tracks/audioWaveforms';
import type { EffectiveBeat } from '../../tracks/beatMapMath';
import {
  SONG_MARKER_COLORS,
  formatNumberedMarkerLabel,
  formatSavedSectionDisplay,
  resolveMarkerPairRange,
  resolveSavedSectionRange,
  type NumberedSongMarker,
  type SongMarkerColor,
  type SongSavedSection,
} from '../../tracks/songMarkersMath';
import { formatLoopBarRange } from '../../tracks/trackLoopMath';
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
  readonly duration: number;
  readonly effectiveBeats: readonly EffectiveBeat[];
  readonly loopEnabled: boolean;
  readonly activeFromMarkerId: string | null;
  readonly activeToMarkerId: string | null;
  readonly selectedSectionIds: readonly string[];
  readonly hasTempAdjustment: boolean;
  readonly canImportFromTab: boolean;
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
  readonly onDeleteSection: (sectionId: string) => void;
  readonly onExtendLeadInBar: () => void;
  readonly onScaleLoopLength: (factor: 0.5 | 2) => void;
  readonly onResetTempAdjustment: () => void;
  readonly onImportFromTab: () => void;
}

const COLOR_LABELS: Record<SongMarkerColor, string> = {
  accent: 'Indigo',
  success: 'Green',
  info: 'Cyan',
  warning: 'Amber',
  danger: 'Coral',
};

export const SongMarkersPanel = memo(function SongMarkersPanel({
  markers,
  sections,
  markersLocked,
  duration,
  effectiveBeats,
  loopEnabled,
  activeFromMarkerId,
  activeToMarkerId,
  selectedSectionIds,
  hasTempAdjustment,
  canImportFromTab,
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
  onDeleteSection,
  onExtendLeadInBar,
  onScaleLoopLength,
  onResetTempAdjustment,
  onImportFromTab,
}: SongMarkersPanelProps) {
  const [editingMarkerId, setEditingMarkerId] = useState<string | null>(null);
  const [markerDraftLabel, setMarkerDraftLabel] = useState('');
  const [savingSectionOpen, setSavingSectionOpen] = useState(false);
  const [sectionDraftName, setSectionDraftName] = useState('');
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [editingSectionName, setEditingSectionName] = useState('');

  const selectedSectionSet = useMemo(() => new Set(selectedSectionIds), [selectedSectionIds]);
  const hasBeats = effectiveBeats.length > 0;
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
    const suggested = fromMarker?.label.trim() || `Section ${sections.length + 1}`;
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

  return (
    <section className={styles.panel} aria-label="Markers and saved practice sections">
      {/* Row 1: Markers toolbar + interactive marker chips */}
      <div className={styles.row}>
        <div className={styles.rowLabel}>
          <Icon name="flag" className={styles.rowIcon} />
          <span>Markers</span>
          {markers.length > 0 && <span className={`${styles.count} mono-tabular`}>{markers.length}</span>}
        </div>

        <div className={styles.markerControls}>
          <Button
            variant="secondary"
            size="sm"
            icon="add"
            disabled={disabled || duration <= 0}
            title="Drop a numbered marker at the current playhead (shortcut: M)"
            onClick={onAddMarkerAtPlayhead}
          >
            Marker
          </Button>

          {markers.length > 0 && (
            <button
              type="button"
              className={`${styles.miniToggle} ${markersLocked ? styles.miniToggleActive : ''}`}
              aria-pressed={markersLocked}
              title={markersLocked ? 'Markers locked (click to unlock dragging)' : 'Lock markers so they cannot be dragged while practicing'}
              onClick={onToggleMarkersLocked}
            >
              <Icon name={markersLocked ? 'lock' : 'lock_open'} className={styles.miniIcon} />
              <span>{markersLocked ? 'Locked' : 'Lock'}</span>
            </button>
          )}

          {markers.length === 0 && canImportFromTab && (
            <Button
              variant="ghost"
              size="sm"
              icon="auto_awesome"
              disabled={disabled}
              title="Create editable markers and sections from the synced tab's section tags"
              onClick={onImportFromTab}
            >
              Use Tab Sections
            </Button>
          )}
        </div>

        {markers.length > 0 ? (
          <div className={styles.chipStrip} role="list" aria-label="Song markers">
            {markers.map((marker) => {
              const isEndpoint =
                marker.id === activeFromMarkerId || marker.id === activeToMarkerId;
              const isEditing = editingMarkerId === marker.id;
              return (
                <div
                  key={marker.id}
                  role="listitem"
                  className={`${styles.markerChip} ${isEndpoint ? styles.markerChipEndpoint : ''} ${isEditing ? styles.markerChipEditing : ''}`}
                >
                  <button
                    type="button"
                    className={styles.markerJumpBtn}
                    disabled={disabled}
                    title={`Jump to ${formatNumberedMarkerLabel(marker)} (${formatTrackTime(marker.time)})${marker.number <= 9 ? ` · Key ${marker.number}` : ''}`}
                    onClick={() => onJumpToMarker(marker.id)}
                  >
                    <span className={`${styles.markerBadge} ${styles[`color_${marker.color}`]}`}>
                      {marker.number}
                    </span>
                    <span className={styles.markerName}>
                      {marker.label.trim() || formatTrackTime(marker.time)}
                    </span>
                    {marker.label.trim() && (
                      <span className={`${styles.markerTime} mono-tabular`}>
                        {formatTrackTime(marker.time)}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    className={styles.chipIconBtn}
                    aria-label={`Edit ${formatNumberedMarkerLabel(marker)}`}
                    aria-expanded={isEditing}
                    title="Rename, recolor, nudge, or delete marker"
                    onClick={() => openMarkerEditor(marker)}
                  >
                    <Icon name="edit" className={styles.chipIcon} />
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <span className={styles.hint}>
            Press <kbd className={styles.kbd}>M</kbd> or click <strong>+ Marker</strong> at the playhead to mark Verses, Choruses, and Solos.
          </span>
        )}
      </div>

      {/* Inline Marker Editor Drawer (only visible while editing a marker) */}
      {editingMarker && (
        <div className={styles.editorRow} role="region" aria-label={`Edit ${formatNumberedMarkerLabel(editingMarker)}`}>
          <span className={`${styles.markerBadge} ${styles[`color_${editingMarker.color}`]}`}>
            {editingMarker.number}
          </span>
          <input
            type="text"
            className={styles.inlineInput}
            value={markerDraftLabel}
            maxLength={64}
            placeholder={`Marker ${editingMarker.number} name (e.g. Chorus 2, Guitar Solo)`}
            aria-label="Marker name"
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

          <div className={styles.colorSwatches} role="group" aria-label="Marker color">
            {SONG_MARKER_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                className={`${styles.colorDot} ${styles[`color_${color}`]} ${editingMarker.color === color ? styles.colorDotActive : ''}`}
                aria-label={`${COLOR_LABELS[color]} color`}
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
              title={hasBeats ? 'Nudge marker 1 bar earlier' : 'Nudge marker 0.5s earlier'}
              onClick={() => onNudgeMarker(editingMarker.id, -1)}
            >
              {hasBeats ? '-1 bar' : '-0.5s'}
            </button>
            <button
              type="button"
              className={styles.miniToggle}
              disabled={markersLocked}
              title={hasBeats ? 'Nudge marker 1 bar later' : 'Nudge marker 0.5s later'}
              onClick={() => onNudgeMarker(editingMarker.id, 1)}
            >
              {hasBeats ? '+1 bar' : '+0.5s'}
            </button>
          </div>

          <button
            type="button"
            className={`${styles.miniToggle} ${styles.miniToggleDanger}`}
            title="Delete this marker (and any saved sections anchored to it)"
            onClick={() => {
              onDeleteMarker(editingMarker.id);
              setEditingMarkerId(null);
            }}
          >
            <Icon name="delete" className={styles.miniIcon} />
            <span>Delete</span>
          </button>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              commitMarkerLabel();
              setEditingMarkerId(null);
            }}
          >
            Done
          </Button>
        </div>
      )}

      {/* Row 2: Active Section (From -> To marker pickers + Loop toggle + Save Section + temporary bar tweaks) */}
      {canPickSection && (
        <div className={styles.row}>
          <div className={styles.rowLabel}>
            <Icon name="repeat" className={styles.rowIcon} />
            <span>Active Section</span>
          </div>

          <div className={styles.sectionControls}>
            <label className={styles.pickerField}>
              <span>From</span>
              <select
                aria-label="Active section start marker"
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
                <option value="">Select…</option>
                {markers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {formatNumberedMarkerLabel(m)}
                  </option>
                ))}
              </select>
            </label>

            <span className={styles.arrow} aria-hidden="true">→</span>

            <label className={styles.pickerField}>
              <span>To</span>
              <select
                aria-label="Active section end marker"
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
                <option value="">Select…</option>
                {markers.map((m) => (
                  <option key={m.id} value={m.id} disabled={m.id === activeFromMarkerId}>
                    {formatNumberedMarkerLabel(m)}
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
              title="Toggle looping for the active marker section"
              onClick={onToggleLoop}
            >
              <Icon name="repeat" className={styles.miniIcon} />
              <span>{loopEnabled && hasValidActivePair ? 'Loop On' : 'Loop Off'}</span>
            </button>

            {hasValidActivePair && (
              <>
                <div className={styles.nudgeGroup} role="group" aria-label="Temporary loop length adjustments">
                  <button
                    type="button"
                    className={styles.miniToggle}
                    disabled={disabled}
                    title="Temporarily extend start 1 bar earlier for a lead-in (does not modify saved sections)"
                    onClick={onExtendLeadInBar}
                  >
                    -1 Bar
                  </button>
                  <button
                    type="button"
                    className={styles.miniToggle}
                    disabled={disabled}
                    title="Temporarily halve active loop length (does not modify saved sections)"
                    onClick={() => onScaleLoopLength(0.5)}
                  >
                    ÷2
                  </button>
                  <button
                    type="button"
                    className={styles.miniToggle}
                    disabled={disabled}
                    title="Temporarily double active loop length (does not modify saved sections)"
                    onClick={() => onScaleLoopLength(2)}
                  >
                    ×2
                  </button>
                  {hasTempAdjustment && (
                    <button
                      type="button"
                      className={`${styles.miniToggle} ${styles.miniToggleActive}`}
                      title="Snap back to exact saved section marker boundaries"
                      onClick={onResetTempAdjustment}
                    >
                      Reset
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
                      placeholder="Section name (e.g. Chorus)"
                      aria-label="New saved section name"
                      onChange={(e) => setSectionDraftName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitSaveSection();
                        if (e.key === 'Escape') setSavingSectionOpen(false);
                      }}
                    />
                    <Button variant="primary" size="sm" onClick={commitSaveSection}>
                      Save
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setSavingSectionOpen(false)}>
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    icon="bookmark_add"
                    disabled={disabled}
                    onClick={openSaveSectionForm}
                  >
                    Save Section
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Row 3: Saved Sections list (persisted per song) */}
      {sections.length > 0 && (
        <div className={styles.row}>
          <div className={styles.rowLabel}>
            <Icon name="bookmarks" className={styles.rowIcon} />
            <span>Saved Sections</span>
            <span className={`${styles.count} mono-tabular`}>{sections.length}</span>
          </div>

          {sections.length > 1 && (
            <div className={styles.nudgeGroup}>
              <button
                type="button"
                className={styles.miniToggle}
                disabled={disabled}
                aria-label="Previous saved section"
                title="Previous saved section (Alt+Left)"
                onClick={() => onStepSection(-1)}
              >
                <Icon name="chevron_left" className={styles.miniIcon} />
              </button>
              <button
                type="button"
                className={styles.miniToggle}
                disabled={disabled}
                aria-label="Next saved section"
                title="Next saved section (Alt+Right)"
                onClick={() => onStepSection(1)}
              >
                <Icon name="chevron_right" className={styles.miniIcon} />
              </button>
            </div>
          )}

          <div className={styles.chipStrip} role="list" aria-label="Saved practice sections">
            {sections.map((section) => {
              const { title, markerSpan } = formatSavedSectionDisplay(markers, section);
              const range = resolveSavedSectionRange(markers, section, duration);
              const barText = range ? formatLoopBarRange(range, effectiveBeats) : null;
              const isSelected = selectedSectionSet.has(section.id);
              const isRenaming = editingSectionId === section.id;

              if (isRenaming) {
                return (
                  <div key={section.id} role="listitem" className={styles.saveInlineForm}>
                    <input
                      type="text"
                      className={styles.inlineInput}
                      value={editingSectionName}
                      maxLength={64}
                      aria-label="Rename saved section"
                      onChange={(e) => setEditingSectionName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitSectionRename();
                        if (e.key === 'Escape') setEditingSectionId(null);
                      }}
                    />
                    <Button variant="primary" size="sm" onClick={commitSectionRename}>
                      Save
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setEditingSectionId(null)}>
                      Cancel
                    </Button>
                  </div>
                );
              }

              const tooltipParts = [
                title,
                markerSpan ? `Markers ${markerSpan}` : null,
                range ? `${formatTrackTime(range.startTime)}–${formatTrackTime(range.endTime)}` : null,
                barText,
                'Click to loop · Shift+Click to chain sections',
              ].filter(Boolean);

              return (
                <div
                  key={section.id}
                  role="listitem"
                  className={`${styles.sectionChip} ${isSelected ? styles.sectionChipActive : ''}`}
                >
                  <button
                    type="button"
                    className={styles.sectionActivateBtn}
                    disabled={disabled || !range}
                    aria-pressed={isSelected}
                    title={tooltipParts.join(' · ')}
                    onClick={(event) =>
                      onActivateSection(section.id, { chain: event.shiftKey })
                    }
                  >
                    <span className={styles.sectionTitle}>{title}</span>
                    {markerSpan && (
                      <span className={`${styles.sectionSpan} mono-tabular`}>· {markerSpan}</span>
                    )}
                    {barText && <span className={`${styles.sectionBars} mono-tabular`}>{barText}</span>}
                  </button>
                  <button
                    type="button"
                    className={styles.chipIconBtn}
                    aria-label={`Rename saved section ${title}`}
                    title="Rename saved section"
                    onClick={() => openSectionRename(section)}
                  >
                    <Icon name="edit" className={styles.chipIcon} />
                  </button>
                  <button
                    type="button"
                    className={`${styles.chipIconBtn} ${styles.chipIconBtnDanger}`}
                    aria-label={`Delete saved section ${title}`}
                    title="Delete saved section"
                    onClick={() => onDeleteSection(section.id)}
                  >
                    <Icon name="close" className={styles.chipIcon} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
});
