//! Binary length-prefixed TCP framing matching `src-tauri/jam-engine/app/protocol.py`.

use std::io::{self, Read, Write};

use serde::Serialize;

const HEADER_LEN: usize = 5;
const MAX_PAYLOAD_BYTES: usize = 1_048_576;

pub const MSG_CONFIG: u8 = 0x01;
pub const MSG_AUDIO_IN: u8 = 0x02;
pub const MSG_RESET: u8 = 0x03;
pub const MSG_SHUTDOWN: u8 = 0x04;

pub const MSG_READY: u8 = 0x10;
pub const MSG_AUDIO_OUT: u8 = 0x11;
pub const MSG_METRICS: u8 = 0x12;
pub const MSG_ERROR: u8 = 0x13;
pub const MSG_STATUS: u8 = 0x14;

pub fn write_frame<W: Write>(writer: &mut W, msg_type: u8, payload: &[u8]) -> Result<(), String> {
    if payload.len() > MAX_PAYLOAD_BYTES {
        return Err(format!(
            "Outgoing jam frame exceeds safety cap ({} bytes)",
            payload.len()
        ));
    }
    let mut header = [0u8; HEADER_LEN];
    header[0] = msg_type;
    let len_bytes = (payload.len() as u32).to_le_bytes();
    header[1..5].copy_from_slice(&len_bytes);
    writer
        .write_all(&header)
        .map_err(|e| format!("Failed writing jam frame header: {e}"))?;
    if !payload.is_empty() {
        writer
            .write_all(payload)
            .map_err(|e| format!("Failed writing jam frame payload: {e}"))?;
    }
    writer
        .flush()
        .map_err(|e| format!("Failed flushing jam frame: {e}"))
}

pub fn write_json_frame<W: Write, T: Serialize>(
    writer: &mut W,
    msg_type: u8,
    body: &T,
) -> Result<(), String> {
    let bytes = serde_json::to_vec(body)
        .map_err(|e| format!("Failed serializing jam control message: {e}"))?;
    write_frame(writer, msg_type, &bytes)
}

pub enum FrameRead {
    Frame(u8, Vec<u8>),
    Eof,
    Timeout,
}

pub fn read_frame<R: Read>(reader: &mut R) -> Result<Option<(u8, Vec<u8>)>, String> {
    match read_frame_or_timeout(reader)? {
        FrameRead::Frame(msg_type, payload) => Ok(Some((msg_type, payload))),
        FrameRead::Eof => Ok(None),
        FrameRead::Timeout => Err("Timed out waiting for jam worker frame".to_string()),
    }
}

pub fn read_frame_or_timeout<R: Read>(reader: &mut R) -> Result<FrameRead, String> {
    let mut header = [0u8; HEADER_LEN];
    let mut read_total = 0usize;
    while read_total < HEADER_LEN {
        match reader.read(&mut header[read_total..]) {
            Ok(0) if read_total == 0 => return Ok(FrameRead::Eof),
            Ok(0) => return Err("Unexpected EOF while reading jam frame header".to_string()),
            Ok(n) => read_total += n,
            Err(err) if err.kind() == io::ErrorKind::Interrupted => {}
            Err(err)
                if read_total == 0
                    && matches!(
                        err.kind(),
                        io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
                    ) =>
            {
                return Ok(FrameRead::Timeout);
            }
            Err(err) => return Err(format!("Failed reading jam frame header: {err}")),
        }
    }

    let msg_type = header[0];
    let payload_len = u32::from_le_bytes([header[1], header[2], header[3], header[4]]) as usize;
    if payload_len > MAX_PAYLOAD_BYTES {
        return Err(format!(
            "Incoming jam frame length {payload_len} exceeds cap {MAX_PAYLOAD_BYTES}"
        ));
    }
    if payload_len == 0 {
        return Ok(FrameRead::Frame(msg_type, Vec::new()));
    }

    let mut payload = vec![0u8; payload_len];
    reader
        .read_exact(&mut payload)
        .map_err(|e| format!("Failed reading jam frame payload: {e}"))?;
    Ok(FrameRead::Frame(msg_type, payload))
}

pub fn encode_f32_pcm(samples: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(samples.len() * 4);
    for &sample in samples {
        out.extend_from_slice(&sample.to_le_bytes());
    }
    out
}

pub fn decode_f32_pcm_into(bytes: &[u8], out: &mut Vec<f32>) {
    out.clear();
    let chunks = bytes.as_chunks::<4>().0;
    out.reserve(chunks.len());
    for chunk in chunks {
        out.push(f32::from_le_bytes(*chunk));
    }
}

#[cfg(test)]
pub fn decode_f32_pcm(bytes: &[u8]) -> Vec<f32> {
    let mut out = Vec::new();
    decode_f32_pcm_into(bytes, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use super::*;

    #[test]
    fn round_trips_framed_json_and_pcm_payloads() {
        let mut wire = Vec::new();
        let pcm = [0.25_f32, -0.5_f32, 0.75_f32, -1.0_f32];
        let encoded = encode_f32_pcm(&pcm);
        write_frame(&mut wire, MSG_AUDIO_IN, &encoded).expect("write pcm frame");
        write_frame(&mut wire, MSG_RESET, &[]).expect("write empty reset frame");

        let mut cursor = Cursor::new(wire);
        let first = read_frame(&mut cursor)
            .expect("read first")
            .expect("first frame");
        assert_eq!(first.0, MSG_AUDIO_IN);
        assert_eq!(decode_f32_pcm(&first.1), pcm);

        let second = read_frame(&mut cursor)
            .expect("read second")
            .expect("second frame");
        assert_eq!(second.0, MSG_RESET);
        assert_eq!(second.1, Vec::<u8>::new());

        assert!(read_frame(&mut cursor).expect("eof").is_none());
    }

    #[test]
    fn rejects_frames_exceeding_payload_cap() {
        let mut bad = vec![MSG_AUDIO_OUT];
        bad.extend_from_slice(&((MAX_PAYLOAD_BYTES as u32) + 1).to_le_bytes());
        let mut cursor = Cursor::new(bad);
        assert!(read_frame(&mut cursor).is_err());
    }
}
