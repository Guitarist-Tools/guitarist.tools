//! Pre-allocated in-place radix-2 Cooley-Tukey FFT and phase-advance spectral frame buffer.

use std::f64::consts::{PI, TAU};

/// Reusable radix-2 FFT workspace with precomputed Hann window, bit-reversal indices,
/// twiddle tables, and previous-frame phase/magnitude arrays for instantaneous frequency estimation.
pub struct SpectralBand {
    pub(crate) win_size: usize,
    pub(crate) fft_size: usize,
    pub(crate) hop_size: usize,
    pub(crate) sample_rate: f64,
    pub(crate) bin_hz: f64,
    hann: Vec<f64>,
    bitrev: Vec<usize>,
    tw_re: Vec<f64>,
    tw_im: Vec<f64>,
    re: Vec<f64>,
    im: Vec<f64>,
    pub(crate) mag: Vec<f64>,
    pub(crate) residual_mag: Vec<f64>,
    phase: Vec<f64>,
    prev_mag: Vec<f64>,
    prev_phase: Vec<f64>,
    pub(crate) inst_hz: Vec<f64>,
    has_prev: bool,
    ring: Vec<f32>,
    ring_pos: usize,
}

impl SpectralBand {
    /// Creates a pre-allocated spectral band for `win_size <= fft_size` (power-of-two `fft_size`).
    pub(crate) fn new(sample_rate: f64, win_size: usize, fft_size: usize, hop_size: usize) -> Self {
        let fft_n = fft_size.max(64).next_power_of_two();
        let win_n = win_size.clamp(32, fft_n);
        let hop_n = hop_size.clamp(1, win_n);
        let n_bins = fft_n / 2 + 1;

        let mut hann = vec![0.0_f64; win_n];
        let denom = if win_n > 1 { (win_n - 1) as f64 } else { 1.0 };
        for (i, w) in hann.iter_mut().enumerate() {
            *w = 0.5 * (1.0 - (TAU * i as f64 / denom).cos());
        }

        let log_n = fft_n.trailing_zeros();
        let mut bitrev = vec![0usize; fft_n];
        for (i, slot) in bitrev.iter_mut().enumerate() {
            let mut x = i;
            let mut r = 0usize;
            for _ in 0..log_n {
                r = (r << 1) | (x & 1);
                x >>= 1;
            }
            *slot = r;
        }

        // Precompute twiddle factors for each radix-2 butterfly stage (`len = 2, 4, ..., fft_n`).
        let mut tw_re = Vec::with_capacity(fft_n);
        let mut tw_im = Vec::with_capacity(fft_n);
        let mut len = 2usize;
        while len <= fft_n {
            let half = len / 2;
            let ang_step = -TAU / len as f64;
            for j in 0..half {
                let ang = ang_step * j as f64;
                tw_re.push(ang.cos());
                tw_im.push(ang.sin());
            }
            len <<= 1;
        }

        Self {
            win_size: win_n,
            fft_size: fft_n,
            hop_size: hop_n,
            sample_rate,
            bin_hz: sample_rate / fft_n as f64,
            hann,
            bitrev,
            tw_re,
            tw_im,
            re: vec![0.0; fft_n],
            im: vec![0.0; fft_n],
            mag: vec![0.0; n_bins],
            residual_mag: vec![0.0; n_bins],
            phase: vec![0.0; n_bins],
            prev_mag: vec![0.0; n_bins],
            prev_phase: vec![0.0; n_bins],
            inst_hz: vec![0.0; n_bins],
            has_prev: false,
            ring: vec![0.0; win_n],
            ring_pos: 0,
        }
    }

    pub(crate) fn reset(&mut self) {
        self.ring.fill(0.0);
        self.ring_pos = 0;
        self.prev_mag.fill(0.0);
        self.prev_phase.fill(0.0);
        self.has_prev = false;
    }

    pub(crate) const fn invalidate_phase(&mut self) {
        self.has_prev = false;
    }

    #[inline]
    pub(crate) fn push_sample(&mut self, sample: f32) {
        if let Some(slot) = self.ring.get_mut(self.ring_pos) {
            *slot = sample;
        }
        self.ring_pos += 1;
        if self.ring_pos >= self.win_size {
            self.ring_pos = 0;
        }
    }

