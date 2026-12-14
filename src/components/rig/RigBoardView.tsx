import { Fragment, useRef, useState, type DragEvent } from 'react';
import {
  addPedalToBoard,
  formatChainSummary,
  movePedalInSlot,
  movePedalToSlotIndex,
  removePedalFromBoard,
  togglePedalBypass,
  togglePedalPosition,
  type PedalboardConfig,
  type PedalInstance,
  type PedalSlotPosition,
  type PedalTypeId,
} from '../../domain/pedalboard';
import { findBundledNamProfile } from '../../domain/namBuiltins';
import { useI18n } from '../../i18n/useI18n';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { Button, ModalDialog } from '../ui/Primitives';
import { AddBlockModal } from './AddBlockModal';
import { AmpHeadBlock, SpeakerCabBlock } from './AmpAndCabBlocks';
import { PEDAL_HARDWARE } from './pedalVisuals';
import {
  RigBlockContextMenu,
  type RigBlockContextMenuState,
  type RigContextTarget,
} from './RigBlockContextMenu';
import { RigBlockInspector, type SelectedRigBlock } from './RigBlockInspector';
import { StompboxPedal } from './StompboxPedal';
import styles from './RigBuilder.module.css';

const PEDAL_DRAG_MIME = 'application/x-gt-pedal-id';

interface DropTargetState {
  position: PedalSlotPosition;
  rawIndex: number;
  pedalId?: string;
  edge?: 'before' | 'after';
}

interface RigBoardViewProps {
  board: PedalboardConfig;
  namStatus: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string };
  onChangeBoard: (next: PedalboardConfig) => void;
}

/**
 * Tactile dual-rail studio rig rack featuring realistic HTML/CSS Amplifier Head, 4×12 / 2×12 Speaker
 * Cabinet, and 14 iconic guitar pedals. Right-clicking any block opens the contextual menu (including Delete).
 */
