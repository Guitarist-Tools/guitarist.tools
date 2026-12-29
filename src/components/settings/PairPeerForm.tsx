import { useId, useRef, type FormEvent } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { parsePairingQrPayload, type ParsedPairingQr } from '../../sync/pairingQr';
import type { DiscoveredLanPeer } from '../../sync/syncApi';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import { Badge, Button } from '../ui/Primitives';
import { QrPairScannerSheet } from './QrPairScannerSheet';
import styles from './DeviceSyncCard.module.css';

interface PairPeerFormProps {
  readonly isMobileRole: boolean;
  readonly hostInput: string;
  readonly pinInput: string;
  readonly busyAction: string | null;
  readonly scannerOpen: boolean;
  readonly discoveredPeers: readonly DiscoveredLanPeer[];
  readonly hasScannedNetwork: boolean;
  readonly onHostChange: (value: string) => void;
  readonly onPinChange: (value: string) => void;
  readonly onPair: (overrideHost?: string, overridePin?: string) => void;
  readonly onDiscoverPeers: () => void;
  readonly onOpenScanner: () => void;
  readonly onCloseScanner: () => void;
  readonly onQrScanned: (parsed: ParsedPairingQr) => void;
}

/**
 * Peer pairing controls for connecting to any nearby Guitarist Tools device (desktop or mobile)
 * via automatic local Wi-Fi discovery, QR code scan, or manual address/PIN entry.
 */
export function PairPeerForm({
  isMobileRole,
  hostInput,
  pinInput,
  busyAction,
  scannerOpen,
  discoveredPeers,
  hasScannedNetwork,
  onHostChange,
  onPinChange,
  onPair,
  onDiscoverPeers,
  onOpenScanner,
  onCloseScanner,
  onQrScanned,
}: PairPeerFormProps) {
  const { t } = useI18n();
  const hostFieldId = useId();
  const pinFieldId = useId();
  const pinInputRef = useRef<HTMLInputElement | null>(null);

  const handleHostInput = (raw: string) => {
    const parsed = raw.includes('pin=') ? parsePairingQrPayload(raw) : null;
    if (parsed) {
      onHostChange(parsed.hostPort);
      onPinChange(parsed.pin);
      return;
    }
    onHostChange(raw);
  };

  const handleSelectDiscovered = (peer: DiscoveredLanPeer) => {
    onHostChange(peer.host);
    pinInputRef.current?.focus();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!hostInput.trim() || busyAction !== null) return;
    onPair();
  };

  const nearbySection = (
    <div className={styles.discoveryBlock}>
      <div className={styles.songsHeader}>
        <span className={styles.fieldLabel}>{t('sync.nearbyTitle')}</span>
        <Button
          variant="secondary"
          size="sm"
          icon="search"
          disabled={busyAction !== null}
          onClick={onDiscoverPeers}
        >
          {busyAction === 'discover' ? t('sync.scanningWifi') : t('sync.scanWifi')}
        </Button>
      </div>
      {discoveredPeers.length > 0 ? (
        <div className={styles.songList}>
          {discoveredPeers.map((peer) => (
            <div key={peer.deviceId} className={styles.songRow}>
              <div className={styles.songInfo}>
                <span className={styles.songTitleRow}>
                  <span className={styles.songTitle}>{peer.deviceName}</span>
                  {peer.pairingActive && <Badge tone="accent">{t('sync.listeningBadge')}</Badge>}
                  {peer.alreadyPaired && <Badge tone="success">{t('sync.pairedBadge')}</Badge>}
                </span>
                <span className={styles.songMeta}>{peer.host}</span>
              </div>
              <Button
                variant="secondary"
                size="sm"
                icon="phonelink_ring"
                disabled={busyAction !== null}
                onClick={() => handleSelectDiscovered(peer)}
              >
                {t('sync.useDevice')}
              </Button>
            </div>
          ))}
        </div>
      ) : (
        hasScannedNetwork && <p className={styles.subtitle}>{t('sync.noNearbyDevices')}</p>
      )}
    </div>
  );

  const manualForm = (
    <form className={styles.manualForm} onSubmit={handleSubmit}>
      <div className={styles.formGrid}>
        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor={hostFieldId}>
            {t('sync.addressLabel')}
          </label>
          <input
            id={hostFieldId}
            name="peerHost"
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            placeholder="192.168.1.42:47832"
            value={hostInput}
            onChange={(e) => handleHostInput(e.target.value)}
          />
        </div>
        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor={pinFieldId}>
            {t('sync.pinLabel')}
          </label>
          <input
            ref={pinInputRef}
            id={pinFieldId}
            name="pairingPin"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            maxLength={7}
            placeholder="482 917"
            value={pinInput}
            onChange={(e) => onPinChange(e.target.value)}
          />
        </div>
      </div>
      <div className={styles.actionsRow}>
        <Button
          type="submit"
          variant={isMobileRole ? 'secondary' : 'primary'}
          size="md"
          icon="phonelink_ring"
          disabled={busyAction !== null || !hostInput.trim()}
        >
          {busyAction === 'pair' ? t('sync.pairing') : t('sync.pairButton')}
        </Button>
      </div>
    </form>
  );

  return (
    <div className={styles.pairFlow}>
      {nearbySection}

      {isMobileRole ? (
        <>
          <div className={styles.qrHero}>
            <Button
              variant="primary"
              size="md"
              icon="qr_code_scanner"
              disabled={busyAction !== null}
              onClick={onOpenScanner}
            >
              {busyAction === 'pair' ? t('sync.pairing') : t('sync.scan')}
            </Button>
            <p className={styles.qrHeroHint}>
              {t('sync.scanHint', { action: t('sync.startPairing') })}
            </p>
          </div>
          <MobileDisclosure label={t('sync.enterManually')} icon="keyboard">
            {manualForm}
          </MobileDisclosure>
        </>
      ) : (
        <>
          {manualForm}
          <p className={styles.qrHeroHint}>{t('sync.pasteLinkHint')}</p>
        </>
      )}

      <QrPairScannerSheet open={scannerOpen} onScanned={onQrScanned} onClose={onCloseScanner} />
    </div>
  );
}
