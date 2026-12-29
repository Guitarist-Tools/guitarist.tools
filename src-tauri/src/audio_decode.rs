//! Pure-Rust native audio decoder powered by `symphonia`.
//! Decodes MP3, M4A/MP4/AAC, FLAC, OGG/Vorbis, and WAV files into canonical 16-bit PCM WAV
//! so users never need to install external `ffmpeg` binaries for audio uploads.

use std::fs::File;
use std::io::Cursor;
use std::path::Path;

use symphonia::core::codecs::{CodecParameters, audio::AudioDecoderOptions};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::formats::probe::Hint;
use symphonia::core::io::{MediaSource, MediaSourceStream, MediaSourceStreamOptions};
use symphonia::core::meta::MetadataOptions;

const MAX_DECODED_WAV_BYTES: usize = 200 * 1024 * 1024;
const WAV_HEADER_LEN: usize = 44;

fn write_wav_header(buf: &mut [u8], data_bytes: u32, sample_rate: u32, channels: u16) {
    if buf.len() < WAV_HEADER_LEN {
        return;
    }
    let riff_size = 36u32.saturating_add(data_bytes);
    let byte_rate = sample_rate
        .saturating_mul(u32::from(channels))
        .saturating_mul(2);
    let block_align = channels.saturating_mul(2);

    buf[0..4].copy_from_slice(b"RIFF");
    buf[4..8].copy_from_slice(&riff_size.to_le_bytes());
    buf[8..12].copy_from_slice(b"WAVE");
    buf[12..16].copy_from_slice(b"fmt ");
    buf[16..20].copy_from_slice(&16u32.to_le_bytes()); // PCM fmt chunk size
    buf[20..22].copy_from_slice(&1u16.to_le_bytes()); // PCM format = 1
    buf[22..24].copy_from_slice(&channels.to_le_bytes());
    buf[24..28].copy_from_slice(&sample_rate.to_le_bytes());
    buf[28..32].copy_from_slice(&byte_rate.to_le_bytes());
    buf[32..34].copy_from_slice(&block_align.to_le_bytes());
    buf[34..36].copy_from_slice(&16u16.to_le_bytes()); // bits per sample
    buf[36..40].copy_from_slice(b"data");
    buf[40..44].copy_from_slice(&data_bytes.to_le_bytes());
}

/// Encodes interleaved signed 16-bit PCM samples into a canonical RIFF WAV byte buffer.
#[cfg(test)]
pub fn encode_pcm16_wav(samples: &[i16], sample_rate: u32, channels: u16) -> Vec<u8> {
    let max_samples = usize::try_from((u32::MAX - 36) / 2).unwrap_or(usize::MAX);
    let safe_samples = if samples.len() > max_samples {
        &samples[..max_samples]
    } else {
        samples
    };
    let data_bytes_usize = safe_samples.len().saturating_mul(2);
    let data_bytes = u32::try_from(data_bytes_usize).unwrap_or(u32::MAX - 36);

    let mut out = vec![0u8; WAV_HEADER_LEN];
    out.reserve(data_bytes_usize);
    write_wav_header(&mut out, data_bytes, sample_rate, channels);
    for &sample in safe_samples {
        out.extend_from_slice(&sample.to_le_bytes());
    }
    out
}

/// Decodes raw audio bytes (MP3, M4A/MP4/AAC, FLAC, OGG, WAV) into canonical 16-bit stereo/mono WAV.
pub fn decode_audio_bytes_to_wav(
    input_bytes: Vec<u8>,
    extension_hint: Option<&str>,
) -> Result<Vec<u8>, String> {
    if input_bytes.is_empty() {
        return Err("Cannot decode empty audio payload.".to_string());
    }
    decode_media_source_to_wav(
        Box::new(Cursor::new(input_bytes)),
        extension_hint,
        MAX_DECODED_WAV_BYTES,
    )
}

