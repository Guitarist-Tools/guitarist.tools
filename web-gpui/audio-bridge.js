/**
 * Low-latency Web Audio API bridge for the constrained GPUI WebAssembly build.
 * Captures mono microphone / USB audio interface frames and forwards them to
 * Rust YIN pitch detection exported via `push_web_audio_pcm`.
 */
export function attachWebAudioBridge(pushPcmFn) {
  let audioCtx = null;
  let mediaStream = null;
  let processor = null;
  let active = false;

  async function startWebAudio() {
    if (active) return true;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
      },
    });
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioContextCtor({ latencyHint: "interactive" });
    const source = audioCtx.createMediaStreamSource(stream);
    processor = audioCtx.createScriptProcessor(2048, 1, 1);
    processor.onaudioprocess = (ev) => {
      if (!active) return;
      const input = ev.inputBuffer.getChannelData(0);
      try {
        pushPcmFn(input, audioCtx.sampleRate);
      } catch {
        // Ignore transient WASM borrow errors during frame drop
      }
    };
    source.connect(processor);
    processor.connect(audioCtx.destination);
    mediaStream = stream;
    active = true;
    return true;
  }

  function stopWebAudio() {
    active = false;
    if (processor) {
      processor.disconnect();
      processor = null;
    }
    if (mediaStream) {
      for (const track of mediaStream.getTracks()) track.stop();
      mediaStream = null;
    }
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
  }

  window.__guitaristWebAudio = {
    start: startWebAudio,
    stop: stopWebAudio,
    isActive: () => active,
  };
}
