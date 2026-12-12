import { useEffect, useRef, useState } from 'react';
import type { TabEditorTrack } from '../../domain/tabBuilder';
import styles from './TabBuilder.module.css';

interface TrackStripProps {
  tracks: readonly TabEditorTrack[];
  activeTrackId: string;
  onSelectTrack: (trackId: string) => void;
  onAddTrack: () => void;
  onRenameTrack: (trackId: string, name: string) => void;
  onToggleMute: (trackId: string) => void;
  onToggleSolo: (trackId: string) => void;
  onDeleteTrack: (trackId: string) => void;
}

/** Compact Guitar-Pro-style multi-track switcher bar with Mute/Solo/Rename/Add controls. */
export function TrackStrip({
  tracks,
  activeTrackId,
  onSelectTrack,
  onAddTrack,
  onRenameTrack,
  onToggleMute,
  onToggleSolo,
  onDeleteTrack,
}: TrackStripProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const selectBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pendingFocusTrackIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (editingId !== null || !pendingFocusTrackIdRef.current) return;
    const focusId = pendingFocusTrackIdRef.current;
    pendingFocusTrackIdRef.current = null;
    selectBtnRefs.current.get(focusId)?.focus({ preventScroll: true });
  }, [editingId]);

  const commitRename = (trackId: string, restoreFocus = false) => {
    if (restoreFocus) pendingFocusTrackIdRef.current = trackId;
    const trimmed = nameDraft.trim();
    if (trimmed) onRenameTrack(trackId, trimmed);
    setEditingId(null);
  };

  return (
    <div className={styles.trackStrip} role="region" aria-label="Song tracks">
      <span className={styles.trackStripLabel}>Tracks</span>
      <div className={styles.trackPills}>
        {tracks.map((track) => {
          const isActive = track.id === activeTrackId;
          const isEditing = editingId === track.id;
          return (
            <div
              key={track.id}
              className={`${styles.trackPill} ${isActive ? styles.trackPillActive : ''}`}
            >
              {isEditing ? (
                <input
                  type="text"
                  className={styles.trackRenameInput}
                  value={nameDraft}
                  autoFocus
                  aria-label="Track name"
                  onChange={(e) => setNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitRename(track.id, true);
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      pendingFocusTrackIdRef.current = track.id;
                      setEditingId(null);
                    }
                  }}
                  onBlur={() => commitRename(track.id, false)}
                />
              ) : (
                <>
                  <button
                    ref={(el) => {
                      if (el) selectBtnRefs.current.set(track.id, el);
                      else selectBtnRefs.current.delete(track.id);
                    }}
                    type="button"
                    className={styles.trackSelectBtn}
                    aria-pressed={isActive}
                    onClick={() => onSelectTrack(track.id)}
                    onDoubleClick={() => {
                      setEditingId(track.id);
                      setNameDraft(track.name);
                    }}
                    title="Click to edit track · Double-click to rename"
                  >
                    {track.name}
                  </button>
                  <button
                    type="button"
                    className={styles.trackRenameBtn}
                    onClick={() => {
                      setEditingId(track.id);
                      setNameDraft(track.name);
                    }}
                    aria-label={`Rename ${track.name}`}
                    title={`Rename ${track.name}`}
                  >
                    <span className="material-symbols-outlined" aria-hidden="true">
                      edit
                    </span>
                  </button>
                </>
              )}

              {tracks.length > 1 && (
                <>
                  <button
                    type="button"
                    className={`${styles.trackMsBtn} ${track.muted ? styles.trackMuteOn : ''}`}
                    aria-label={`M · Mute ${track.name}`}
                    aria-pressed={Boolean(track.muted)}
                    onClick={() => onToggleMute(track.id)}
                    title={`Mute ${track.name}`}
                  >
                    M
                  </button>
                  <button
                    type="button"
                    className={`${styles.trackMsBtn} ${track.solo ? styles.trackSoloOn : ''}`}
                    aria-label={`S · Solo ${track.name}`}
                    aria-pressed={Boolean(track.solo)}
                    onClick={() => onToggleSolo(track.id)}
                    title={`Solo ${track.name}`}
                  >
                    S
                  </button>
                  <button
                    type="button"
                    className={styles.trackDeleteBtn}
                    onClick={() => onDeleteTrack(track.id)}
                    aria-label={`Remove ${track.name}`}
                    title={`Remove ${track.name}`}
                  >
                    ×
                  </button>
                </>
              )}
            </div>
          );
        })}

        <button
          type="button"
          className={styles.addTrackBtn}
          onClick={onAddTrack}
          title="Add another synchronized instrument track (e.g. Lead Guitar, Harmony, Bass)"
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            add
          </span>
          <span>Add Track</span>
        </button>
      </div>
    </div>
  );
}
