//! Desktop tab transcription. The renderer supplies strip prompts and consumes
//! raw SSE text. Only this module chooses the destination and attaches a key.

mod commands;
mod http;
mod keystore;
#[cfg(test)]
mod keystore_tests;
mod session;
#[cfg(test)]
mod tests;
mod validation;

use std::sync::{Arc, Mutex, MutexGuard};

use reqwest::header::HeaderValue;
use tokio_util::sync::CancellationToken;

pub use commands::*;
pub use keystore::KeyStatus;
use keystore::{KeyStore, KeyStoreError, os_key_store};
pub use session::Provider;
use session::{SecretKey, Session, ZeroizingString};

/// Releases an acquired active-request slot unconditionally on return, future drop, or unwind.
struct ActiveRequestGuard<'a> {
    tab_ai: &'a TabAi,
    request_id: String,
}

impl<'a> ActiveRequestGuard<'a> {
    const fn new(tab_ai: &'a TabAi, request_id: String) -> Self {
        Self { tab_ai, request_id }
    }
}

impl Drop for ActiveRequestGuard<'_> {
    fn drop(&mut self) {
        self.tab_ai.session().finish(&self.request_id);
    }
}

/// Managed Tauri state holding AI provider credentials, optional OS keyring hydration state,
/// and active stream slots.
pub struct TabAi {
    session: Arc<Mutex<Session>>,
    store: Arc<dyn KeyStore>,
    /// Serializes OS keystore I/O (`load`/`save`/`delete`) so concurrent `set_key`/`forget_key`
    /// calls cannot reorder or leave a forgotten secret persisted on disk, while keeping the
    /// synchronous `Session` mutex free for `begin_request` and `tab_ai_cancel`.
    keystore_lock: tokio::sync::Mutex<()>,
}

impl Default for TabAi {
    fn default() -> Self {
        Self::new(os_key_store())
    }
}

impl TabAi {
    fn new(store: Arc<dyn KeyStore>) -> Self {
        Self {
            session: Arc::new(Mutex::new(Session::default())),
            store,
            keystore_lock: tokio::sync::Mutex::new(()),
        }
    }

    #[cfg(test)]
    fn with_store(store: Arc<dyn KeyStore>) -> Self {
        Self::new(store)
    }

    fn session(&self) -> MutexGuard<'_, Session> {
        self.session
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn cancel(&self, request_id: &str) {
        self.session().cancel(request_id);
    }

