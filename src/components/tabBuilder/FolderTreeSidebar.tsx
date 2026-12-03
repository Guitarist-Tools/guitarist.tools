import { useState, type DragEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { SONGS_FOLDER_ID, type CustomTabDocument, type TabFolder } from '../../domain/tabBuilder';
import { useI18n } from '../../i18n/useI18n';
import { canAcceptDrop, type DriveDragPayload } from './driveDrag';
import styles from '../../pages/TabBuilderPage.module.css';

export type DriveViewTarget =
  | { kind: 'folder'; folderId: string | null }
  | { kind: 'starred' };

interface FolderTreeSidebarProps {
  folders: readonly TabFolder[];
  tabs: readonly CustomTabDocument[];
  activeView: DriveViewTarget;
  draggingItem: DriveDragPayload | null;
  onSelectView: (view: DriveViewTarget) => void;
  onCreateFolder: (parentId: string | null) => void;
  onDragStartItem: (item: DriveDragPayload, e: DragEvent) => void;
  onDragEndItem: () => void;
  onDropOnFolder: (targetFolderId: string | null, e: DragEvent) => void;
  onOpenContextMenuFolder: (folder: TabFolder, x: number, y: number) => void;
}

interface FolderBranchProps {
  parentId: string | null;
  depth: number;
  folders: readonly TabFolder[];
  tabs: readonly CustomTabDocument[];
  activeView: DriveViewTarget;
  draggingItem: DriveDragPayload | null;
  dropTargetId: string | null;
  expandedIds: ReadonlySet<string>;
  onToggleExpand: (id: string) => void;
  onSelectView: (view: DriveViewTarget) => void;
  onDragStartItem: (item: DriveDragPayload, e: DragEvent) => void;
  onDragEndItem: () => void;
  onDragOverTarget: (folderId: string | null, e: DragEvent) => void;
  onDragLeaveTarget: (folderId: string | null) => void;
  onDropTarget: (folderId: string | null, e: DragEvent) => void;
  onOpenContextMenuFolder: (folder: TabFolder, x: number, y: number) => void;
}

function handleContextMenuEvent(
  e: MouseEvent,
  openAt: (x: number, y: number) => void,
) {
  e.preventDefault();
  e.stopPropagation();
  // Keyboard ContextMenu / Shift+F10 fires contextmenu at (0, 0) without a pointerup
  if (e.clientX === 0 && e.clientY === 0) {
    const rect = e.currentTarget.getBoundingClientRect();
    openAt(rect.left + rect.width / 2, rect.top + rect.height / 2);
  }
}

function handleSecondaryPointerUp(
  e: ReactPointerEvent,
  openAt: (x: number, y: number) => void,
) {
  if (!(e.button === 2 || (e.button === 0 && e.ctrlKey))) return;
  e.preventDefault();
  e.stopPropagation();
  openAt(e.clientX, e.clientY);
}

function FolderBranch({
  parentId,
  depth,
  folders,
  tabs,
  activeView,
  draggingItem,
  dropTargetId,
  expandedIds,
  onToggleExpand,
  onSelectView,
  onDragStartItem,
  onDragEndItem,
  onDragOverTarget,
  onDragLeaveTarget,
  onDropTarget,
  onOpenContextMenuFolder,
}: FolderBranchProps) {
  const children = folders
    .filter((f) => f.parentId === parentId)
    .sort((a, b) => {
      if (parentId === null) {
        const aIsSongs = a.id === SONGS_FOLDER_ID || a.name.trim().toLowerCase() === 'songs';
        const bIsSongs = b.id === SONGS_FOLDER_ID || b.name.trim().toLowerCase() === 'songs';
        if (aIsSongs && !bIsSongs) return -1;
        if (bIsSongs && !aIsSongs) return 1;
      }
      return a.name.localeCompare(b.name);
    });

  if (children.length === 0) return null;

  return (
    <ul className={styles.treeList} role={depth === 0 ? 'tree' : 'group'}>
      {children.map((folder) => {
        const subFolders = folders.filter((f) => f.parentId === folder.id);
        const hasChildren = subFolders.length > 0;
        const isExpanded = expandedIds.has(folder.id);
        const isActive = activeView.kind === 'folder' && activeView.folderId === folder.id;
        const isDraggingSelf = draggingItem?.kind === 'folder' && draggingItem.id === folder.id;
        const isDropOver = dropTargetId === folder.id;
        const directTabCount = tabs.filter((t) => t.folderId === folder.id).length;

        return (
          <li key={folder.id} role="treeitem" aria-expanded={hasChildren ? isExpanded : undefined}>
            <div
              draggable
              className={[
                styles.treeRow,
                isActive ? styles.treeRowActive : '',
                isDraggingSelf ? styles.draggingItem : '',
                isDropOver ? styles.dropTargetActive : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={{ paddingInlineStart: `${0.5 + depth * 0.9}rem` }}
              onDragStart={(e) => onDragStartItem({ kind: 'folder', id: folder.id }, e)}
              onDragEnd={onDragEndItem}
              onDragOver={(e) => onDragOverTarget(folder.id, e)}
              onDragLeave={() => onDragLeaveTarget(folder.id)}
              onDrop={(e) => onDropTarget(folder.id, e)}
              onContextMenu={(e) =>
                handleContextMenuEvent(e, (x, y) => onOpenContextMenuFolder(folder, x, y))
              }
              onPointerUp={(e) =>
                handleSecondaryPointerUp(e, (x, y) => onOpenContextMenuFolder(folder, x, y))
              }
            >
              <button
                type="button"
                className={styles.treeChevronBtn}
                aria-label={isExpanded ? `Collapse ${folder.name}` : `Expand ${folder.name}`}
                onClick={() => hasChildren && onToggleExpand(folder.id)}
                style={{ visibility: hasChildren ? 'visible' : 'hidden' }}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  {isExpanded ? 'expand_more' : 'chevron_right'}
                </span>
              </button>

              <button
                type="button"
                className={styles.treeSelectBtn}
                onClick={() => onSelectView({ kind: 'folder', folderId: folder.id })}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  {isActive
                    ? 'folder_open'
                    : folder.id === SONGS_FOLDER_ID || (folder.parentId === null && folder.name.trim().toLowerCase() === 'songs')
                      ? 'library_music'
                      : 'folder'}
                </span>
                <span className={styles.treeLabel}>{folder.name}</span>
                {directTabCount > 0 && (
                  <span className={`${styles.treeCount} mono-tabular`}>{directTabCount}</span>
                )}
              </button>
            </div>

            {hasChildren && isExpanded && (
              <FolderBranch
                parentId={folder.id}
                depth={depth + 1}
                folders={folders}
                tabs={tabs}
                activeView={activeView}
                draggingItem={draggingItem}
                dropTargetId={dropTargetId}
                expandedIds={expandedIds}
                onToggleExpand={onToggleExpand}
                onSelectView={onSelectView}
                onDragStartItem={onDragStartItem}
                onDragEndItem={onDragEndItem}
                onDragOverTarget={onDragOverTarget}
                onDragLeaveTarget={onDragLeaveTarget}
                onDropTarget={onDropTarget}
                onOpenContextMenuFolder={onOpenContextMenuFolder}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Google-Drive-style collapsible nested folder sidebar with drag-and-drop nesting & right-click menu. */
export function FolderTreeSidebar({
  folders,
  tabs,
  activeView,
  draggingItem,
  onSelectView,
  onCreateFolder,
  onDragStartItem,
  onDragEndItem,
  onDropOnFolder,
  onOpenContextMenuFolder,
}: FolderTreeSidebarProps) {
  const { t } = useI18n();
  const [expandedIds, setExpandedIds] = useState<Set<string>>(
    () => new Set(folders.map((f) => f.id)),
  );
  // Sentinel '__root__' distinguishes dragging over My Tabs (null) from no active drop target
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleDragOverTarget = (folderId: string | null, e: DragEvent) => {
    if (draggingItem && !canAcceptDrop(draggingItem, folderId, folders, tabs)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDropTargetKey(folderId ?? '__root__');
  };

  const handleDragLeaveTarget = (folderId: string | null) => {
    const key = folderId ?? '__root__';
    setDropTargetKey((prev) => (prev === key ? null : prev));
  };

  const handleDropTarget = (folderId: string | null, e: DragEvent) => {
    e.preventDefault();
    setDropTargetKey(null);
    if (folderId) {
      setExpandedIds((prev) => {
        if (prev.has(folderId)) return prev;
        const next = new Set(prev);
        next.add(folderId);
        return next;
      });
    }
    onDropOnFolder(folderId, e);
  };

  const isRootActive = activeView.kind === 'folder' && activeView.folderId === null;
  const isStarredActive = activeView.kind === 'starred';
  const starredCount = tabs.filter((t) => t.starred).length;
  const targetParentId = activeView.kind === 'folder' ? activeView.folderId : null;

  return (
    <aside className={styles.driveSidebar} aria-label={t('tabs.folders')}>
      <div className={styles.driveSidebarHead}>
        <span className={styles.driveSidebarTitle}>{t('tabs.folders')}</span>
        <button
          type="button"
          className={styles.newFolderSmallBtn}
          onClick={() => onCreateFolder(targetParentId)}
          title={t('tabs.newFolder')}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            create_new_folder
          </span>
          <span>+</span>
        </button>
      </div>

      <div className={styles.driveRootItems}>
        <button
          type="button"
          className={[
            styles.driveSpecialBtn,
            isRootActive ? styles.treeRowActive : '',
            dropTargetKey === '__root__' ? styles.dropTargetActive : '',
          ]
            .filter(Boolean)
            .join(' ')}
          onClick={() => onSelectView({ kind: 'folder', folderId: null })}
          onDragOver={(e) => handleDragOverTarget(null, e)}
          onDragLeave={() => handleDragLeaveTarget(null)}
          onDrop={(e) => handleDropTarget(null, e)}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            folder_special
          </span>
          <span className={styles.treeLabel}>{t('tabs.myTabs')}</span>
          <span className={`${styles.treeCount} mono-tabular`}>{tabs.length}</span>
        </button>

        <button
          type="button"
          className={`${styles.driveSpecialBtn} ${isStarredActive ? styles.treeRowActive : ''}`}
          onClick={() => onSelectView({ kind: 'starred' })}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            star
          </span>
          <span className={styles.treeLabel}>{t('tabs.starred')}</span>
          {starredCount > 0 && (
            <span className={`${styles.treeCount} mono-tabular`}>{starredCount}</span>
          )}
        </button>
      </div>

      <div className={styles.treeDivider} />

      <FolderBranch
        parentId={null}
        depth={0}
        folders={folders}
        tabs={tabs}
        activeView={activeView}
        draggingItem={draggingItem}
        dropTargetId={dropTargetKey && dropTargetKey !== '__root__' ? dropTargetKey : null}
        expandedIds={expandedIds}
        onToggleExpand={toggleExpand}
        onSelectView={onSelectView}
        onDragStartItem={onDragStartItem}
        onDragEndItem={onDragEndItem}
        onDragOverTarget={handleDragOverTarget}
        onDragLeaveTarget={handleDragLeaveTarget}
        onDropTarget={handleDropTarget}
        onOpenContextMenuFolder={onOpenContextMenuFolder}
      />

      <p className={styles.driveSidebarHint}>
        Drag folders or tabs to nest &amp; organize. Right-click to rename or delete.
      </p>
    </aside>
  );
}