    /// Runs the Hann-windowed FFT and updates magnitudes, residual magnitudes, and
    /// phase-advance instantaneous frequencies without allocating.
    pub(crate) fn compute(&mut self) {
        self.re.fill(0.0);
        self.im.fill(0.0);

        let win_n = self.win_size;
        let tail = win_n - self.ring_pos;
        for i in 0..tail {
            let s = f64::from(self.ring[self.ring_pos + i]);
            self.re[i] = s * self.hann[i];
        }
        for i in 0..self.ring_pos {
            let s = f64::from(self.ring[i]);
            let idx = tail + i;
            self.re[idx] = s * self.hann[idx];
        }

        // Bit-reversal permutation in place.
        let n = self.fft_size;
        for i in 0..n {
            let j = self.bitrev[i];
            if i < j {
                self.re.swap(i, j);
            }
        }

        // Iterative Cooley-Tukey butterfly stages using precomputed twiddle tables.
        let mut tw_offset = 0usize;
        let mut len = 2usize;
        while len <= n {
            let half = len / 2;
            let mut i = 0usize;
            while i < n {
                for j in 0..half {
                    let wr = self.tw_re[tw_offset + j];
                    let wi = self.tw_im[tw_offset + j];
                    let a = i + j;
                    let b = a + half;
                    let ur = self.re[a];
                    let ui = self.im[a];
                    let vr = self.re[b] * wr - self.im[b] * wi;
                    let vi = self.re[b] * wi + self.im[b] * wr;
                    self.re[a] = ur + vr;
                    self.im[a] = ui + vi;
                    self.re[b] = ur - vr;
                    self.im[b] = ui - vi;
                }
                i += len;
            }
            tw_offset += half;
            len <<= 1;
        }

        let n_bins = n / 2 + 1;
        let norm = 2.0 / win_n as f64;
        let hop_ratio = self.hop_size as f64 / n as f64;
        let phase_scale = n as f64 / (TAU * self.hop_size as f64);

        for b in 0..n_bins {
            let r = self.re[b];
            let im = self.im[b];
            let m = r.hypot(im) * norm;
            let ph = im.atan2(r);
            self.mag[b] = m;
            self.residual_mag[b] = m;
            self.phase[b] = ph;
        }

        // Compute refined frequency per bin: prefer phase advance when stable, otherwise
        // Gaussian (log-magnitude quadratic) interpolation on the Hann main lobe.
        for b in 0..n_bins {
            let log_bin = self.log_parabolic_bin(b);
            let mut inst_bin = log_bin;
            if self.has_prev && b >= 2 && b + 2 < n_bins {
                let pm = self.prev_mag[b];
                let cm = self.mag[b];
                if pm > 1e-7 && cm > 1e-7 {
                    let ratio = cm / pm;
                    if (0.2..=5.0).contains(&ratio) {
                        let expected = TAU * (b as f64) * hop_ratio;
                        let delta = wrap_pi(self.phase[b] - self.prev_phase[b] - expected);
                        let candidate = (b as f64) + delta * phase_scale;
                        if (candidate - log_bin).abs() <= 0.75 {
                            inst_bin = candidate;
                        }
                    }
                }
            }
            self.inst_hz[b] = (inst_bin * self.bin_hz).max(0.0);
        }

        self.prev_mag.copy_from_slice(&self.mag);
        self.prev_phase.copy_from_slice(&self.phase);
        self.has_prev = true;
    }

    #[inline]
    fn log_parabolic_bin(&self, b: usize) -> f64 {
        if b == 0 || b + 1 >= self.mag.len() {
            return b as f64;
        }
        let m0 = self.mag[b - 1].max(1e-12);
        let m1 = self.mag[b].max(1e-12);
        let m2 = self.mag[b + 1].max(1e-12);
        let y0 = m0.ln();
        let y1 = m1.ln();
        let y2 = m2.ln();
        let denom = y0 - 2.0 * y1 + y2;
        if denom >= -1e-12 {
            return b as f64;
        }
        let delta = (0.5 * (y0 - y2) / denom).clamp(-0.5, 0.5);
        b as f64 + delta
    }

