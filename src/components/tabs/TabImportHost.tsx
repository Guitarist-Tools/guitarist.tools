import { useLocation, useNavigate } from 'react-router-dom';
import { visibleTabLibrary } from '../../domain/studyTab';
import { useNavigationGuard } from '../../state/navigationGuard';
import { useTabLibrary } from '../../state/tabLibraryDb';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { TabImportStatus } from './TabImportStatus';
import type { TabImportSession } from './tabImportContext';
import { UploadTabModal } from './UploadTabModal';

export default function TabImportHost({ session, setSession }: {
  session: TabImportSession;
  setSession: (session?: TabImportSession) => void;
}) {
  const { library, upsertTab } = useTabLibrary();
  const { profile } = useWorkspaceMode();
  const { guardAction } = useNavigationGuard();
  const navigate = useNavigate();
  const location = useLocation();
  const close = () => setSession();

  if (session.kind === 'saved') {
    if (!library.tabs.some(tab => tab.id === session.id)) return null;
    return <TabImportStatus name={session.name} state="saved" onDismiss={close}
      onOpen={() => guardAction(() => {
        navigate('/tabs?tab=' + encodeURIComponent(session.id));
        close();
      })} />;
  }

  const { folders } = visibleTabLibrary(library, profile.id);
  return (
    <UploadTabModal
      open
      folders={folders}
      defaultFolderId={session.defaultFolderId}
      hidden={session.hidden}
      onHide={() => {
        // The original editor may change or disappear while the user works elsewhere.
        setSession({ ...session, hidden: true, onImported: undefined });
      }}
      onRestore={() => setSession({ ...session, hidden: false })}
      onClose={close}
      onImported={doc => {
        const folderId = folders.some(folder => folder.id === doc.folderId) ? doc.folderId : null;
        const saved = upsertTab({ ...doc, folderId });
        if (session.onImported && location.key === session.locationKey) {
          session.onImported(saved);
          close();
        } else {
          setSession({ kind: 'saved', id: saved.id, name: saved.sourceFileName || saved.title });
        }
      }}
    />
  );
}
