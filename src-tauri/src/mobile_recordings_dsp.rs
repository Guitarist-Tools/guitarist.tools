//! Offline audio DSP utilities for mobile recordings:
//! - Reading & writing lossless 24-bit PCM WAV files cleanly via atomic `.part` renames.
//! - Trimming takes (`wet.wav`, `dry_di.wav`, `mix.wav`) and recomputing compact 120-bin peaks.
//! - Offline Song Mix bounce (`Rig + Mix`) summing the recorded stereo guitar with synced stems
//!   using the exact volume/mute/solo snapshot, playback rate, and guitar/backing balance dB.

use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};

use rig_core::rig::recorder::{downsample_peaks, write_pcm24_wav_header};
use symphonia::core::codecs::{CodecParameters, audio::AudioDecoderOptions};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::formats::probe::Hint;
use symphonia::core::io::{MediaSourceStream, MediaSourceStreamOptions};
use symphonia::core::meta::MetadataOptions;

const WAV_HEADER_LEN: usize = 44;
const PCM24_MAX: f32 = 8_388_607.0;
const PEAK_BINS: usize = 120;
const MAX_DECODE_FRAMES: usize = 48_000 * 60 * 15; // 15 minutes safety cap

/// Decoded interleaved floating-point PCM buffer.
#[derive(Debug, Clone)]
pub struct DecodedAudio {
    pub sample_rate: u32,
    pub channels: u16,
    pub samples: Vec<f32>,
}

/// One audible backing stem participating in an offline Song Mix bounce.
#[derive(Debug, Clone)]
pub struct BounceStemInput {
    pub path: PathBuf,
    pub gain: f32,
}

/// Parameters for bouncing a recorded wet stereo guitar take against song stems.
#[derive(Debug, Clone)]
pub struct SongMixBounceParams {
    pub wet_wav_path: PathBuf,
    pub mix_out_path: PathBuf,
    pub stems: Vec<BounceStemInput>,
    pub song_start_sec: f64,
    pub playback_rate: f64,
    pub guitar_gain_db: f32,
    pub backing_gain_db: f32,
}

/// Decodes any supported audio file (WAV, MP3, M4A, FLAC, OGG) into interleaved `f32` samples.
pub fn decode_audio_file(path: &Path) -> Result<DecodedAudio, String> {
    let file = File::open(path)
        .map_err(|e| format!("Could not open audio file {}: {e}", path.display()))?;
    let mss = MediaSourceStream::new(Box::new(file), MediaSourceStreamOptions::default());

    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(&ext.to_ascii_lowercase());
    }

    let mut format = symphonia::default::get_probe()
        .probe(
            &hint,
            mss,
            FormatOptions::default(),
            MetadataOptions::default(),
        )
        .map_err(|e| format!("Unsupported audio container {}: {e}", path.display()))?;

    let (track_id, audio_params) = format
        .tracks()
        .iter()
        .find_map(|t| match t.codec_params.as_ref() {
            Some(CodecParameters::Audio(params)) => Some((t.id, params.clone())),
            _ => None,
        })
        .ok_or_else(|| "No decodable audio track found.".to_string())?;

    let mut decoder = symphonia::default::get_codecs()
        .make_audio_decoder(&audio_params, &AudioDecoderOptions::default())
        .map_err(|e| format!("Unsupported audio codec: {e}"))?;

    let mut sample_rate = audio_params.sample_rate.unwrap_or(48_000);
    let mut out_channels = audio_params
        .channels
        .as_ref()
        .map_or(2u16, |c| u16::try_from(c.count()).unwrap_or(2))
        .clamp(1, 2);

    let mut samples: Vec<f32> = Vec::new();
    let mut packet_buf: Vec<f32> = Vec::new();

    loop {
        let packet = match format.next_packet() {
            Ok(Some(pkt)) => pkt,
            Err(SymphoniaError::ResetRequired) => {
                decoder.reset();
                continue;
            }
            Ok(None) | Err(_) => break,
        };
        if packet.track_id != track_id {
            continue;
        }
        let Ok(audio_buf) = decoder.decode(&packet) else {
            continue;
        };
        let spec = audio_buf.spec();
        sample_rate = spec.rate();
        let src_ch = spec.channels().count().max(1);
        out_channels = if src_ch == 1 { 1 } else { 2 };

        packet_buf.clear();
        audio_buf.copy_to_vec_interleaved::<f32>(&mut packet_buf);
        append_downmixed(&packet_buf, src_ch, &mut samples);

        let frames = samples.len() / usize::from(out_channels);
        if frames >= MAX_DECODE_FRAMES {
            break;
        }
    }

    Ok(DecodedAudio {
        sample_rate,
        channels: out_channels,
        samples,
    })
}