export function RigBoardView({ board, namStatus, onChangeBoard }: RigBoardViewProps) {
  const { t } = useI18n();
  const mode = useWorkspaceMode();
  const isBassRig = board.voicing ? board.voicing === 'bass' : mode.state.instrument === 'bass';
  const [selectedBlock, setSelectedBlock] = useState<SelectedRigBlock>({ kind: 'nam-amp' });
  const [addModalSlot, setAddModalSlot] = useState<PedalSlotPosition | null>(null);
  const [contextMenu, setContextMenu] = useState<RigBlockContextMenuState | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ pedalId: string; label: string } | null>(null);
  const [draggingPedalId, setDraggingPedalId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTargetState | null>(null);
  const menuSeqRef = useRef(0);

  const prePedals = board.pedals.filter((p) => p.position === 'pre');
  const postPedals = board.pedals.filter((p) => p.position === 'post');

  const clearDragState = () => {
    setDraggingPedalId(null);
    setDropTarget(null);
  };

  const resolveDraggedPedalId = (e: DragEvent): string | null =>
    draggingPedalId ||
    e.dataTransfer.getData(PEDAL_DRAG_MIME) ||
    e.dataTransfer.getData('text/plain') ||
    null;

  const commitDrop = (pedalId: string, targetPosition: PedalSlotPosition, rawIndex: number) => {
    const sourcePedal = board.pedals.find((p) => p.id === pedalId);
    if (!sourcePedal) return;
    const sourceRail = sourcePedal.position === 'pre' ? prePedals : postPedals;
    const sourceIdx = sourceRail.findIndex((p) => p.id === pedalId);
    const adjustedIndex =
      sourcePedal.position === targetPosition && sourceIdx >= 0 && sourceIdx < rawIndex
        ? rawIndex - 1
        : rawIndex;
    onChangeBoard(movePedalToSlotIndex(board, pedalId, targetPosition, adjustedIndex));
    setSelectedBlock({ kind: 'pedal', id: pedalId });
  };

  const handlePedalDragStart = (pedal: PedalInstance, e: DragEvent<HTMLDivElement>) => {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(PEDAL_DRAG_MIME, pedal.id);
    e.dataTransfer.setData('text/plain', pedal.id);
    setDraggingPedalId(pedal.id);
  };

  const handlePedalDragOver = (
    pedal: PedalInstance,
    slotIndex: number,
    e: DragEvent<HTMLDivElement>,
  ) => {
    const draggedId = resolveDraggedPedalId(e);
    if (!draggedId || draggedId === pedal.id) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    const rect = e.currentTarget.getBoundingClientRect();
    const edge: 'before' | 'after' = e.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
    const rawIndex = edge === 'before' ? slotIndex : slotIndex + 1;
    setDropTarget((prev) =>
      prev?.pedalId === pedal.id && prev.edge === edge
        ? prev
        : { position: pedal.position, rawIndex, pedalId: pedal.id, edge },
    );
  };

  const handlePedalDrop = (
    pedal: PedalInstance,
    slotIndex: number,
    e: DragEvent<HTMLDivElement>,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const draggedId = resolveDraggedPedalId(e);
    if (draggedId && draggedId !== pedal.id) {
      const rect = e.currentTarget.getBoundingClientRect();
      const edge: 'before' | 'after' = e.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
      const rawIndex = edge === 'before' ? slotIndex : slotIndex + 1;
      commitDrop(draggedId, pedal.position, rawIndex);
    }
    clearDragState();
  };

  const handleRailDragOver = (position: PedalSlotPosition, railLength: number, e: DragEvent) => {
    const draggedId = resolveDraggedPedalId(e);
    if (!draggedId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDropTarget((prev) =>
      prev && !prev.pedalId && prev.position === position
        ? prev
        : { position, rawIndex: railLength },
    );
  };

  const handleRailDrop = (position: PedalSlotPosition, railLength: number, e: DragEvent) => {
    e.preventDefault();
    const draggedId = resolveDraggedPedalId(e);
    if (draggedId) {
      commitDrop(draggedId, position, railLength);
    }
    clearDragState();
  };

  const resolvedSelection: SelectedRigBlock =
    selectedBlock.kind === 'pedal' && !board.pedals.some((p) => p.id === selectedBlock.id)
      ? { kind: 'nam-amp' }
      : selectedBlock;

  const bundledProfile = board.nam.activeProfileId
    ? findBundledNamProfile(board.nam.activeProfileId)
    : undefined;
  const ampLabel = bundledProfile?.shortName ?? board.nam.activeProfileName ?? t('rig.namAmpFallback');

  const openContextMenu = (target: RigContextTarget, x: number, y: number) => {
    menuSeqRef.current += 1;
    setContextMenu({ target, x, y, seq: menuSeqRef.current });
  };

  const openPedalContextMenu = (
    pedal: PedalInstance,
    slotIndex: number,
    slotLength: number,
    x: number,
    y: number,
  ) => {
    const spec = PEDAL_HARDWARE[pedal.type];
    openContextMenu(
      {
        kind: 'pedal',
        pedalId: pedal.id,
        label: `${spec.brand} ${spec.title}`,
        enabled: pedal.enabled,
        position: pedal.position,
        canMoveLeft: slotIndex > 0,
        canMoveRight: slotIndex < slotLength - 1,
      },
      x,
      y,
    );
  };

  const handleAddPedal = (type: PedalTypeId, position: PedalSlotPosition) => {
    const nextBoard = addPedalToBoard(board, type, position);
    onChangeBoard(nextBoard);
    const added = nextBoard.pedals[nextBoard.pedals.length - 1];
    if (added) {
      setSelectedBlock({ kind: 'pedal', id: added.id });
    }
  };

  const handleToggleTargetBypass = (target: RigContextTarget) => {
    if (target.kind === 'pedal') {
      onChangeBoard(togglePedalBypass(board, target.pedalId));
    } else if (target.kind === 'nam-amp') {
      onChangeBoard({ ...board, nam: { ...board.nam, enabled: !board.nam.enabled } });
    } else {
      onChangeBoard({ ...board, nam: { ...board.nam, cabEnabled: !board.nam.cabEnabled } });
    }
  };

  const handleConfirmDeletePedal = () => {
    if (!pendingDelete) return;
    onChangeBoard(removePedalFromBoard(board, pendingDelete.pedalId));
    if (selectedBlock.kind === 'pedal' && selectedBlock.id === pendingDelete.pedalId) {
      setSelectedBlock({ kind: 'nam-amp' });
    }
    setPendingDelete(null);
  };

  return (
    <>
      <div className={styles.chainStrip}>
        <span className="mono-tabular">
          <strong>{t('rig.signalChain')}</strong> {formatChainSummary(board)}
        </span>
        <span className="mono-tabular" style={{ color: 'var(--text-muted)' }}>
          {t('rig.boardHint')}
        </span>
      </div>

      <section className={styles.boardCase} aria-label={t('rig.title')}>
        {/* Top Rail: Real Amp Head + Real Speaker Cabinet + FX Loop Post-FX */}
        <div className={styles.railSection}>
          <div className={styles.railHeader}>
            <span className={styles.railLabel}>{t('rig.topRail')}</span>
            <span className={styles.railFlowHint}>{t('rig.topRailFlow')}</span>
          </div>

          <div
            className={`${styles.railTrack} ${
              dropTarget && !dropTarget.pedalId && dropTarget.position === 'post'
                ? styles.railTrackDropTarget
                : ''
            }`}
            onDragOver={(e) => handleRailDragOver('post', postPedals.length, e)}
            onDrop={(e) => handleRailDrop('post', postPedals.length, e)}
          >
            <AmpHeadBlock
              nam={board.nam}
              profileLabel={ampLabel}
              selected={resolvedSelection.kind === 'nam-amp'}
              onSelect={() => setSelectedBlock({ kind: 'nam-amp' })}
              onToggleBypass={() =>
                onChangeBoard({ ...board, nam: { ...board.nam, enabled: !board.nam.enabled } })
              }
              onContextMenuOpen={(x, y) =>
                openContextMenu(
                  { kind: 'nam-amp', label: ampLabel, enabled: board.nam.enabled },
                  x,
                  y,
                )
              }
            />

            <span className={styles.signalArrow} aria-hidden="true">
              →
            </span>

            <SpeakerCabBlock
              nam={board.nam}
              selected={resolvedSelection.kind === 'cab-ir'}
              onSelect={() => setSelectedBlock({ kind: 'cab-ir' })}
              onToggleBypass={() =>
                onChangeBoard({
                  ...board,
                  nam: { ...board.nam, cabEnabled: !board.nam.cabEnabled },
                })
              }
              onContextMenuOpen={(x, y) =>
                openContextMenu(
                  {
                    kind: 'cab-ir',
                    label: board.nam.activeIrName ?? t('rig.speakerCabIrFallback'),
                    enabled: board.nam.enabled && board.nam.cabEnabled,
                  },
                  x,
                  y,
                )
              }
            />

            {postPedals.map((pedal, idx) => (
              <Fragment key={pedal.id}>
                <span className={styles.signalArrow} aria-hidden="true">
                  →
                </span>
                <StompboxPedal
                  pedal={pedal}
                  selected={resolvedSelection.kind === 'pedal' && resolvedSelection.id === pedal.id}
                  isDragging={draggingPedalId === pedal.id}
                  dropEdge={dropTarget?.pedalId === pedal.id ? (dropTarget.edge ?? null) : null}
                  onSelect={() => setSelectedBlock({ kind: 'pedal', id: pedal.id })}
                  onToggleBypass={() => onChangeBoard(togglePedalBypass(board, pedal.id))}
                  onContextMenuOpen={(x, y) =>
                    openPedalContextMenu(pedal, idx, postPedals.length, x, y)
                  }
                  onDragStart={(e) => handlePedalDragStart(pedal, e)}
                  onDragEnd={clearDragState}
                  onDragOver={(e) => handlePedalDragOver(pedal, idx, e)}
                  onDrop={(e) => handlePedalDrop(pedal, idx, e)}
                />
              </Fragment>
            ))}

            <button
              type="button"
              className={styles.addBlockSlot}
              onClick={() => setAddModalSlot('post')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                add_circle
              </span>
              <span>{t('rig.addFx')}</span>
            </button>
          </div>
        </div>

        {/* Bottom Rail: Front of Amp (Dynamics, Overdrive, Distortion, Fuzz, EQ) */}
        <div className={styles.railSection}>
          <div className={styles.railHeader}>
            <span className={styles.railLabel}>{t('rig.bottomRail')}</span>
            <span className={styles.railFlowHint}>
              {isBassRig ? t('rig.bottomRailFlowBass') : t('rig.bottomRailFlowGuitar')}
            </span>
          </div>

          <div
            className={`${styles.railTrack} ${
              dropTarget && !dropTarget.pedalId && dropTarget.position === 'pre'
                ? styles.railTrackDropTarget
                : ''
            }`}
            onDragOver={(e) => handleRailDragOver('pre', prePedals.length, e)}
            onDrop={(e) => handleRailDrop('pre', prePedals.length, e)}
          >
            {prePedals.map((pedal, idx) => (
              <Fragment key={pedal.id}>
                {idx > 0 && (
                  <span className={styles.signalArrow} aria-hidden="true">
                    →
                  </span>
                )}
                <StompboxPedal
                  pedal={pedal}
                  selected={resolvedSelection.kind === 'pedal' && resolvedSelection.id === pedal.id}
                  isDragging={draggingPedalId === pedal.id}
                  dropEdge={dropTarget?.pedalId === pedal.id ? (dropTarget.edge ?? null) : null}
                  onSelect={() => setSelectedBlock({ kind: 'pedal', id: pedal.id })}
                  onToggleBypass={() => onChangeBoard(togglePedalBypass(board, pedal.id))}
                  onContextMenuOpen={(x, y) =>
                    openPedalContextMenu(pedal, idx, prePedals.length, x, y)
                  }
                  onDragStart={(e) => handlePedalDragStart(pedal, e)}
                  onDragEnd={clearDragState}
                  onDragOver={(e) => handlePedalDragOver(pedal, idx, e)}
                  onDrop={(e) => handlePedalDrop(pedal, idx, e)}
                />
              </Fragment>
            ))}

            <button
              type="button"
              className={styles.addBlockSlot}
              onClick={() => setAddModalSlot('pre')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                add_circle
              </span>
              <span>{t('rig.addPedal')}</span>
            </button>
          </div>
        </div>
      </section>

      <RigBlockInspector
        board={board}
        selectedBlock={resolvedSelection}
        namStatus={namStatus}
        onChangeBoard={onChangeBoard}
        onRequestDeletePedal={(pedalId, label) => setPendingDelete({ pedalId, label })}
      />

      <AddBlockModal
        open={addModalSlot !== null}
        targetPosition={addModalSlot ?? 'pre'}
        onSelectType={handleAddPedal}
        onClose={() => setAddModalSlot(null)}
      />

      <RigBlockContextMenu
        menuState={contextMenu}
        onClose={() => setContextMenu(null)}
        onConfigure={(target) => {
          if (target.kind === 'pedal') setSelectedBlock({ kind: 'pedal', id: target.pedalId });
          else setSelectedBlock({ kind: target.kind });
        }}
        onToggleBypass={handleToggleTargetBypass}
        onToggleSlot={(pedalId) => onChangeBoard(togglePedalPosition(board, pedalId))}
        onMovePedal={(pedalId, dir) => onChangeBoard(movePedalInSlot(board, pedalId, dir))}
        onRequestDeletePedal={(pedalId, label) => setPendingDelete({ pedalId, label })}
      />

      <ModalDialog
        open={pendingDelete !== null}
        title={t('common.delete')}
        onClose={() => setPendingDelete(null)}
        footer={
          <>
            <Button variant="secondary" autoFocus onClick={() => setPendingDelete(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={handleConfirmDeletePedal}>
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p className={styles.subtitle}>
          {pendingDelete && t('ui.deleteBlock', { name: pendingDelete.label })}
        </p>
      </ModalDialog>
    </>
  );
}
