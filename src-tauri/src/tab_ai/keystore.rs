//! Optional OS credential-store persistence for desktop AI tab import keys.

use std::sync::Arc;

use serde::Serialize;

use super::session::{Provider, ZeroizingString, zeroize_bytes};

const KEYRING_SERVICE: &str = "tools.guitarist.studio.tab-ai";

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum KeyStoreError {
    /// Permanent unavailability: no OS credential store backend is configured or supported.
    Unavailable,
    /// Transient or runtime failure: locked keychain, cancelled prompt, corrupt blob, or I/O error.
    Failed,
}

pub(super) trait KeyStore: Send + Sync {
    fn is_available(&self) -> bool;
    #[cfg(target_os = "macos")]
    fn contains(&self, provider: Provider) -> Result<bool, KeyStoreError>;
    fn load(&self, provider: Provider) -> Result<Option<ZeroizingString>, KeyStoreError>;
    fn save(&self, provider: Provider, key: &str) -> Result<(), KeyStoreError>;
    fn delete(&self, provider: Provider) -> Result<(), KeyStoreError>;
}

struct OsKeyStore;

impl OsKeyStore {
    fn entry(provider: Provider) -> Result<keyring::Entry, KeyStoreError> {
        keyring::Entry::new(KEYRING_SERVICE, provider.account_name()).map_err(map_keyring_error)
    }
}

pub(super) fn map_keyring_error(error: keyring::Error) -> KeyStoreError {
    match error {
        keyring::Error::NoDefaultStore | keyring::Error::NotSupportedByStore(_) => {
            KeyStoreError::Unavailable
        }
        keyring::Error::BadEncoding(mut bytes) | keyring::Error::BadDataFormat(mut bytes, _) => {
            zeroize_bytes(&mut bytes);
            KeyStoreError::Failed
        }
        _ => KeyStoreError::Failed,
    }
}

impl KeyStore for OsKeyStore {
    fn is_available(&self) -> bool {
        keyring::Entry::store_status().is_ok()
    }

    #[cfg(target_os = "macos")]
    fn contains(&self, provider: Provider) -> Result<bool, KeyStoreError> {
        // Initialize keyring's default store. Its macOS search returns attributes only.
        // Even get_credential() would request the password and can trigger a prompt.
        if !self.is_available() {
            return Err(KeyStoreError::Unavailable);
        }
        let spec = std::collections::HashMap::from([
            ("service", KEYRING_SERVICE),
            ("user", provider.account_name()),
        ]);
        keyring_core::Entry::search(&spec)
            .map(|entries| !entries.is_empty())
            .map_err(map_keyring_error)
    }

    fn load(&self, provider: Provider) -> Result<Option<ZeroizingString>, KeyStoreError> {
        let entry = Self::entry(provider)?;
        match entry.get_password() {
            Ok(secret) => Ok(Some(ZeroizingString::new(secret))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(map_keyring_error(error)),
        }
    }

    fn save(&self, provider: Provider, key: &str) -> Result<(), KeyStoreError> {
        let entry = Self::entry(provider)?;
        entry.set_password(key).map_err(map_keyring_error)
    }

    fn delete(&self, provider: Provider) -> Result<(), KeyStoreError> {
        let entry = Self::entry(provider)?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(map_keyring_error(error)),
        }
    }
}

pub(super) fn os_key_store() -> Arc<dyn KeyStore> {
    Arc::new(OsKeyStore)
}

/// Safe non-secret key storage status returned to the desktop Settings UI.
#[expect(
    clippy::struct_excessive_bools,
    reason = "Flat JSON IPC response serialized directly for the desktop Settings UI"
)]
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyStatus {
    pub configured: bool,
    pub remembered: bool,
    pub store_available: bool,
    pub stored_for_session_only: bool,
}