/// Decodes a local audio file directly from disk into canonical 16-bit stereo/mono WAV
/// without buffering the compressed file separately in memory.
pub fn decode_audio_file_to_wav(
    path: &Path,
    extension_hint: Option<&str>,
    max_decoded_bytes: usize,
) -> Result<Vec<u8>, String> {
    let file = File::open(path).map_err(|e| format!("Failed opening audio file: {e}"))?;
    let meta = file
        .metadata()
        .map_err(|e| format!("Failed inspecting audio file metadata: {e}"))?;
    if meta.len() == 0 {
        return Err("Cannot decode empty audio file.".to_string());
    }
    decode_media_source_to_wav(Box::new(file), extension_hint, max_decoded_bytes)
}

fn estimate_wav_capacity(n_frames: Option<u64>, channels: u16, max_decoded_bytes: usize) -> usize {
    let Some(frames) = n_frames else {
        return WAV_HEADER_LEN;
    };
    let estimated_data = frames.saturating_mul(u64::from(channels)).saturating_mul(2);
    let total = u64::try_from(WAV_HEADER_LEN)
        .unwrap_or(44)
        .saturating_add(estimated_data);
    usize::try_from(total)
        .unwrap_or(max_decoded_bytes)
        .min(max_decoded_bytes)
}

fn decode_media_source_to_wav(
    source: Box<dyn MediaSource>,
    extension_hint: Option<&str>,
    max_decoded_bytes: usize,
) -> Result<Vec<u8>, String> {
    let mss = MediaSourceStream::new(source, MediaSourceStreamOptions::default());

    let mut hint = Hint::new();
    if let Some(ext) = extension_hint {
        let trimmed = ext.trim().trim_start_matches('.').to_ascii_lowercase();
        if !trimmed.is_empty() {
            hint.with_extension(&trimmed);
        }
    }

    let mut format = symphonia::default::get_probe()
        .probe(
            &hint,
            mss,
            FormatOptions::default(),
            MetadataOptions::default(),
        )
        .map_err(|e| format!("Unsupported or unreadable audio container: {e}"))?;

    let (track_id, num_frames, audio_params) = format
        .tracks()
        .iter()
        .find_map(|t| match t.codec_params.as_ref() {
            Some(CodecParameters::Audio(params)) => Some((t.id, t.num_frames, params.clone())),
            _ => None,
        })
        .ok_or_else(|| "No decodable audio track found in file.".to_string())?;

    let mut decoder = symphonia::default::get_codecs()
        .make_audio_decoder(&audio_params, &AudioDecoderOptions::default())
        .map_err(|e| format!("Unsupported audio codec: {e}"))?;

    let mut sample_rate = audio_params.sample_rate.unwrap_or(44_100);
    let mut channels = audio_params
        .channels
        .as_ref()
        .map_or(2, |c| u16::try_from(c.count()).unwrap_or(2))
        .clamp(1, 2);

    let initial_cap = estimate_wav_capacity(num_frames, channels, max_decoded_bytes);
    let mut wav_out: Vec<u8> = Vec::with_capacity(initial_cap);
    wav_out.resize(WAV_HEADER_LEN, 0);
    let mut interleaved: Vec<f32> = Vec::new();

    loop {
        let packet = match format.next_packet() {
            Ok(Some(pkt)) => pkt,
            Ok(None) => break,
            Err(SymphoniaError::IoError(err))
                if err.kind() == std::io::ErrorKind::UnexpectedEof =>
            {
                break;
            }
            Err(SymphoniaError::ResetRequired) => {
                decoder.reset();
                continue;
            }
            Err(err) => {
                if wav_out.len() <= WAV_HEADER_LEN {
                    return Err(format!("Failed while reading audio packets: {err}"));
                }
                break;
            }
        };

        if packet.track_id != track_id {
            continue;
        }

        let audio_buf = match decoder.decode(&packet) {
            Ok(buf) => buf,
            Err(SymphoniaError::DecodeError(_)) => continue,
            Err(SymphoniaError::IoError(_)) => break,
            Err(err) => {
                if wav_out.len() <= WAV_HEADER_LEN {
                    return Err(format!("Failed while decoding audio frames: {err}"));
                }
                break;
            }
        };

        let spec = audio_buf.spec();
        sample_rate = spec.rate();
        let src_channels = spec.channels().count().max(1);
        channels = if src_channels == 1 { 1 } else { 2 };

        interleaved.clear();
        audio_buf.copy_to_vec_interleaved::<f32>(&mut interleaved);
        append_downmixed_pcm16_bytes(&interleaved, src_channels, &mut wav_out);
        if wav_out.len() > max_decoded_bytes {
            return Err(format!(
                "Decoded audio exceeds the {} MB limit. Trim the file or use a shorter track.",
                max_decoded_bytes / (1024 * 1024),
            ));
        }
    }

    let data_bytes_usize = wav_out.len().saturating_sub(WAV_HEADER_LEN);
    if data_bytes_usize == 0 {
        return Err("Decoded audio stream contained zero samples.".to_string());
    }

    drop(decoder);
    drop(format);
    let data_bytes = u32::try_from(data_bytes_usize).unwrap_or(u32::MAX - 36);
    write_wav_header(&mut wav_out, data_bytes, sample_rate, channels);
    Ok(wav_out)
}

