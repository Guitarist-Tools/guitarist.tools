import { createContext, useContext } from 'react';
import type { CustomTabDocument } from '../../domain/tabBuilder';

export interface TabImportRequest {
  defaultFolderId: string | null;
  onImported: (tab: CustomTabDocument) => void;
}

export type TabImportSession =
  | {
      kind: 'import';
      defaultFolderId: string | null;
      locationKey: string;
      hidden: boolean;
      running: boolean;
      onImported?: TabImportRequest['onImported'];
    }
  | { kind: 'saved'; id: string; name: string };

interface TabImportActions {
  open: (request: TabImportRequest) => void;
  reset: () => void;
}

export const TabImportContext = createContext<TabImportActions>({
  open: () => {},
  reset: () => {},
});

export function useTabImport() {
  return useContext(TabImportContext);
}