fn append_downmixed(interleaved: &[f32], src_ch: usize, out: &mut Vec<f32>) {
    if src_ch <= 2 {
        out.extend_from_slice(interleaved);
        return;
    }
    for frame in interleaved.chunks_exact(src_ch) {
        out.push(frame[0]);
        out.push(frame[1]);
    }
}

/// Writes interleaved `f32` audio into a 24-bit PCM WAV atomically via `.part` + rename.
pub fn write_pcm24_wav_atomic(
    dest_path: &Path,
    sample_rate: u32,
    channels: u16,
    samples: &[f32],
) -> Result<(), String> {
    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating {}: {e}", parent.display()))?;
    }
    let mut tmp_os = dest_path.as_os_str().to_os_string();
    tmp_os.push(".part");
    let tmp_path = PathBuf::from(tmp_os);

    let write_res: Result<(), String> = (|| {
        let file = File::create(&tmp_path)
            .map_err(|e| format!("Failed creating {}: {e}", tmp_path.display()))?;
        let mut writer = BufWriter::with_capacity(64 * 1024, file);

        let data_bytes = u32::try_from(samples.len().saturating_mul(3)).unwrap_or(u32::MAX - 36);
        let mut header = [0u8; WAV_HEADER_LEN];
        write_pcm24_wav_header(&mut header, data_bytes, sample_rate, channels);
        writer
            .write_all(&header)
            .map_err(|e| format!("Failed writing WAV header: {e}"))?;

        let mut bytes = [0u8; 3];
        for &sample in samples {
            let clamped = if sample.is_finite() {
                sample.clamp(-1.0, 1.0)
            } else {
                0.0
            };
            let scaled = (clamped * PCM24_MAX).round() as i32;
            let le = scaled.to_le_bytes();
            bytes[0] = le[0];
            bytes[1] = le[1];
            bytes[2] = le[2];
            writer
                .write_all(&bytes)
                .map_err(|e| format!("Failed writing WAV audio: {e}"))?;
        }
        writer
            .flush()
            .map_err(|e| format!("WAV flush error: {e}"))?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    fs::rename(&tmp_path, dest_path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("Failed replacing {}: {e}", dest_path.display())
    })
}

/// Computes `PEAK_BINS` normalized `[0.0, 1.0]` peaks from an interleaved float buffer.
pub fn compute_waveform_peaks(samples: &[f32], channels: u16) -> Vec<f32> {
    let ch = usize::from(channels.max(1));
    let frames = samples.len() / ch;
    if frames == 0 {
        return Vec::new();
    }
    let window = (frames / PEAK_BINS).max(1);
    let mut raw = Vec::with_capacity(frames.div_ceil(window));
    for chunk in samples.chunks(window * ch) {
        let mut peak = 0.0_f32;
        for &s in chunk {
            peak = peak.max(s.abs());
        }
        raw.push(peak.clamp(0.0, 1.0));
    }
    downsample_peaks(&raw, PEAK_BINS)
}

/// Trims a WAV file from `src_path` into a separate `dst_path` (e.g. a `.trim.part` staging file)
/// and returns `(duration_sec, peaks)`.
pub fn trim_wav_to_path(
    src_path: &Path,
    dst_path: &Path,
    start_sec: f64,
    end_sec: f64,
) -> Result<(f64, Vec<f32>), String> {
    if !start_sec.is_finite() || !end_sec.is_finite() {
        return Err("Trim range must be finite.".to_string());
    }
    let decoded = decode_audio_file(src_path)?;
    let ch = usize::from(decoded.channels.max(1));
    let total_frames = decoded.samples.len() / ch;
    if total_frames == 0 {
        return Err("Cannot trim an empty audio file.".to_string());
    }
    let sr = f64::from(decoded.sample_rate.max(8_000));
    let start_frame = ((start_sec.max(0.0) * sr).round() as usize).min(total_frames);
    let end_frame = ((end_sec.max(0.0) * sr).round() as usize).min(total_frames);
    if end_frame <= start_frame.saturating_add(16) {
        return Err("Trim selection is too short.".to_string());
    }

    let slice = &decoded.samples[start_frame * ch..end_frame * ch];
    write_pcm24_wav_atomic(dst_path, decoded.sample_rate, decoded.channels, slice)?;
    let duration = (end_frame - start_frame) as f64 / sr;
    let peaks = compute_waveform_peaks(slice, decoded.channels);
    Ok((duration, peaks))
}

