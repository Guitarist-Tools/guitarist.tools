import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  decodeQrFromCanvas,
  parsePairingQrPayload,
  type ParsedPairingQr,
} from '../../sync/pairingQr';
import { MobileActionSheet } from '../ui/MobileActionSheet';
import { Button } from '../ui/Primitives';
import styles from './QrPairScannerSheet.module.css';

interface QrPairScannerSheetProps {
  readonly open: boolean;
  readonly onScanned: (parsed: ParsedPairingQr) => void;
  readonly onClose: () => void;
}

const SCAN_INTERVAL_MS = 160;
const MAX_SCAN_EDGE_PX = 640;
const MAX_PHOTO_EDGE_PX = 1024;

function stopStream(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

async function decodeImageFile(file: File): Promise<string | null> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected photo.'));
      el.src = objectUrl;
    });
    const longest = Math.max(img.naturalWidth, img.naturalHeight, 1);
    const scale = Math.min(1, MAX_PHOTO_EDGE_PX / longest);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await decodeQrFromCanvas(canvas);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Mobile QR code scanner sheet with live rear-camera viewfinder and photo-capture fallback.
 * Recognizes Desktop `gt-pair://` QR codes offline via BarcodeDetector + lazy `jsqr`.
 */
export function QrPairScannerSheet({ open, onScanned, onClose }: QrPairScannerSheetProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const onScannedRef = useRef(onScanned);
  const [cameraState, setCameraState] = useState<'starting' | 'ready' | 'unavailable'>('starting');
  const [hint, setHint] = useState<string>(
    'Point your camera at the QR code in Settings → Sync on your computer.',
  );

  useEffect(() => {
    onScannedRef.current = onScanned;
  }, [onScanned]);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    let stream: MediaStream | null = null;
    let timerId: number | null = null;
    let decoding = false;

    const scanFrame = async () => {
      if (cancelled || decoding) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (vw <= 0 || vh <= 0) return;

      decoding = true;
      try {
        const scale = Math.min(1, MAX_SCAN_EDGE_PX / Math.max(vw, vh));
        canvas.width = Math.max(1, Math.round(vw * scale));
        canvas.height = Math.max(1, Math.round(vh * scale));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const raw = await decodeQrFromCanvas(canvas);
        if (cancelled || !raw) return;

        const parsed = parsePairingQrPayload(raw);
        if (parsed) {
          cancelled = true;
          if (timerId !== null) {
            window.clearInterval(timerId);
            timerId = null;
          }
          stopStream(stream);
          if (videoRef.current) videoRef.current.srcObject = null;
          onScannedRef.current(parsed);
        } else {
          setHint('QR code detected, but it is not a Guitarist Tools pairing code.');
        }
      } finally {
        decoding = false;
      }
    };

    const startCamera = async () => {
      setCameraState('starting');
      setHint('Point your camera at the QR code in Settings → Sync on your computer.');

      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraState('unavailable');
        setHint('Live camera preview is unavailable here. Use "Scan from Photo" below.');
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 1280 },
          },
          audio: false,
        });
        if (cancelled) {
          stopStream(stream);
          return;
        }
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => {});
        }
        if (cancelled) {
          stopStream(stream);
          return;
        }
        setCameraState('ready');
        timerId = window.setInterval(() => {
          void scanFrame();
        }, SCAN_INTERVAL_MS);
      } catch {
        if (!cancelled) {
          setCameraState('unavailable');
          setHint(
            'Camera access was blocked or unavailable. Allow Camera access in iOS Settings or tap "Scan from Photo" below.',
          );
        }
      }
    };

    void startCamera();

    const videoEl = videoRef.current;
    const canvasEl = canvasRef.current;
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearInterval(timerId);
      stopStream(stream);
      if (videoEl) videoEl.srcObject = null;
      if (canvasEl) {
        canvasEl.width = 0;
        canvasEl.height = 0;
      }
    };
  }, [open]);

  const handlePhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const raw = await decodeImageFile(file);
      const parsed = raw ? parsePairingQrPayload(raw) : null;
      if (parsed) {
        onScanned(parsed);
      } else {
        setHint('No Guitarist Tools pairing QR code found in that photo. Try getting closer and centering the QR code.');
      }
    } catch (err) {
      setHint(err instanceof Error ? err.message : 'Could not scan that photo.');
    }
  };

  return (
    <MobileActionSheet open={open} onClose={onClose} title="Scan Computer QR Code">
      <div className={styles.wrap}>
        {cameraState !== 'unavailable' ? (
          <div className={styles.viewport}>
            <video
              ref={videoRef}
              className={styles.video}
              playsInline
              muted
              autoPlay
              aria-label="QR code camera preview"
            />
            <div className={styles.reticle} aria-hidden="true">
              <span className={`${styles.corner} ${styles.cornerTl}`} />
              <span className={`${styles.corner} ${styles.cornerTr}`} />
              <span className={`${styles.corner} ${styles.cornerBl}`} />
              <span className={`${styles.corner} ${styles.cornerBr}`} />
              {cameraState === 'ready' && <span className={styles.scanLine} />}
            </div>
            {cameraState === 'starting' && (
              <div className={styles.loadingOverlay}>Starting camera…</div>
            )}
          </div>
        ) : (
          <div className={styles.fallbackBox}>
            <span className="material-symbols-outlined" aria-hidden="true">
              photo_camera
            </span>
          </div>
        )}

        <canvas ref={canvasRef} className={styles.hiddenCanvas} aria-hidden="true" />
        <p className={styles.hint}>{hint}</p>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className={styles.hiddenInput}
          onChange={(e) => void handlePhotoChange(e)}
        />

        <div className={styles.footerActions}>
          <Button
            variant={cameraState === 'unavailable' ? 'primary' : 'secondary'}
            size="md"
            icon="photo_camera"
            onClick={() => fileInputRef.current?.click()}
          >
            Scan from Photo
          </Button>
          <Button variant="ghost" size="md" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    </MobileActionSheet>
  );
}
