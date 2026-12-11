import { useEffect, useRef } from 'react';
import {
  countFolderContents,
  getFolderBreadcrumbs,
  type TabFolder,
  type TabLibraryState,
} from '../../domain/tabBuilder';
import { Button, ModalDialog } from '../ui/Primitives';
import type { DriveContextTarget } from './DriveContextMenu';
import styles from '../../pages/TabBuilderPage.module.css';

export type DriveNameModalState =
  | { mode: 'create-folder'; parentId: string | null }
  | { mode: 'rename-folder'; folderId: string; currentName: string }
  | { mode: 'rename-tab'; tabId: string; currentName: string };

interface DriveModalsProps {
  library: TabLibraryState;
  nameModal: DriveNameModalState | null;
  nameDraft: string;
  onChangeNameDraft: (next: string) => void;
  onCloseNameModal: () => void;
  onSaveNameModal: () => void;
  deleteTarget: DriveContextTarget | null;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}

function formatFolderPath(folders: readonly TabFolder[], folderId: string | null): string {
  if (!folderId) return 'My Tabs';
  const trail = getFolderBreadcrumbs(folders, folderId);
  return ['My Tabs', ...trail.map((f) => f.name)].join(' / ');
}

/** Native `<dialog>` modals for folder/tab naming and destructive delete confirmation. */
export function DriveModals({
  library,
  nameModal,
  nameDraft,
  onChangeNameDraft,
  onCloseNameModal,
  onSaveNameModal,
  deleteTarget,
  onCancelDelete,
  onConfirmDelete,
}: DriveModalsProps) {
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!deleteTarget) return;
    // Focus safe action (Cancel) after showModal() promotes the dialog
    const id = window.requestAnimationFrame(() => cancelBtnRef.current?.focus());
    return () => window.cancelAnimationFrame(id);
  }, [deleteTarget]);

  const nameTitle =
    nameModal?.mode === 'rename-folder'
      ? 'Rename Folder'
      : nameModal?.mode === 'rename-tab'
        ? 'Rename Tab'
        : 'New Folder';

  const nameLabel = nameModal?.mode === 'rename-tab' ? 'Tab Name' : 'Folder Name';
  const nameSaveText = nameModal?.mode === 'create-folder' ? 'Create Folder' : 'Save Name';

  const folderImpact =
    deleteTarget?.kind === 'folder' ? countFolderContents(library, deleteTarget.item.id) : null;
  const deleteTitle = deleteTarget
    ? deleteTarget.kind === 'folder'
      ? `Delete "${deleteTarget.item.name}"?`
      : `Delete "${deleteTarget.item.title}"?`
    : 'Confirm Delete';

  return (
    <>
      <ModalDialog
        open={Boolean(nameModal)}
        title={nameTitle}
        onClose={onCloseNameModal}
        footer={
          <>
            <Button variant="ghost" onClick={onCloseNameModal}>
              Cancel
            </Button>
            <Button variant="primary" onClick={onSaveNameModal} disabled={!nameDraft.trim()}>
              {nameSaveText}
            </Button>
          </>
        }
      >
        <label className={styles.modalField}>
          <span>{nameLabel}</span>
          <input
            type="text"
            autoFocus
            value={nameDraft}
            onChange={(e) => onChangeNameDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onSaveNameModal();
            }}
            placeholder={nameModal?.mode === 'rename-tab' ? 'e.g. Thrash Gallop Study' : 'e.g. Thrash Warmups'}
          />
        </label>
        {nameModal?.mode === 'create-folder' && (
          <p className={styles.modalHint}>
            Location: <strong>{formatFolderPath(library.folders, nameModal.parentId)}</strong>
          </p>
        )}
      </ModalDialog>

      <ModalDialog
        open={Boolean(deleteTarget)}
        title={deleteTitle}
        onClose={onCancelDelete}
        footer={
          <>
            {/* Put initial focus on the safe action in destructive confirmations */}
            <Button ref={cancelBtnRef} variant="secondary" autoFocus onClick={onCancelDelete}>
              Cancel
            </Button>
            <Button variant="danger" onClick={onConfirmDelete}>
              Delete
            </Button>
          </>
        }
      >
        {deleteTarget?.kind === 'folder' && folderImpact && (
          <p className={styles.confirmCopy}>
            {folderImpact.subfolderCount > 0 || folderImpact.tabCount > 0 ? (
              <>
                This will permanently remove <strong>{deleteTarget.item.name}</strong> along with{' '}
                <strong>
                  {[
                    folderImpact.subfolderCount > 0
                      ? `${folderImpact.subfolderCount} ${folderImpact.subfolderCount === 1 ? 'subfolder' : 'subfolders'}`
                      : null,
                    folderImpact.tabCount > 0
                      ? `${folderImpact.tabCount} ${folderImpact.tabCount === 1 ? 'tab' : 'tabs'}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' and ')}
                </strong>{' '}
                inside it. This action cannot be undone.
              </>
            ) : (
              <>
                Are you sure you want to permanently delete the empty folder{' '}
                <strong>{deleteTarget.item.name}</strong>?
              </>
            )}
          </p>
        )}
        {deleteTarget?.kind === 'tab' && (
          <p className={styles.confirmCopy}>
            Are you sure you want to permanently delete <strong>{deleteTarget.item.title}</strong>?
            This action cannot be undone.
          </p>
        )}
      </ModalDialog>
    </>
  );
}