/// Trims a WAV file in-place (atomically) to `[start_sec, end_sec]` and returns `(duration_sec, peaks)`.
#[cfg(test)]
pub fn trim_wav_in_place(
    path: &Path,
    start_sec: f64,
    end_sec: f64,
) -> Result<(f64, Vec<f32>), String> {
    trim_wav_to_path(path, path, start_sec, end_sec)
}

/// Bounces a stereo mix (`mix.wav`) combining the recorded wet guitar and all active backing stems.
pub fn bounce_song_mix(params: &SongMixBounceParams) -> Result<Vec<f32>, String> {
    let wet = decode_audio_file(&params.wet_wav_path)?;
    let wet_ch = usize::from(wet.channels.max(1));
    let total_frames = wet.samples.len() / wet_ch;
    if total_frames == 0 {
        return Err("Recorded guitar audio is empty.".to_string());
    }

    let guitar_gain = db_to_linear(params.guitar_gain_db);
    let backing_gain = db_to_linear(params.backing_gain_db);
    let mut mix = vec![0.0_f32; total_frames * 2];

    for f in 0..total_frames {
        let l = wet.samples[f * wet_ch];
        let r = if wet_ch >= 2 {
            wet.samples[f * wet_ch + 1]
        } else {
            l
        };
        mix[f * 2] = l * guitar_gain;
        mix[f * 2 + 1] = r * guitar_gain;
    }

    let rate = if params.playback_rate.is_finite() {
        params.playback_rate.clamp(0.5, 1.5)
    } else {
        1.0
    };
    let start_sec = if params.song_start_sec.is_finite() {
        params.song_start_sec.max(0.0)
    } else {
        0.0
    };

    for stem in &params.stems {
        if !stem.gain.is_finite() || stem.gain <= 0.0001 || !stem.path.is_file() {
            continue;
        }
        let Ok(decoded) = decode_audio_file(&stem.path) else {
            continue;
        };
        mix_stem_into_stereo(
            &mut mix,
            total_frames,
            wet.sample_rate,
            &decoded,
            start_sec,
            rate,
            stem.gain * backing_gain,
        );
    }

    for sample in &mut mix {
        *sample = soft_limit(*sample);
    }

    write_pcm24_wav_atomic(&params.mix_out_path, wet.sample_rate, 2, &mix)?;
    Ok(compute_waveform_peaks(&mix, 2))
}

fn mix_stem_into_stereo(
    mix: &mut [f32],
    total_frames: usize,
    target_sr: u32,
    stem: &DecodedAudio,
    start_sec: f64,
    playback_rate: f64,
    gain: f32,
) {
    let ch = usize::from(stem.channels.max(1));
    let stem_frames = stem.samples.len() / ch;
    if stem_frames < 2 {
        return;
    }
    let stem_sr = f64::from(stem.sample_rate.max(8_000));
    let inv_target_sr = 1.0 / f64::from(target_sr.max(8_000));
    let start_pos = start_sec * stem_sr;
    let src_stride = stem_sr * playback_rate * inv_target_sr;

    for f in 0..total_frames {
        let pos = start_pos + (f as f64) * src_stride;
        let idx = pos as usize;
        if idx >= stem_frames {
            break;
        }
        let next_idx = (idx + 1).min(stem_frames - 1);
        let frac = (pos - idx as f64) as f32;
        let l0 = stem.samples[idx * ch];
        let l1 = stem.samples[next_idx * ch];
        let r0 = if ch >= 2 {
            stem.samples[idx * ch + 1]
        } else {
            l0
        };
        let r1 = if ch >= 2 {
            stem.samples[next_idx * ch + 1]
        } else {
            l1
        };
        let l = l0 + (l1 - l0) * frac;
        let r = r0 + (r1 - r0) * frac;
        mix[f * 2] += l * gain;
        mix[f * 2 + 1] += r * gain;
    }
}

fn db_to_linear(db: f32) -> f32 {
    if db == f32::NEG_INFINITY || db <= -60.0 {
        0.0
    } else if !db.is_finite() {
        1.0
    } else {
        10.0_f32.powf(db.clamp(-60.0, 12.0) / 20.0)
    }
}

