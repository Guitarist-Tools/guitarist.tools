//! Session-scoped provider credentials, active request slots, and early-cancel tracking.

use std::collections::{HashMap, VecDeque};
use std::fmt;

use reqwest::header::HeaderValue;
use serde::Deserialize;
use tokio_util::sync::CancellationToken;

pub(super) const MAX_ACTIVE: usize = 2;
pub(super) const MAX_KEY_BYTES: usize = 1024;
pub(super) const MAX_PRE_CANCELLED: usize = 64;

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    OpenAi,
    Gemini,
}

impl Provider {
    pub(super) fn validate_key(key: &str) -> Result<(), &'static str> {
        if key.is_empty() || key.len() > MAX_KEY_BYTES || !key.bytes().all(|b| b.is_ascii_graphic())
        {
            return Err("invalid_key");
        }
        Ok(())
    }

    pub(super) fn credential(self, key: &str) -> Result<HeaderValue, &'static str> {
        Self::validate_key(key)?;
        let mut value = match self {
            Self::OpenAi => {
                let mut raw = Vec::with_capacity(7 + key.len());
                raw.extend_from_slice(b"Bearer ");
                raw.extend_from_slice(key.as_bytes());
                let header = HeaderValue::from_bytes(&raw);
                zeroize_bytes(&mut raw);
                header
            }
            Self::Gemini => HeaderValue::from_bytes(key.as_bytes()),
        }
        .map_err(|_| "invalid_key")?;
        value.set_sensitive(true);
        Ok(value)
    }
}

/// Overwrites every byte in `bytes` with zero using volatile writes so the compiler
/// cannot elide the wipe before deallocation.
pub(super) fn zeroize_bytes(bytes: &mut [u8]) {
    for byte in bytes {
        // SAFETY: `byte` is a valid, aligned, exclusively borrowed `&mut u8` pointing into
        // an initialized slice; writing `0` preserves all type invariants.
        unsafe {
            std::ptr::write_volatile(byte, 0);
        }
    }
    std::sync::atomic::compiler_fence(std::sync::atomic::Ordering::SeqCst);
}

/// Zeroizes the heap buffer of a `String` in place and leaves it empty.
pub(super) fn zeroize_string(text: &mut String) {
    let mut bytes = std::mem::take(text).into_bytes();
    zeroize_bytes(&mut bytes);
}

/// In-memory API key wrapper that scrubs its backing buffer on drop and redacts debug output.
pub(super) struct SecretKey(Vec<u8>);

impl SecretKey {
    pub(super) fn new(raw: &str) -> Result<Self, &'static str> {
        Provider::validate_key(raw)?;
        Ok(Self(raw.as_bytes().to_vec()))
    }

    pub(super) fn as_str(&self) -> Result<&str, &'static str> {
        std::str::from_utf8(&self.0).map_err(|_| "invalid_key")
    }
}

impl fmt::Debug for SecretKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SecretKey([REDACTED])")
    }
}

impl Drop for SecretKey {
    fn drop(&mut self) {
        zeroize_bytes(&mut self.0);
    }
}

pub(super) fn valid_request_id(id: &str) -> bool {
    id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
}

#[derive(Default)]
pub(super) struct Session {
    keys: HashMap<Provider, SecretKey>,
    active: HashMap<String, (Provider, CancellationToken)>,
    pre_cancelled: VecDeque<String>,
}

impl Session {
    pub(super) fn set_key(&mut self, provider: Provider, key: &str) -> Result<(), &'static str> {
        let trimmed = key.trim();
        if trimmed.is_empty() {
            self.keys.remove(&provider);
        } else {
            self.keys.insert(provider, SecretKey::new(trimmed)?);
        }
        for (owner, token) in self.active.values() {
            if *owner == provider {
                token.cancel();
            }
        }
        Ok(())
    }

    pub(super) fn has_key(&self, provider: Provider) -> bool {
        self.keys.contains_key(&provider)
    }

    pub(super) fn begin(
        &mut self,
        provider: Provider,
        id: &str,
    ) -> Result<(HeaderValue, CancellationToken), &'static str> {
        if !valid_request_id(id) {
            return Err("invalid_request");
        }
        if let Some(pos) = self.pre_cancelled.iter().position(|entry| entry == id) {
            self.pre_cancelled.remove(pos);
            return Err("cancelled");
        }
        if self.active.len() >= MAX_ACTIVE || self.active.contains_key(id) {
            return Err("busy");
        }
        let secret = self.keys.get(&provider).ok_or("missing_key")?;
        let credential = provider.credential(secret.as_str()?)?;
        let token = CancellationToken::new();
        self.active.insert(id.to_owned(), (provider, token.clone()));
        Ok((credential, token))
    }

    pub(super) fn finish(&mut self, id: &str) {
        self.active.remove(id);
    }

    pub(super) fn cancel(&mut self, id: &str) {
        if let Some((_, token)) = self.active.get(id) {
            token.cancel();
            return;
        }
        if !valid_request_id(id) || self.pre_cancelled.iter().any(|entry| entry == id) {
            return;
        }
        if self.pre_cancelled.len() >= MAX_PRE_CANCELLED {
            self.pre_cancelled.pop_front();
        }
        self.pre_cancelled.push_back(id.to_owned());
    }

    #[cfg(test)]
    pub(super) fn active_count(&self) -> usize {
        self.active.len()
    }

    #[cfg(test)]
    pub(super) fn is_active(&self, id: &str) -> bool {
        self.active.contains_key(id)
    }

    #[cfg(test)]
    pub(super) fn pre_cancelled_len(&self) -> usize {
        self.pre_cancelled.len()
    }

    #[cfg(test)]
    pub(super) fn key_count(&self) -> usize {
        self.keys.len()
    }
}
