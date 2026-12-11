import { useEffect, useRef } from 'react';
import {
  countFolderContents,
  getFolderBreadcrumbs,
  type TabFolder,
  type TabLibraryState,
} from '../../domain/tabBuilder';
import { useI18n } from '../../i18n/useI18n';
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

function formatFolderPath(root: string, folders: readonly TabFolder[], folderId: string | null): string {
  if (!folderId) return root;
  const trail = getFolderBreadcrumbs(folders, folderId);
  return [root, ...trail.map((f) => f.name)].join(' / ');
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
  const { t } = useI18n();
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!deleteTarget) return;
    // Focus safe action (Cancel) after showModal() promotes the dialog
    const id = window.requestAnimationFrame(() => cancelBtnRef.current?.focus());
    return () => window.cancelAnimationFrame(id);
  }, [deleteTarget]);

  const nameTitle =
    nameModal?.mode === 'rename-folder'
      ? t('ui.renameFolder')
      : nameModal?.mode === 'rename-tab'
        ? t('ui.renameTab')
        : t('tabs.newFolder');

  const nameLabel = t(nameModal?.mode === 'rename-tab' ? 'ui.tabName' : 'ui.folderName');
  const nameSaveText = t(nameModal?.mode === 'create-folder' ? 'ui.createFolder' : 'common.save');

  const folderImpact =
    deleteTarget?.kind === 'folder' ? countFolderContents(library, deleteTarget.item.id) : null;
  const deleteTitle = deleteTarget
    ? t('ui.deleteItem', { name: deleteTarget.kind === 'folder' ? deleteTarget.item.name : deleteTarget.item.title })
    : t('common.delete');

  return (
    <>
      <ModalDialog
        open={Boolean(nameModal)}
        title={nameTitle}
        onClose={onCloseNameModal}
        footer={
          <>
            <Button variant="ghost" onClick={onCloseNameModal}>
              {t('common.cancel')}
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
            {t('ui.folderPath')} <strong>{formatFolderPath(t('tabs.myTabs'), library.folders, nameModal.parentId)}</strong>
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
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={onConfirmDelete}>
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p className={styles.confirmCopy}>
          {folderImpact && (folderImpact.subfolderCount > 0 || folderImpact.tabCount > 0) && (
            <>
              {t('ui.deleteContents', {
                folders: folderImpact.subfolderCount,
                tabs: folderImpact.tabCount,
              })}{' '}
            </>
          )}
          {t('ui.deleteWarning')}
        </p>
      </ModalDialog>
    </>
  );
}
