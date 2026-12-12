import { useEffect, useId, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { showAppToast } from '../ui/AppToast';
import { Badge, Button, Card, SegmentedControl } from '../ui/Primitives';
import styles from '../../pages/SettingsPage.module.css';

interface McpStatus {
  enabled: boolean;
  running: boolean;
  url: string;
  token: string | null;
  error: string | null;
}

const clients = [
  { value: 'codex', label: 'Codex' },
  { value: 'claude', label: 'Claude Code' },
  { value: 'gemini', label: 'Gemini CLI' },
] as const;
type Client = (typeof clients)[number]['value'];

function setupCommand(client: Client, url: string) {
  if (client === 'codex') {
    return `codex mcp add guitarist-tools --url ${url} --bearer-token-env-var GUITARIST_MCP_TOKEN`;
  }
  // Let the client expand the variable when it connects. Expanding it here
  // would put the token itself into the client's saved configuration.
  return `${client} mcp add --scope user --transport http guitarist-tools ${url} --header 'Authorization: Bearer \${GUITARIST_MCP_TOKEN}'`;
}

async function getStatus(command: string, args?: Record<string, unknown>) {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<McpStatus>(command, args);
}

export function McpSettingsCard() {
  const { t } = useI18n();
  const titleId = useId();
  const accessId = useId();
  const tokenId = useId();
  const [status, setStatus] = useState<McpStatus | null>(null);
  const [client, setClient] = useState<Client>('codex');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void getStatus('desktop_mcp_status')
      .then((next) => { if (active) setStatus(next); })
      .catch((err) => { if (active) setError(String(err)); });
    return () => { active = false; };
  }, []);

  async function update(command: string, args?: Record<string, unknown>) {
    setBusy(true);
    setError('');
    setVisible(false);
    try {
      const next = await getStatus(command, args);
      setStatus(next);
      if (command === 'desktop_mcp_rotate_token') {
        showAppToast({ message: t('mcp.revoked'), tone: 'success' });
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      showAppToast({ message: t('mcp.copied'), tone: 'success' });
    } catch {
      showAppToast({ message: t('mcp.copyFailed'), tone: 'danger' });
    }
  }

  const command = status ? setupCommand(client, status.url) : '';
  const token = status?.enabled ? status.token : null;
  const problem = error || status?.error;
  return (
    <Card className={styles.section}>
      <div className={styles.rowBetween}>
        <div>
          <div className={styles.mcpTitleRow}>
            <h3 id={titleId} className={styles.sectionTitle}>{t('mcp.title')}</h3>
            {status && (
              <Badge tone={status.running ? 'success' : status.enabled ? 'danger' : 'neutral'}>
                {status.running ? t('common.on') : t('common.off')}
              </Badge>
            )}
          </div>
          <p id={accessId} className={styles.sectionSub}>{t('mcp.access')}</p>
        </div>
        {status && (
          <label className={styles.toggleControl}>
            <button
              type="button"
              role="switch"
              aria-checked={status.enabled}
              aria-labelledby={titleId}
              aria-describedby={accessId}
              disabled={busy}
              className={`${styles.switchBtn} ${status.enabled ? styles.switchBtnOn : ''}`}
              onClick={() => void update('desktop_mcp_set_enabled', { enabled: !status.enabled })}
            >
              <span className={styles.switchThumb} aria-hidden="true" />
            </button>
            <span aria-hidden="true">{status.enabled ? t('common.on') : t('common.off')}</span>
          </label>
        )}
      </div>
      {problem && <div role="alert" className={`${styles.banner} ${styles.banner_danger}`}>{problem}</div>}
      {!status && !problem && <p role="status" className={styles.sectionSub}>{t('common.loading')}</p>}
      {((!status && problem) || (status?.enabled && !status.running)) && (
        <div>
          <Button disabled={busy} onClick={() => void (status
            ? update('desktop_mcp_set_enabled', { enabled: true })
            : update('desktop_mcp_status'))}>{t('common.retry')}</Button>
        </div>
      )}
      {status?.enabled && <code className={styles.mcpUrl}>{status.url}</code>}
      {token && (
        <div className={styles.apiKeyField}>
          <label htmlFor={tokenId} className={styles.apiKeyLabel}>{t('mcp.token')}</label>
          <div className={styles.apiKeyRow}>
            <input
              id={tokenId}
              readOnly
              type={visible ? 'text' : 'password'}
              value={token}
              className={`${styles.apiKeyInput} mono-tabular`}
              autoComplete="off"
              spellCheck={false}
            />
            <Button
              size="sm"
              icon={visible ? 'visibility_off' : 'visibility'}
              aria-pressed={visible}
              aria-label={`${visible ? t('common.hide') : t('common.show')} ${t('mcp.token')}`}
              onClick={() => setVisible(!visible)}
            >
              {visible ? t('common.hide') : t('common.show')}
            </Button>
            <Button
              size="sm"
              icon="content_copy"
              aria-label={`${t('mcp.copy')} ${t('mcp.token')}`}
              onClick={() => void copy(token)}
            >
              {t('mcp.copy')}
            </Button>
            <Button
              size="sm"
              variant="danger"
              icon="key_off"
              disabled={busy}
              onClick={() => void update('desktop_mcp_rotate_token')}
            >
              {t('mcp.revoke')}
            </Button>
          </div>
        </div>
      )}
      {status?.running && (
        <div className={styles.monitorBox}>
          <div className={styles.mcpCommandHeader}>
            <SegmentedControl<Client> options={clients} value={client} onChange={setClient} ariaLabel={t('mcp.client')} />
            <Button size="sm" icon="content_copy" onClick={() => void copy(command)}>{t('mcp.copyCommand')}</Button>
          </div>
          <p className={styles.sectionSub}>{t('mcp.setup')}</p>
          <code className={styles.mcpCommand}>{command}</code>
        </div>
      )}
    </Card>
  );
}
