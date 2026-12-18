//! Session-scoped provider credentials, active request slots, and early-cancel tracking.

use std::collections::{HashMap, HashSet, VecDeque};
use std::fmt;

use reqwest::header::HeaderValue;
use serde::Deserialize;
use tokio_util::sync::CancellationToken;

use super::keystore::KeyStatus;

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
    pub(super) const fn account_name(self) -> &'static str {
        match self {
            Self::OpenAi => "openai",
            Self::Gemini => "gemini",
        }
    }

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

/// Owned `String` guard that scrubs its heap buffer with volatile zeros on drop and redacts debug output.
pub(super) struct ZeroizingString(String);

impl ZeroizingString {
    pub(super) const fn new(inner: String) -> Self {
        Self(inner)
    }

    pub(super) fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for ZeroizingString {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("ZeroizingString([REDACTED])")
    }
}

impl Drop for ZeroizingString {
    fn drop(&mut self) {
        zeroize_string(&mut self.0);
    }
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
    remembered: HashSet<Provider>,
    hydrated: HashSet<Provider>,
    store_available: Option<bool>,
    active: HashMap<String, (Provider, CancellationToken)>,
    pre_cancelled: VecDeque<String>,
}

impl Session {
    pub(super) fn cancel_provider(&self, provider: Provider) {
        for (owner, token) in self.active.values() {
            if *owner == provider {
                token.cancel();
            }
        }
    }

    pub(super) fn is_hydrated(&self, provider: Provider) -> bool {
        self.hydrated.contains(&provider)
    }

    pub(super) fn mark_hydrated(&mut self, provider: Provider) {
        self.hydrated.insert(provider);
    }

    pub(super) fn is_remembered(&self, provider: Provider) -> bool {
        self.remembered.contains(&provider)
    }

    pub(super) fn set_remembered(&mut self, provider: Provider, remembered: bool) {
        if remembered {
            self.remembered.insert(provider);
        } else {
            self.remembered.remove(&provider);
        }
    }

    pub(super) const fn store_available(&self) -> Option<bool> {
        self.store_available
    }

    pub(super) const fn set_store_available(&mut self, available: bool) {
        self.store_available = Some(available);
    }

    pub(super) const fn set_store_available_if_unknown(&mut self, available: bool) {
        if self.store_available.is_none() {
            self.store_available = Some(available);
        }
    }

    pub(super) fn get_or_insert_store_available(&mut self, probed: bool) -> bool {
        *self.store_available.get_or_insert(probed)
    }

    pub(super) fn insert_key(&mut self, provider: Provider, secret: SecretKey) {
        self.keys.insert(provider, secret);
    }

    pub(super) fn insert_key_if_absent(&mut self, provider: Provider, secret: SecretKey) {
        self.keys.entry(provider).or_insert(secret);
    }

    pub(super) fn remove_key(&mut self, provider: Provider) {
        self.keys.remove(&provider);
    }

    pub(super) fn snapshot(&self, provider: Provider, stored_for_session_only: bool) -> KeyStatus {
        let remembered = self.is_remembered(provider);
        KeyStatus {
            configured: self.has_key(provider) || (remembered && !self.is_hydrated(provider)),
            remembered,
            store_available: self.store_available.unwrap_or(false),
            stored_for_session_only,
        }
    }

    #[cfg(test)]
    pub(super) fn set_key(&mut self, provider: Provider, key: &str) -> Result<(), &'static str> {
        let trimmed = key.trim();
        if trimmed.is_empty() {
            self.keys.remove(&provider);
        } else {
            self.keys.insert(provider, SecretKey::new(trimmed)?);
        }
        self.cancel_provider(provider);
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
        let secret = self.keys.get(&provider).ok_or_else(|| {
            if self.is_remembered(provider) {
                "keystore_read_failed"
            } else {
                "missing_key"
            }
        })?;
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
