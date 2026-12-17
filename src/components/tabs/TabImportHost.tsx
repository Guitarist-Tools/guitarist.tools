import { useCallback, useEffect, type Dispatch, type SetStateAction } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { visibleTabLibrary } from '../../domain/studyTab';
import { useNavigationGuard } from '../../state/navigationGuard';
import { useTabLibrary } from '../../state/tabLibraryDb';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { TabImportStatus } from './TabImportStatus';
import type { TabImportSession } from './tabImportContext';
import { UploadTabModal } from './UploadTabModal';

export interface TabImportHostProps {
  session: TabImportSession;
  setSession: Dispatch<SetStateAction<TabImportSession | undefined>>;
  hideBanner?: boolean;
  onAnnounce?: (message: string) => void;
}

export default function TabImportHost({
  session,
  setSession,
  hideBanner = false,
  onAnnounce,
}: TabImportHostProps) {
  const { library, upsertTab } = useTabLibrary();
  const { profile } = useWorkspaceMode();
  const { guardAction } = useNavigationGuard();
  const navigate = useNavigate();
  const location = useLocation();

  const savedId = session.kind === 'saved' ? session.id : null;
  const savedExists = savedId !== null && library.tabs.some(tab => tab.id === savedId);
  const viewingSavedTab =
    savedId !== null &&
    location.pathname.startsWith('/tabs') &&
    new URLSearchParams(location.search).get('tab') === savedId;

  useEffect(() => {
    if (savedId === null) return;
    if (!savedExists || viewingSavedTab) {
      setSession(current =>
        current?.kind === 'saved' && current.id === savedId ? undefined : current,
      );
    }
  }, [savedId, savedExists, viewingSavedTab, setSession]);

  const handleHide = useCallback(() => {
    // The original editor may change or disappear while the user works elsewhere.
    setSession(current =>
      current?.kind === 'import'
        ? { ...current, hidden: true, onImported: undefined }
        : current,
    );
  }, [setSession]);

  const handleRestore = useCallback(() => {
    setSession(current =>
      current?.kind === 'import' ? { ...current, hidden: false } : current,
    );
  }, [setSession]);

  const handleCloseImport = useCallback(() => {
    setSession(current => (current?.kind === 'import' ? undefined : current));
  }, [setSession]);

  const handleParsingChange = useCallback((running: boolean) => {
    setSession(current =>
      current?.kind === 'import' && current.running !== running
        ? { ...current, running }
        : current,
    );
  }, [setSession]);

  if (session.kind === 'saved') {
    if (!savedExists || viewingSavedTab || hideBanner) return null;
    const dismissSaved = () =>
      setSession(current =>
        current?.kind === 'saved' && current.id === session.id ? undefined : current,
      );
    return (
      <TabImportStatus
        name={session.name}
        state="saved"
        onDismiss={dismissSaved}
        onOpen={() =>
          guardAction(() => {
            navigate('/tabs?tab=' + encodeURIComponent(session.id));
            dismissSaved();
          })
        }
      />
    );
  }

  const { folders } = visibleTabLibrary(library, profile.id);
  return (
    <UploadTabModal
      open
      folders={folders}
      defaultFolderId={session.defaultFolderId}
      hidden={session.hidden}
      hideBanner={hideBanner}
      onHide={handleHide}
      onRestore={handleRestore}
      onParsingChange={handleParsingChange}
      onAnnounce={onAnnounce}
      onClose={handleCloseImport}
      onImported={doc => {
        const folderId = folders.some(folder => folder.id === doc.folderId) ? doc.folderId : null;
        const saved = upsertTab({ ...doc, folderId });
        if (session.onImported && !session.hidden && location.key === session.locationKey) {
          session.onImported(saved);
          setSession(current => (current?.kind === 'import' ? undefined : current));
        } else {
          setSession(current =>
            current?.kind === 'import'
              ? { kind: 'saved', id: saved.id, name: saved.sourceFileName || saved.title }
              : current,
          );
        }
      }}
    />
  );
}