    fn begin_request(
        &self,
        provider: Provider,
        request_id: String,
    ) -> Result<(HeaderValue, CancellationToken, ActiveRequestGuard<'_>), &'static str> {
        let (credential, token) = self.session().begin(provider, &request_id)?;
        let guard = ActiveRequestGuard::new(self, request_id);
        Ok((credential, token, guard))
    }

    async fn load_from_store(
        &self,
        provider: Provider,
    ) -> Result<Option<ZeroizingString>, KeyStoreError> {
        let store = Arc::clone(&self.store);
        tauri::async_runtime::spawn_blocking(move || store.load(provider))
            .await
            .unwrap_or(Err(KeyStoreError::Failed))
    }

    async fn save_to_store(&self, provider: Provider, key: &str) -> Result<(), KeyStoreError> {
        let owned_key = ZeroizingString::new(key.to_owned());
        let store = Arc::clone(&self.store);
        tauri::async_runtime::spawn_blocking(move || store.save(provider, owned_key.as_str()))
            .await
            .unwrap_or(Err(KeyStoreError::Failed))
    }

    async fn delete_from_store(&self, provider: Provider) -> Result<(), KeyStoreError> {
        let store = Arc::clone(&self.store);
        tauri::async_runtime::spawn_blocking(move || store.delete(provider))
            .await
            .unwrap_or(Err(KeyStoreError::Failed))
    }

    async fn ensure_hydrated(&self, provider: Provider) {
        if self.session().is_hydrated(provider) {
            return;
        }
        let _io_guard = self.keystore_lock.lock().await;
        self.ensure_hydrated_locked(provider).await;
    }

    async fn ensure_hydrated_locked(&self, provider: Provider) {
        if self.session().is_hydrated(provider) {
            return;
        }
        match self.load_from_store(provider).await {
            Ok(Some(raw)) => {
                let parsed = SecretKey::new(raw.as_str().trim());
                drop(raw);
                self.apply_loaded_secret_locked(provider, parsed).await;
            }
            Ok(None) => {
                let mut session = self.session();
                session.set_store_available_if_unknown(true);
                session.set_remembered(provider, false);
                session.mark_hydrated(provider);
            }
            Err(KeyStoreError::Unavailable) => {
                let mut session = self.session();
                session.set_store_available(false);
                session.mark_hydrated(provider);
            }
            Err(KeyStoreError::Failed) => {
                // Transient access errors (e.g. locked keychain or cancelled prompt) must not
                // permanently poison hydration or store availability.
            }
        }
    }

    async fn apply_loaded_secret_locked(
        &self,
        provider: Provider,
        parsed: Result<SecretKey, &'static str>,
    ) {
        if let Ok(secret) = parsed {
            let mut session = self.session();
            session.set_store_available_if_unknown(true);
            session.insert_key_if_absent(provider, secret);
            session.set_remembered(provider, true);
            session.mark_hydrated(provider);
            return;
        }

        // Persisted entry is corrupted or invalid: attempt cleanup before marking hydrated.
        let delete_result = self.delete_from_store(provider).await;
        let mut session = self.session();
        match delete_result {
            Ok(()) => {
                session.set_store_available_if_unknown(true);
                session.set_remembered(provider, false);
                session.mark_hydrated(provider);
            }
            Err(KeyStoreError::Unavailable) => {
                session.set_store_available(false);
            }
            Err(KeyStoreError::Failed) => {}
        }
    }

    async fn resolve_store_available(&self) -> bool {
        let cached = self.session().store_available();
        if let Some(available) = cached {
            return available;
        }
        let store = Arc::clone(&self.store);
        let probed = tauri::async_runtime::spawn_blocking(move || store.is_available())
            .await
            .unwrap_or(false);
        self.session().get_or_insert_store_available(probed)
    }

    // Import and Settings enumerate every provider. Only a request for the selected
    // provider should read its password. An existing entry still needs hydration.
    #[cfg(target_os = "macos")]
    async fn check_presence_locked(&self, provider: Provider) {
        if self.session().is_hydrated(provider) {
            return;
        }
        let store = Arc::clone(&self.store);
        match tauri::async_runtime::spawn_blocking(move || store.contains(provider)).await {
            Ok(Ok(present)) => {
                let mut session = self.session();
                session.set_store_available(true);
                session.set_remembered(provider, present);
                if !present {
                    session.mark_hydrated(provider);
                }
            }
            Ok(Err(KeyStoreError::Unavailable)) => self.session().set_store_available(false),
            Ok(Err(KeyStoreError::Failed)) | Err(_) => {}
        }
    }

    #[cfg(not(target_os = "macos"))]
    async fn check_presence_locked(&self, provider: Provider) {
        self.ensure_hydrated_locked(provider).await;
    }

    async fn status(&self, provider: Provider) -> KeyStatus {
        if !self.session().is_hydrated(provider) {
            let _io_guard = self.keystore_lock.lock().await;
            self.check_presence_locked(provider).await;
        }
        let _ = self.resolve_store_available().await;
        self.session().snapshot(provider, false)
    }

    async fn has_key(&self, provider: Provider) -> bool {
        self.status(provider).await.configured
    }

    async fn set_key(
        &self,
        provider: Provider,
        key: &str,
        remember: bool,
    ) -> Result<KeyStatus, &'static str> {
        let trimmed = key.trim();
        let _io_guard = self.keystore_lock.lock().await;
        if trimmed.is_empty() {
            return self.forget_key_locked(provider).await;
        }
        let secret = SecretKey::new(trimmed)?;
        if remember {
            self.persist_remembered_key_locked(provider, trimmed, secret)
                .await
        } else {
            self.clear_persisted_key_locked(provider, secret).await
        }
    }

