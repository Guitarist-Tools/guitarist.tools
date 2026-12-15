//! Optional OS credential-store persistence for desktop AI tab import keys.

use std::sync::Arc;

use serde::Serialize;

use super::session::Provider;

const KEYRING_SERVICE: &str = "tools.guitarist.studio.tab-ai";

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum KeyStoreError {
    Unavailable,
    Failed,
}

pub(super) trait KeyStore: Send + Sync {
    fn is_available(&self) -> bool;
    fn load(&self, provider: Provider) -> Result<Option<String>, KeyStoreError>;
    fn save(&self, provider: Provider, key: &str) -> Result<(), KeyStoreError>;
    fn delete(&self, provider: Provider) -> Result<(), KeyStoreError>;
}

struct OsKeyStore;

impl OsKeyStore {
    fn entry(provider: Provider) -> Result<keyring::Entry, KeyStoreError> {
        keyring::Entry::new(KEYRING_SERVICE, provider.account_name())
            .map_err(|error| map_keyring_error(&error))
    }
}

const fn map_keyring_error(error: &keyring::Error) -> KeyStoreError {
    match error {
        keyring::Error::NoDefaultStore
        | keyring::Error::NoStorageAccess(_)
        | keyring::Error::PlatformFailure(_) => KeyStoreError::Unavailable,
        _ => KeyStoreError::Failed,
    }
}

impl KeyStore for OsKeyStore {
    fn is_available(&self) -> bool {
        keyring::Entry::store_status().is_ok()
    }

    fn load(&self, provider: Provider) -> Result<Option<String>, KeyStoreError> {
        let entry = Self::entry(provider)?;
        match entry.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(map_keyring_error(&error)),
        }
    }

    fn save(&self, provider: Provider, key: &str) -> Result<(), KeyStoreError> {
        let entry = Self::entry(provider)?;
        entry
            .set_password(key)
            .map_err(|error| map_keyring_error(&error))
    }

    fn delete(&self, provider: Provider) -> Result<(), KeyStoreError> {
        let entry = Self::entry(provider)?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(map_keyring_error(&error)),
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