    /// Finds the strongest spectral bin inside `[lo_hz, hi_hz]` using `residual_mag` (or `mag`).
    pub(crate) fn peak_in_range(
        &self,
        lo_hz: f64,
        hi_hz: f64,
        use_residual: bool,
    ) -> Option<(usize, f64, f64)> {
        let arr = if use_residual {
            &self.residual_mag
        } else {
            &self.mag
        };
        let n_bins = arr.len();
        let lo = (lo_hz / self.bin_hz).floor().max(1.0) as usize;
        let hi = ((hi_hz / self.bin_hz).ceil() as usize).min(n_bins.saturating_sub(2));
        if lo > hi {
            return None;
        }
        let mut best_b = 0usize;
        let mut best_m = 0.0_f64;
        for (b, &m) in arr.iter().enumerate().take(hi + 1).skip(lo) {
            if m > best_m && m >= arr[b - 1] && m >= arr[b + 1] {
                best_m = m;
                best_b = b;
            }
        }
        if best_b == 0 || best_m <= 1e-9 {
            return None;
        }
        let freq = if use_residual {
            // Walk at most 2 bins to the true local peak in raw `mag` so peeled shoulders never
            // snap frequency readings onto a coarse integer bin grid.
            let mut pk_b = best_b;
            for _ in 0..2 {
                if pk_b > 1 && self.mag[pk_b - 1] > self.mag[pk_b] {
                    pk_b -= 1;
                } else if pk_b + 2 < n_bins && self.mag[pk_b + 1] > self.mag[pk_b] {
                    pk_b += 1;
                } else {
                    break;
                }
            }
            self.inst_hz[pk_b]
        } else {
            self.inst_hz[best_b]
        };
        let tol = self.bin_hz * 0.5;
        if freq < lo_hz - tol || freq > hi_hz + tol {
            return None;
        }
        Some((best_b, freq, best_m))
    }

    /// Reads magnitude at an arbitrary frequency by linear interpolation.
    #[inline]
    pub(crate) fn sample_mag_at(&self, freq_hz: f64, use_residual: bool) -> f64 {
        let arr = if use_residual {
            &self.residual_mag
        } else {
            &self.mag
        };
        let pos = freq_hz / self.bin_hz;
        if pos < 0.0 {
            return 0.0;
        }
        let idx = pos as usize;
        if idx + 1 >= arr.len() {
            return arr.last().copied().unwrap_or(0.0);
        }
        let frac = pos - idx as f64;
        arr[idx] * (1.0 - frac) + arr[idx + 1] * frac
    }

    /// Subtracts `peel_mag` of spectral energy around `freq_hz` in quadrature using the exact
    /// analytical Hann main-lobe response strictly inside the `±2` window-bin zero crossings.
    pub(crate) fn subtract_hann_lobe_power(&mut self, freq_hz: f64, peel_mag: f64) {
        if peel_mag <= 0.0 || !freq_hz.is_finite() {
            return;
        }
        let win_bin_hz = self.sample_rate / self.win_size as f64;
        let span_hz = 2.0 * win_bin_hz;
        let lo = ((freq_hz - span_hz) / self.bin_hz).floor().max(1.0) as usize;
        let hi = (((freq_hz + span_hz) / self.bin_hz).ceil() as usize)
            .min(self.residual_mag.len().saturating_sub(1));
        for b in lo..=hi {
            let u = (b as f64 * self.bin_hz - freq_hz).abs() / win_bin_hz;
            if u < 2.0 {
                let h = if u < 1e-5 {
                    1.0
                } else if (u - 1.0).abs() < 1e-5 {
                    0.5
                } else {
                    ((PI * u).sin() / (PI * u * (1.0 - u * u))).abs()
                };
                let sub = peel_mag * 1.12 * h;
                let cur = self.residual_mag[b];
                self.residual_mag[b] = (cur * cur - sub * sub).max(0.0).sqrt();
            }
        }
    }
}

#[inline]
pub fn wrap_pi(angle: f64) -> f64 {
    let mut x = (angle + PI).rem_euclid(TAU) - PI;
    if x <= -PI {
        x += TAU;
    }
    x
}

/// 4th-order Butterworth anti-aliasing low-pass filter section.
#[derive(Clone, Copy)]
pub struct LowpassBiquad {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    z1: f64,
    z2: f64,
}

impl LowpassBiquad {
    pub(crate) fn new(cutoff_hz: f64, sample_rate: f64, q: f64) -> Self {
        let clamped_cutoff = cutoff_hz.clamp(20.0, sample_rate * 0.45);
        let w0 = TAU * clamped_cutoff / sample_rate;
        let cos_w0 = w0.cos();
        let alpha = w0.sin() / (2.0 * q);
        let a0 = 1.0 + alpha;
        Self {
            b0: ((1.0 - cos_w0) * 0.5) / a0,
            b1: (1.0 - cos_w0) / a0,
            b2: ((1.0 - cos_w0) * 0.5) / a0,
            a1: (-2.0 * cos_w0) / a0,
            a2: (1.0 - alpha) / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    #[inline]
    pub(crate) fn process(&mut self, x: f64) -> f64 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }

    pub(crate) const fn reset(&mut self) {
        self.z1 = 0.0;
        self.z2 = 0.0;
    }
}