fn append_downmixed_pcm16_bytes(interleaved: &[f32], src_channels: usize, out: &mut Vec<u8>) {
    if src_channels <= 2 {
        out.reserve(interleaved.len().saturating_mul(2));
        for &s in interleaved {
            out.extend_from_slice(&f32_to_i16(s).to_le_bytes());
        }
        return;
    }

    // Downmix multi-channel (e.g. 5.1) to stereo cleanly
    let frames = interleaved.len() / src_channels;
    out.reserve(frames.saturating_mul(4));
    for frame in 0..frames {
        let base = frame * src_channels;
        let mut left = 0.0f32;
        let mut right = 0.0f32;
        for ch in 0..src_channels {
            let v = interleaved[base + ch];
            if ch % 2 == 0 {
                left += v;
            } else {
                right += v;
            }
        }
        let norm = (src_channels as f32 * 0.5).max(1.0);
        out.extend_from_slice(&f32_to_i16(left / norm).to_le_bytes());
        out.extend_from_slice(&f32_to_i16(right / norm).to_le_bytes());
    }
}

fn f32_to_i16(sample: f32) -> i16 {
    (sample.clamp(-1.0, 1.0) * 32767.0).round() as i16
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrips_wav_through_symphonia_decoder() {
        // Synthesize a 0.05s 440 Hz stereo sine wave WAV
        let sr = 44_100u32;
        let frames = 2205usize;
        let mut samples = Vec::with_capacity(frames * 2);
        for i in 0..frames {
            let t = i as f32 / sr as f32;
            let s = f32_to_i16((2.0 * std::f32::consts::PI * 440.0 * t).sin() * 0.5);
            samples.push(s);
            samples.push(s);
        }
        let wav_in = encode_pcm16_wav(&samples, sr, 2);
        let wav_out = decode_audio_bytes_to_wav(wav_in, Some("wav"))
            .expect("decodes valid WAV via symphonia");
        assert!(wav_out.starts_with(b"RIFF"));
        assert_eq!(&wav_out[8..12], b"WAVE");
        assert_eq!(wav_out.len(), 44 + frames * 2 * 2);
    }

    #[test]
    fn rejects_empty_input_cleanly() {
        let err = decode_audio_bytes_to_wav(Vec::new(), Some("mp3")).unwrap_err();
        assert!(err.contains("empty"));
    }

    #[test]
    fn decodes_file_directly_from_disk_with_preallocated_capacity() {
        let sr = 44_100u32;
        let frames = 1024usize;
        let mut samples = Vec::with_capacity(frames * 2);
        for i in 0..frames {
            let s = f32_to_i16(((i as f32) / 32.0).sin() * 0.4);
            samples.push(s);
            samples.push(-s);
        }
        let wav_in = encode_pcm16_wav(&samples, sr, 2);
        let tmp_path =
            std::env::temp_dir().join(format!("gt-audio-decode-file-{}.wav", std::process::id()));
        std::fs::write(&tmp_path, &wav_in).expect("write temp wav");

        let wav_out = decode_audio_file_to_wav(&tmp_path, Some("wav"), MAX_DECODED_WAV_BYTES)
            .expect("decode file");
        let _ = std::fs::remove_file(&tmp_path);

        assert!(wav_out.starts_with(b"RIFF"));
        assert_eq!(&wav_out[8..12], b"WAVE");
        assert_eq!(wav_out.len(), 44 + frames * 2 * 2);
    }
}
