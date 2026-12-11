import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveSongRig } from '../../audio/liveSongRigController';
import { filterAndSortRigs, matchesBypassQuery, summarizeRigTone } from '../../domain/rigSearch';
import { useIsPhone } from '../../hooks/useIsPhone';
import { usePractice } from '../../state/store';
import { MobileActionSheet } from '../ui/MobileActionSheet';
import { Badge, Button, ModalDialog } from '../ui/Primitives';
import styles from './LiveRigPicker.module.css';

export interface LiveRigPickerProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

/**
 * Adaptive NAM play-through rig selector (bottom sheet on phones, modal on desktop)
 * with instant Bypass (amp modeler / direct interface), fuzzy search, and A–Z ordering.
 */
export function LiveRigPicker({ open, onClose }: LiveRigPickerProps) {
  const isPhone = useIsPhone();
  const navigate = useNavigate();
  const { data } = usePractice();
  const liveRig = useLiveSongRig(data.savedRigs);
  const [query, setQuery] = useState('');

  const filteredRigs = useMemo(
    () => filterAndSortRigs(data.savedRigs, query),
    [data.savedRigs, query],
  );
  const showBypass = useMemo(() => matchesBypassQuery(query), [query]);

  const handleClose = () => {
    setQuery('');
    onClose();
  };

  const handleOpenRigBuilder = () => {
    handleClose();
    void navigate('/rig-builder');
  };

  const pickerBody = (
    <div className={styles.wrap}>
      <div className={styles.searchRow}>
        <span className={`material-symbols-outlined ${styles.searchIcon}`} aria-hidden="true">
          search
        </span>
        <input
          type="search"
          className={styles.searchInput}
          placeholder="Search rigs by name or amp…"
          aria-label="Search NAM rigs"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button
            type="button"
            className={styles.clearBtn}
            aria-label="Clear search"
            onClick={() => setQuery('')}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              close
            </span>
          </button>
        )}
      </div>

      {liveRig.awaitingHeadphones && (
        <div className={styles.statusBanner} role="alert">
          <p className={styles.statusCopy}>
            Built-in mic detected. Put on headphones to avoid feedback before enabling output.
          </p>
          <Button variant="primary" size="sm" onClick={liveRig.confirmHeadphones}>
            I&apos;m Wearing Headphones
          </Button>
        </div>
      )}

      {(liveRig.error || liveRig.loadError) && (
        <div className={`${styles.statusBanner} ${styles.statusDanger}`} role="alert">
          <p className={styles.statusCopy}>{liveRig.error ?? liveRig.loadError}</p>
          <Button variant="secondary" size="sm" onClick={() => void liveRig.selectBypass()}>
            Switch to Bypass
          </Button>
        </div>
      )}

      {!liveRig.isNativeAvailable && (
        <p className={styles.webNote}>
          Real-time NAM audio play-through runs in the native Desktop &amp; iOS apps.
        </p>
      )}

      <div className={styles.list} role="listbox" aria-label="Play-through rigs">
        {showBypass && (
          <button
            type="button"
            role="option"
            aria-selected={liveRig.isBypass}
            className={`${styles.row} ${liveRig.isBypass ? styles.rowActive : ''}`}
            onClick={() => {
              void liveRig.selectBypass();
              handleClose();
            }}
          >
            <span className={`material-symbols-outlined ${styles.rowIcon}`} aria-hidden="true">
              hearing
            </span>
            <span className={styles.rowCopy}>
              <span className={styles.rowTitleLine}>
                <span className={styles.rowTitle}>Bypass (Amp Modeler / Direct)</span>
                {liveRig.isBypass && <Badge tone="neutral">Active</Badge>}
              </span>
              <span className={styles.rowSub}>
                No NAM processing — hear your amp modeler or audio interface directly
              </span>
            </span>
            {liveRig.isBypass && (
              <span className={`material-symbols-outlined ${styles.checkIcon}`} aria-hidden="true">
                check
              </span>
            )}
          </button>
        )}

        {filteredRigs.map((rig) => {
          const isSelected = liveRig.selectedRigId === rig.id;
          return (
            <button
              key={rig.id}
              type="button"
              role="option"
              aria-selected={isSelected}
              className={`${styles.row} ${isSelected ? styles.rowActive : ''}`}
              onClick={() => {
                void liveRig.selectRig(rig).then((outcome) => {
                  if (outcome === 'live' || outcome === 'web') {
                    handleClose();
                  }
                });
              }}
            >
              <span className={`material-symbols-outlined ${styles.rowIcon}`} aria-hidden="true">
                speaker
              </span>
              <span className={styles.rowCopy}>
                <span className={styles.rowTitleLine}>
                  <span className={styles.rowTitle}>{rig.name}</span>
                  {!rig.isFactory && <Badge tone="accent">Custom</Badge>}
                  {isSelected && liveRig.isLive && (
                    <Badge tone="success">
                      {liveRig.latencyMs !== null
                        ? `Live · ${liveRig.latencyMs.toFixed(1)} ms`
                        : 'Live'}
                    </Badge>
                  )}
                  {isSelected && liveRig.isConnecting && <Badge tone="info">Starting…</Badge>}
                </span>
                <span className={styles.rowSub}>{summarizeRigTone(rig)}</span>
              </span>
              {isSelected && (
                <span
                  className={`material-symbols-outlined ${styles.checkIcon}`}
                  aria-hidden="true"
                >
                  check
                </span>
              )}
            </button>
          );
        })}

        {!showBypass && filteredRigs.length === 0 && (
          <p className={styles.emptySearch}>
            No rigs match &ldquo;{query.trim()}&rdquo;. Clear search or create a new rig in Rig
            Builder.
          </p>
        )}
      </div>

      {isPhone && (
        <div className={styles.footerRow}>
          <Button variant="secondary" size="sm" icon="tune" onClick={handleOpenRigBuilder}>
            Create or Edit Rigs in Rig Builder
          </Button>
        </div>
      )}
    </div>
  );

  if (isPhone) {
    return (
      <MobileActionSheet open={open} onClose={handleClose} title="Play-Through Rig">
        {pickerBody}
      </MobileActionSheet>
    );
  }

  return (
    <ModalDialog
      open={open}
      onClose={handleClose}
      title="Play-Through Rig"
      footer={
        <>
          <Button variant="secondary" icon="tune" onClick={handleOpenRigBuilder}>
            Open Rig Builder
          </Button>
          <Button variant="primary" onClick={handleClose}>
            Done
          </Button>
        </>
      }
    >
      {pickerBody}
    </ModalDialog>
  );
}
