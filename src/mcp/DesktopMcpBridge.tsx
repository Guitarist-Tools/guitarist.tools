import { useEffect, useEffectEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { showAppToast } from '../components/ui/AppToast';
import type { Workout } from '../domain/types';
import { useI18n } from '../i18n/useI18n';
import { useNavigationGuard } from '../state/navigationGuard';
import { usePractice } from '../state/store';
import { useWorkspaceMode } from '../state/useWorkspaceMode';
import { hasOpenModalDialog } from '../utils/keyboardShortcuts';
import type { ToolRequest } from './tools';

function confirmBuilderSelection(id: string): Promise<boolean> {
  const selected = () => {
    const editor = document.querySelector<HTMLElement>('[data-routine-id]');
    return editor?.dataset.routineId === id && editor.getClientRects().length > 0;
  };
  if (selected()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = (opened: boolean) => {
      observer.disconnect();
      window.clearTimeout(timer);
      resolve(opened);
    };
    const observer = new MutationObserver(() => {
      if (selected()) finish(true);
    });
    const timer = window.setTimeout(() => finish(false), 3000);
    observer.observe(document.body, {
      subtree: true, childList: true, attributes: true, attributeFilter: ['data-routine-id', 'data-switching'],
    });
  });
}

export function DesktopMcpBridge() {
  const { data, desktopReady, persistPracticeChange } = usePractice();
  const mode = useWorkspaceMode();
  const { t } = useI18n();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { hasDirtyGuard, guardAction } = useNavigationGuard();

  const openRoutine = useEffectEvent(async (workout: Workout) => {
    const open = () => navigate(`/workouts?id=${encodeURIComponent(workout.id)}`);
    const busy = hasDirtyGuard || pathname.startsWith('/session/') || pathname.startsWith('/exercises') || hasOpenModalDialog() ||
      document.querySelector('[data-unsaved]') !== null;
    if (!busy) {
      open();
      if (await confirmBuilderSelection(workout.id)) return true;
    }
    showAppToast({
      message: t('mcp.saved', { name: workout.name }),
      durationMs: 0,
      action: { label: t('mcp.open'), onClick: () => guardAction(open) },
    });
    return false;
  });

  const hasUnsavedTab = useEffectEvent((id: string) =>
    hasDirtyGuard && pathname === '/tabs' && new URLSearchParams(search).get('tab') === id);

  const run = useEffectEvent(async (request: ToolRequest) => {
    const { handleTool } = await import('./tools');
    return handleTool(request, {
      data, mode, t, persistPracticeChange,
      hasUnsavedTab: (id) => hasUnsavedTab(id),
      openRoutine: (workout) => openRoutine(workout),
      editingBlock: (id) => {
        const canvas = document.querySelector<HTMLElement>('[data-editing-block]');
        return canvas?.dataset.routineId === id ? canvas.dataset.editingBlock : undefined;
      },
    });
  });

  useEffect(() => {
    if (!desktopReady) return;
    let active = true;
    let detach: (() => void) | undefined;
    const connect = async () => {
      const [{ invoke }, { listen }] = await Promise.all([
        import('@tauri-apps/api/core'), import('@tauri-apps/api/event'),
      ]);
      if (!active) return;
      const unlisten = await listen<ToolRequest>('desktop-mcp-request', ({ payload }) => {
        if (!active) return;
        void run(payload)
          .catch(() => ({ ok: false, error: 'Could not load the desktop tools.' }))
          .then((result) => invoke('desktop_mcp_complete_request', { id: payload.id, result }))
          .catch((error) => console.warn('MCP response failed', error));
      }, { target: { kind: 'WebviewWindow', label: 'main' } });
      if (!active) return unlisten();
      detach = () => {
        unlisten();
        void invoke('desktop_mcp_set_ready', { ready: false }).catch(() => {});
      };
      await invoke('desktop_mcp_set_ready', { ready: true });
      if (!active) {
        void invoke('desktop_mcp_set_ready', { ready: false }).catch(() => {});
      }
    };
    void connect().catch((error) => console.warn('MCP connection failed', error));
    return () => {
      active = false;
      detach?.();
    };
  }, [desktopReady]);
  return null;
}
