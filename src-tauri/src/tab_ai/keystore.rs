//! Optional OS credential-store persistence for desktop AI tab import keys.

use std::sync::{Arc, LazyLock};

use serde::Serialize;

use super::session::{Provider, ZeroizingString, zeroize_bytes};

const KEYRING_SERVICE: &str = "tools.guitarist.studio.tab-ai";

static DEFAULT_STORE_INIT: LazyLock<keyring_core::Result<()>> = LazyLock::new(init_default_store);

fn init_default_store() -> keyring_core::Result<()> {
    #[cfg(target_os = "macos")]
    let store = apple_native_keyring_store::keychain::Store::new()?;
    #[cfg(target_os = "windows")]
    let store = windows_native_keyring_store::Store::new()?;
    #[cfg(all(
        unix,
        not(any(target_os = "macos", target_os = "ios", target_os = "android"))
    ))]
    let store = zbus_secret_service_keyring_store::Store::new()?;
    #[cfg(all(any(unix, windows), not(any(target_os = "ios", target_os = "android"))))]
    {
        keyring_core::set_default_store(store);
        Ok(())
    }
    #[cfg(not(all(any(unix, windows), not(any(target_os = "ios", target_os = "android")))))]
    Err(keyring_core::Error::NoDefaultStore)
}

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
    fn entry(provider: Provider) -> Result<keyring_core::Entry, KeyStoreError> {
        if DEFAULT_STORE_INIT.is_err() {
            return Err(KeyStoreError::Unavailable);
        }
        keyring_core::Entry::new(KEYRING_SERVICE, provider.account_name())
            .map_err(map_keyring_error)
    }
}

pub(super) fn map_keyring_error(error: keyring_core::Error) -> KeyStoreError {
    match error {
        keyring_core::Error::NoDefaultStore | keyring_core::Error::NotSupportedByStore(_) => {
            KeyStoreError::Unavailable
        }
        keyring_core::Error::BadEncoding(mut bytes)
        | keyring_core::Error::BadDataFormat(mut bytes, _) => {
            zeroize_bytes(&mut bytes);
            KeyStoreError::Failed
        }
        _ => KeyStoreError::Failed,
    }
}

impl KeyStore for OsKeyStore {
    fn is_available(&self) -> bool {
        DEFAULT_STORE_INIT.is_ok()
    }

    #[cfg(target_os = "macos")]
    fn contains(&self, provider: Provider) -> Result<bool, KeyStoreError> {
        // Initialize the default store. Its macOS search returns attributes only.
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
            Err(keyring_core::Error::NoEntry) => Ok(None),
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
            Ok(()) | Err(keyring_core::Error::NoEntry) => Ok(()),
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
