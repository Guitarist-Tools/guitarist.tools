export interface ParsedPairingQr {
  readonly hostPort: string;
  readonly pin: string;
  readonly rawUri: string;
}

/**
 * Parses a Guitarist Tools desktop pairing QR payload (`gt-pair://<ip>:<port>?pin=<6-digit-pin>`)
 * or compatible URL/plain `host:port?pin=123456` text into validated `hostPort` and `pin`.
 */
export function parsePairingQrPayload(raw: string): ParsedPairingQr | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const normalized = trimmed.includes('://') ? trimmed : `gt-pair://${trimmed}`;
  try {
    const url = new URL(normalized);
    const scheme = url.protocol.toLowerCase();
    if (scheme !== 'gt-pair:' && scheme !== 'http:' && scheme !== 'https:') {
      return null;
    }

    const host = url.hostname.trim();
    const port = url.port.trim();
    const rawPin = url.searchParams.get('pin') ?? '';
    const pin = rawPin.replace(/\D/g, '');
    if (!host || !port || pin.length !== 6) {
      return null;
    }

    const portNum = Number(port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return null;
    }

    const hostPort = `${host}:${port}`;
    return {
      hostPort,
      pin,
      rawUri: `gt-pair://${hostPort}?pin=${pin}`,
    };
  } catch {
    return null;
  }
}

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<readonly { rawValue?: string }[]>;
}

interface BarcodeDetectorCtor {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
}

/**
 * Decodes a QR code from a `<canvas>` frame using native `BarcodeDetector` when available
 * and falling back cleanly to dynamically-imported `jsqr` (works offline on iOS WKWebView).
 */
export async function decodeQrFromCanvas(canvas: HTMLCanvasElement): Promise<string | null> {
  const win = window as unknown as { BarcodeDetector?: BarcodeDetectorCtor };
  if (typeof win.BarcodeDetector === 'function') {
    try {
      const detector = new win.BarcodeDetector({ formats: ['qr_code'] });
      const results = await detector.detect(canvas);
      const hit = results.find((item) => typeof item.rawValue === 'string' && item.rawValue.trim().length > 0);
      if (hit?.rawValue) return hit.rawValue;
    } catch {
      // Fall through to pure-JS decoder when BarcodeDetector fails or is stubbed.
    }
  }

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width <= 0 || canvas.height <= 0) return null;
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const { default: jsQR } = await import('jsqr');
  const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: 'attemptBoth',
  });
  return decoded?.data ?? null;
}