/// Transparent soft knee limiter above +/-0.92 so summed guitar + backing never hard-clips.
fn soft_limit(x: f32) -> f32 {
    let abs = x.abs();
    if abs <= 0.92 {
        return x;
    }
    let over = (abs - 0.92) / 0.08;
    let shaped = 0.92 + 0.075 * over.tanh();
    shaped.copysign(x)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("gt-rec-dsp-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn trims_24bit_wav_accurately_and_recomputes_peaks() {
        let dir = temp_dir("trim");
        let path = dir.join("take.wav");
        let sr = 48_000u32;
        let mut samples = vec![0.0_f32; (sr as usize) * 2]; // 1.0s stereo
        for f in 0..(sr as usize) {
            let amp = if (12_000..36_000).contains(&f) {
                0.6
            } else {
                0.05
            };
            let s = amp * (std::f32::consts::TAU * 440.0 * f as f32 / sr as f32).sin();
            samples[f * 2] = s;
            samples[f * 2 + 1] = s;
        }
        write_pcm24_wav_atomic(&path, sr, 2, &samples).expect("write wav");

        let (dur, peaks) = trim_wav_in_place(&path, 0.25, 0.75).expect("trim");
        assert!((dur - 0.5).abs() < 0.01);
        assert_ne!(peaks.len(), 0);
        assert!(peaks.iter().copied().fold(0.0_f32, f32::max) > 0.5);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn bounces_song_mix_with_backing_stem_and_soft_limiter() {
        let dir = temp_dir("bounce");
        let wet_path = dir.join("wet.wav");
        let stem_path = dir.join("drums.wav");
        let mix_path = dir.join("mix.wav");
        let sr = 48_000u32;
        let frames = 4_800usize; // 0.1s

        let wet_samples = vec![0.7_f32; frames * 2];
        let stem_samples = vec![0.7_f32; frames * 2];
        write_pcm24_wav_atomic(&wet_path, sr, 2, &wet_samples).expect("write wet");
        write_pcm24_wav_atomic(&stem_path, sr, 2, &stem_samples).expect("write stem");

        let peaks = bounce_song_mix(&SongMixBounceParams {
            wet_wav_path: wet_path,
            mix_out_path: mix_path.clone(),
            stems: vec![BounceStemInput {
                path: stem_path,
                gain: 1.0,
            }],
            song_start_sec: 0.0,
            playback_rate: 1.0,
            guitar_gain_db: 0.0,
            backing_gain_db: 0.0,
        })
        .expect("bounce");

        assert_ne!(peaks.len(), 0);
        let bounced = decode_audio_file(&mix_path).expect("decode mix");
        assert_eq!(bounced.channels, 2);
        assert_eq!(bounced.samples.len(), frames * 2);
        // 0.7 + 0.7 = 1.4 soft-limited strictly below 1.0
        for &s in &bounced.samples {
            assert!(
                s.abs() < 1.0,
                "soft limiter should keep sample < 1.0, got {s}"
            );
            assert!(s > 0.92, "summed signal should exceed soft knee, got {s}");
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn bounce_and_db_to_linear_guard_nan_and_infinite_inputs() {
        assert!((db_to_linear(f32::NAN) - 1.0).abs() < 1e-6);
        assert!((db_to_linear(f32::INFINITY) - 1.0).abs() < 1e-6);
        assert_eq!(db_to_linear(f32::NEG_INFINITY), 0.0);
        assert_eq!(db_to_linear(-80.0), 0.0);

        let dir = temp_dir("bounce-nan");
        let wet_path = dir.join("wet.wav");
        let stem_path = dir.join("drums.wav");
        let mix_path = dir.join("mix.wav");
        let sr = 48_000u32;
        let frames = 2_400usize;

        write_pcm24_wav_atomic(&wet_path, sr, 2, &vec![0.4_f32; frames * 2]).expect("write wet");
        write_pcm24_wav_atomic(&stem_path, sr, 2, &vec![0.3_f32; frames * 2]).expect("write stem");

        let peaks = bounce_song_mix(&SongMixBounceParams {
            wet_wav_path: wet_path,
            mix_out_path: mix_path.clone(),
            stems: vec![BounceStemInput {
                path: stem_path,
                gain: 1.0,
            }],
            song_start_sec: f64::NAN,
            playback_rate: f64::NAN,
            guitar_gain_db: f32::NAN,
            backing_gain_db: f32::INFINITY,
        })
        .expect("bounce with NaN params should fall back safely");

        assert_ne!(peaks.len(), 0);
        assert!(peaks.iter().all(|p| p.is_finite() && *p > 0.5));
        let bounced = decode_audio_file(&mix_path).expect("decode mix");
        assert!(bounced.samples.iter().all(|s| s.is_finite() && *s > 0.5));

        let _ = fs::remove_dir_all(&dir);
    }
}
