//! C-ABI WebAssembly FFI exports for `PolyTuner` inside a Web `AudioWorkletProcessor`.

use crate::{MAX_STRINGS, PolyTuner, StringTarget, TunerMode};

/// Fixed capacity (samples) of the reusable input transfer buffer per `tuner_process` call.
pub const WASM_INPUT_CAPACITY: usize = 2048;

/// Output buffer layout (`f64` elements):
/// - `[0]`: `active_view` (`0.0 = poly`, `1.0 = chromatic`)
/// - `[1]`: `rms`
/// - `[2]`: `peak`
/// - `[3]`: `has_mono` (`1.0` or `0.0`)
/// - `[4]`: `mono_midi`
/// - `[5]`: `mono_freq`
/// - `[6]`: `mono_cents`
/// - `[7]`: `mono_clarity`
/// - `[8]`: `mono_matched_string` (`-1.0` when unmatched)
/// - `[9]`: `mono_target_cents`
/// - `[10 + s * 6 .. +6]`: `[active, cents, frequency, confidence, level, masked]`
pub const WASM_OUTPUT_LEN: usize = 10 + MAX_STRINGS * 6;

/// Opaque handle owning a [`PolyTuner`] and pre-allocated FFI transfer buffers.
pub struct WasmTuner {
    tuner: PolyTuner,
    input: Vec<f32>,
    targets_raw: Vec<f64>,
    targets_scratch: Vec<StringTarget>,
    output: Vec<f64>,
}

impl WasmTuner {
    fn new(sample_rate: f64) -> Self {
        Self {
            tuner: PolyTuner::new(sample_rate),
            input: vec![0.0; WASM_INPUT_CAPACITY],
            targets_raw: vec![0.0; MAX_STRINGS * 3],
            targets_scratch: Vec::with_capacity(MAX_STRINGS),
            output: vec![0.0; WASM_OUTPUT_LEN],
        }
    }

    fn write_output(&mut self) {
        let snap = self.tuner.snapshot();
        self.output.fill(0.0);
        self.output[0] = f64::from(snap.active_view.as_code());
        self.output[1] = f64::from(snap.rms);
        self.output[2] = f64::from(snap.peak);
        if let Some(mono) = snap.mono {
            self.output[3] = 1.0;
            self.output[4] = f64::from(mono.midi_note);
            self.output[5] = mono.frequency;
            self.output[6] = mono.cents;
            self.output[7] = mono.clarity;
            self.output[8] = f64::from(mono.matched_string);
            self.output[9] = mono.target_cents;
        } else {
            self.output[8] = -1.0;
        }
        for (i, st) in snap.strings.iter().take(MAX_STRINGS).enumerate() {
            let base = 10 + i * 6;
            self.output[base] = if st.active { 1.0 } else { 0.0 };
            self.output[base + 1] = f64::from(st.cents);
            self.output[base + 2] = st.frequency;
            self.output[base + 3] = f64::from(st.confidence);
            self.output[base + 4] = f64::from(st.level);
            self.output[base + 5] = if st.masked { 1.0 } else { 0.0 };
        }
    }
}

/// Allocates a new [`WasmTuner`] handle on the WASM heap.
#[unsafe(no_mangle)]
pub extern "C" fn tuner_create(sample_rate: f64) -> *mut WasmTuner {
    Box::into_raw(Box::new(WasmTuner::new(sample_rate)))
}

/// Frees a [`WasmTuner`] handle previously created by [`tuner_create`].
#[unsafe(no_mangle)]
pub extern "C" fn tuner_destroy(ptr: *mut WasmTuner) {
    if ptr.is_null() {
        return;
    }
    // SAFETY: Caller passes a pointer returned by `tuner_create` exactly once.
    unsafe {
        drop(Box::from_raw(ptr));
    }
}

/// Returns the mutable pointer to the `WASM_INPUT_CAPACITY`-sample `f32` input buffer.
#[unsafe(no_mangle)]
pub extern "C" fn tuner_input_ptr(ptr: *mut WasmTuner) -> *mut f32 {
    if ptr.is_null() {
        return std::ptr::null_mut();
    }
    // SAFETY: `ptr` is a live `WasmTuner` pointer owned by the host.
    unsafe { (*ptr).input.as_mut_ptr() }
}

/// Returns the mutable pointer to the `MAX_STRINGS * 3` `f64` target config buffer.
#[unsafe(no_mangle)]
pub extern "C" fn tuner_targets_ptr(ptr: *mut WasmTuner) -> *mut f64 {
    if ptr.is_null() {
        return std::ptr::null_mut();
    }
    // SAFETY: `ptr` is a live `WasmTuner` pointer owned by the host.
    unsafe { (*ptr).targets_raw.as_mut_ptr() }
}

/// Applies string targets written into [`tuner_targets_ptr`], `a4_hz`, and `mode`.
#[unsafe(no_mangle)]
pub extern "C" fn tuner_configure(ptr: *mut WasmTuner, string_count: u32, a4_hz: f64, mode: u32) {
    if ptr.is_null() {
        return;
    }
    // SAFETY: `ptr` is a live `WasmTuner` pointer owned by the host.
    let state = unsafe { &mut *ptr };
    let count = (string_count as usize).min(MAX_STRINGS);
    state.targets_scratch.clear();
    for i in 0..count {
        let base = i * 3;
        state.targets_scratch.push(StringTarget {
            target_hz: state.targets_raw[base],
            inharmonicity_b: state.targets_raw[base + 1],
            capture_cents: state.targets_raw[base + 2] as f32,
        });
    }
    state
        .tuner
        .configure(&state.targets_scratch, a4_hz, TunerMode::from_code(mode));
}

/// Processes `frame_count` samples from [`tuner_input_ptr`].
/// Returns `1` if a new analysis snapshot was written into [`tuner_output_ptr`], else `0`.
#[unsafe(no_mangle)]
pub extern "C" fn tuner_process(ptr: *mut WasmTuner, frame_count: u32) -> u32 {
    if ptr.is_null() {
        return 0;
    }
    // SAFETY: `ptr` is a live `WasmTuner` pointer owned by the host.
    let state = unsafe { &mut *ptr };
    let len = (frame_count as usize).min(WASM_INPUT_CAPACITY);
    let updated = state.tuner.push_samples(&state.input[..len]).is_some();
    if updated {
        state.write_output();
        1
    } else {
        0
    }
}

/// Returns the read-only pointer to the `WASM_OUTPUT_LEN` `f64` snapshot output buffer.
#[unsafe(no_mangle)]
pub extern "C" fn tuner_output_ptr(ptr: *mut WasmTuner) -> *const f64 {
    if ptr.is_null() {
        return std::ptr::null();
    }
    // SAFETY: `ptr` is a live `WasmTuner` pointer owned by the host.
    unsafe { (*ptr).output.as_ptr() }
}