    async fn persist_remembered_key_locked(
        &self,
        provider: Provider,
        trimmed: &str,
        secret: SecretKey,
    ) -> Result<KeyStatus, &'static str> {
        self.check_presence_locked(provider).await;
        let was_remembered = self.session().is_remembered(provider);
        let save_result = self.save_to_store(provider, trimmed).await;

        let fallback = {
            let mut session = self.session();
            match save_result {
                Ok(()) => {
                    session.mark_hydrated(provider);
                    session.insert_key(provider, secret);
                    session.cancel_provider(provider);
                    session.set_remembered(provider, true);
                    session.set_store_available(true);
                    false
                }
                Err(error) if was_remembered => {
                    if error == KeyStoreError::Unavailable {
                        session.set_store_available(false);
                    }
                    return Err("keystore_save_failed");
                }
                Err(error) => {
                    session.insert_key(provider, secret);
                    session.cancel_provider(provider);
                    session.set_remembered(provider, false);
                    if error == KeyStoreError::Unavailable {
                        session.set_store_available(false);
                        session.mark_hydrated(provider);
                    }
                    true
                }
            }
        };
        let _ = self.resolve_store_available().await;
        Ok(self.session().snapshot(provider, fallback))
    }

    async fn clear_persisted_key_locked(
        &self,
        provider: Provider,
        secret: SecretKey,
    ) -> Result<KeyStatus, &'static str> {
        let (was_remembered, should_delete) = self.delete_plan(provider);
        let delete_result = if should_delete {
            Some(self.delete_from_store(provider).await)
        } else {
            None
        };
        {
            let mut session = self.session();
            if let Some(result) = delete_result {
                Self::apply_delete_result(&mut session, provider, was_remembered, result)?;
            }
            session.mark_hydrated(provider);
            session.insert_key(provider, secret);
            session.cancel_provider(provider);
        }
        let _ = self.resolve_store_available().await;
        Ok(self.session().snapshot(provider, false))
    }

    fn delete_plan(&self, provider: Provider) -> (bool, bool) {
        let session = self.session();
        let was_remembered = session.is_remembered(provider);
        let was_hydrated = session.is_hydrated(provider);
        let store_known_unavailable = session.store_available() == Some(false);
        (
            was_remembered,
            was_remembered || (!was_hydrated && !store_known_unavailable),
        )
    }

    fn apply_delete_result(
        session: &mut Session,
        provider: Provider,
        was_remembered: bool,
        result: Result<(), KeyStoreError>,
    ) -> Result<(), &'static str> {
        match result {
            Ok(()) => {
                session.set_remembered(provider, false);
                session.set_store_available(true);
                Ok(())
            }
            Err(KeyStoreError::Unavailable) => {
                session.set_store_available(false);
                if was_remembered {
                    Err("keystore_delete_failed")
                } else {
                    Ok(())
                }
            }
            Err(KeyStoreError::Failed) => Err("keystore_delete_failed"),
        }
    }

    async fn forget_key(&self, provider: Provider) -> Result<KeyStatus, &'static str> {
        let _io_guard = self.keystore_lock.lock().await;
        self.forget_key_locked(provider).await
    }

    async fn forget_key_locked(&self, provider: Provider) -> Result<KeyStatus, &'static str> {
        let (was_remembered, should_delete) = {
            let mut session = self.session();
            let was_remembered = session.is_remembered(provider);
            let was_hydrated = session.is_hydrated(provider);
            let store_known_unavailable = session.store_available() == Some(false);
            session.remove_key(provider);
            session.cancel_provider(provider);
            (
                was_remembered,
                was_remembered || (!was_hydrated && !store_known_unavailable),
            )
        };

        let delete_result = if should_delete {
            Some(self.delete_from_store(provider).await)
        } else {
            None
        };
        {
            let mut session = self.session();
            if let Some(result) = delete_result {
                Self::apply_delete_result(&mut session, provider, was_remembered, result)?;
            }
            session.mark_hydrated(provider);
        }

        let _ = self.resolve_store_available().await;
        Ok(self.session().snapshot(provider, false))
    }
}
