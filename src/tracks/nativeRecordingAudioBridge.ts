import { isTauriRuntime } from '../audio/nativeRhythmBridge';
import type { RecordingChannelMode, SimpleMediaDevice } from './recordingUtils';

const PACKET_MAGIC = 0x4754_4132; // "GTA2" (lossless stereo Float32 PCM)
const PACKET_HEADER_BYTES = 16;
const STEREO_F32_FRAME_BYTES = 8;

/** Deterministic Rust PCM batch window (matches `PCM_BATCH_MS = 8` in `recording_audio.rs`). */
export const NATIVE_PCM_BATCH_SEC = 0.008;
/** Target AudioWorklet jitter buffer depth locked by the PI clock-drift controller. */
export const NATIVE_WORKLET_TARGET_SEC = 0.02;

export interface NativePlayAlongCaptureInfo {
  readonly deviceName: string;
  readonly channels: number;
  readonly sampleRate: number;
  readonly bufferFrames: number;
}

export interface ParsedNativeAudioPacket {
  readonly sampleRate: number;
  readonly peak: number;
  readonly rms: number;
  /** Interleaved stereo Float32Array bytes (empty during preview-only metering). */
  readonly pcmBuffer: ArrayBuffer | null;
}

interface NativeAudioDeviceRow {
  readonly name: string;
  readonly displayName?: string;
  readonly isAdvanced?: boolean;
  readonly channels: number;
  readonly isDefault: boolean;
  readonly isAudioInterface: boolean;
  readonly isFractal: boolean;
}

interface NativeAudioDeviceListPayload {
  readonly inputs: readonly NativeAudioDeviceRow[];
  readonly recommendedInput: string | null;
}

/**
 * Parses a raw binary packet streamed over Tauri IPC from `src-tauri/src/recording_audio.rs`.
 * Header: 16 bytes LE (`u32 magic`, `u32 sampleRate`, `f32 peak`, `f32 rms`), followed by
 * optional interleaved stereo `f32` PCM bytes (8 bytes per stereo frame).
 */
export function parseNativeAudioPacket(raw: ArrayBuffer | Uint8Array): ParsedNativeAudioPacket | null {
  const bytes =
    raw instanceof Uint8Array
      ? raw
      : raw instanceof ArrayBuffer
        ? new Uint8Array(raw)
        : null;
  if (!bytes || bytes.byteLength < PACKET_HEADER_BYTES) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== PACKET_MAGIC) return null;

  const sampleRate = view.getUint32(4, true);
  const peak = Math.max(0, Math.min(1, view.getFloat32(8, true)));
  const rms = Math.max(0, Math.min(1, view.getFloat32(12, true)));

  const pcmBytes = bytes.byteLength - PACKET_HEADER_BYTES;
  let pcmBuffer: ArrayBuffer | null = null;
  if (pcmBytes >= STEREO_F32_FRAME_BYTES) {
    const alignedBytes = pcmBytes - (pcmBytes % STEREO_F32_FRAME_BYTES);
    const copy = new Uint8Array(alignedBytes);
    copy.set(bytes.subarray(PACKET_HEADER_BYTES, PACKET_HEADER_BYTES + alignedBytes));
    pcmBuffer = copy.buffer;
  }

  return { sampleRate, peak, rms, pcmBuffer };
}

/** Lists hardware audio input devices directly via CoreAudio / WASAPI / ALSA (never triggers WebKit getUserMedia). */
export async function listNativeAudioInputDevices(): Promise<{
  readonly devices: SimpleMediaDevice[];
  readonly recommendedDeviceId: string;
} | null> {
  if (!isTauriRuntime()) return null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const list = await invoke<NativeAudioDeviceListPayload>('list_audio_devices');
    if (!list || !Array.isArray(list.inputs)) return null;
    const primaryInputs = list.inputs.filter((dev) => !dev.isAdvanced);
    const sourceInputs = primaryInputs.length > 0 ? primaryInputs : list.inputs;
    const devices: SimpleMediaDevice[] = sourceInputs.map((dev) => {
      const displayName = dev.displayName?.trim() || dev.name;
      return {
        deviceId: dev.name,
        label: dev.channels > 2 ? `${displayName} (${dev.channels}ch)` : displayName,
      };
    });
    return {
      devices,
      recommendedDeviceId: list.recommendedInput ?? devices[0]?.deviceId ?? '',
    };
  } catch {
    return null;
  }
}

export interface StartNativeCaptureOptions {
  readonly deviceName: string;
  readonly channelMode: RecordingChannelMode;
  readonly onPacket: (packet: ParsedNativeAudioPacket) => void;
}

/**
 * Starts an input-only native CoreAudio / WASAPI / ALSA stream in Rust so Play-Along Video
 * Recording captures live guitar/mic levels & recording audio with ZERO speaker interruption.
 */
export async function startNativePlayAlongCapture(
  options: StartNativeCaptureOptions,
): Promise<NativePlayAlongCaptureInfo> {
  const { Channel, invoke } = await import('@tauri-apps/api/core');
  const channel = new Channel<ArrayBuffer | Uint8Array>();
  channel.onmessage = (raw) => {
    const parsed = parseNativeAudioPacket(raw);
    if (parsed) {
      options.onPacket(parsed);
    }
  };

  return invoke<NativePlayAlongCaptureInfo>('start_play_along_audio_capture', {
    deviceName: options.deviceName || null,
    channelMode: options.channelMode,
    onPacket: channel,
  });
}

export async function stopNativePlayAlongCapture(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('stop_play_along_audio_capture');
  } catch {
    // Ignore shutdown errors if backend is already closed.
  }
}

export async function setNativePlayAlongChannelMode(mode: RecordingChannelMode): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('set_play_along_audio_channel_mode', { channelMode: mode });
  } catch {
    // Ignore if stream is inactive.
  }
}

export async function setNativePlayAlongStreaming(enabled: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('set_play_along_audio_streaming', { enabled });
  } catch {
    // Ignore if stream is inactive.
  }
}
