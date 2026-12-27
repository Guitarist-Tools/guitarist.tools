use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use super::TabAi;
use super::keystore::{KeyStore, KeyStoreError, map_keyring_error};
use super::session::{Provider, ZeroizingString};

const ID: &str = "9f2e2f3d-0293-4135-a7d0-e0c6c29274a7";

#[derive(Default)]
struct Faults {
    load: bool,
    save: bool,
    delete: bool,
}

#[derive(Default)]
struct FakeStoreState {
    available: bool,
    faults: Faults,
    entries: HashMap<Provider, String>,
    loads: Vec<Provider>,
    saves: usize,
    deletes: usize,
}

#[derive(Default)]
struct FakeKeyStore(Mutex<FakeStoreState>);

impl FakeKeyStore {
    fn new(available: bool) -> Arc<Self> {
        Arc::new(Self(Mutex::new(FakeStoreState {
            available,
            ..FakeStoreState::default()
        })))
    }

    fn seed(&self, provider: Provider, value: &str) {
        self.0
            .lock()
            .unwrap()
            .entries
            .insert(provider, value.to_owned());
    }

    fn stored(&self, provider: Provider) -> Option<String> {
        self.0.lock().unwrap().entries.get(&provider).cloned()
    }
}

impl KeyStore for FakeKeyStore {
    fn is_available(&self) -> bool {
        self.0.lock().unwrap().available
    }

    #[cfg(target_os = "macos")]
    fn contains(&self, provider: Provider) -> Result<bool, KeyStoreError> {
        let state = self.0.lock().unwrap();
        if !state.available {
            return Err(KeyStoreError::Unavailable);
        }
        Ok(state.entries.contains_key(&provider))
    }

    fn load(&self, provider: Provider) -> Result<Option<ZeroizingString>, KeyStoreError> {
        let mut state = self.0.lock().unwrap();
        state.loads.push(provider);
        if !state.available {
            return Err(KeyStoreError::Unavailable);
        }
        if state.faults.load {
            return Err(KeyStoreError::Failed);
        }
        Ok(state
            .entries
            .get(&provider)
            .cloned()
            .map(ZeroizingString::new))
    }

    fn save(&self, provider: Provider, key: &str) -> Result<(), KeyStoreError> {
        let mut state = self.0.lock().unwrap();
        if !state.available {
            return Err(KeyStoreError::Unavailable);
        }
        state.saves += 1;
        if state.faults.save {
            return Err(KeyStoreError::Failed);
        }
        state.entries.insert(provider, key.to_owned());
        Ok(())
    }

    fn delete(&self, provider: Provider) -> Result<(), KeyStoreError> {
        let mut state = self.0.lock().unwrap();
        if !state.available {
            return Err(KeyStoreError::Unavailable);
        }
        state.deletes += 1;
        if state.faults.delete {
            return Err(KeyStoreError::Failed);
        }
        state.entries.remove(&provider);
        Ok(())
    }
}

#[test]
fn map_keyring_error_separates_permanent_unavailability_from_transient_failures() {
    let io_err = |msg| Box::new(std::io::Error::other(msg));
    assert_eq!(
        map_keyring_error(keyring_core::Error::NoDefaultStore),
        KeyStoreError::Unavailable
    );
    assert_eq!(
        map_keyring_error(keyring_core::Error::NotSupportedByStore("none".to_owned())),
        KeyStoreError::Unavailable
    );
    assert_eq!(
        map_keyring_error(keyring_core::Error::NoStorageAccess(io_err("locked"))),
        KeyStoreError::Failed
    );
    assert_eq!(
        map_keyring_error(keyring_core::Error::PlatformFailure(io_err("cancelled"))),
        KeyStoreError::Failed
    );
    assert_eq!(
        map_keyring_error(keyring_core::Error::BadEncoding(b"secret\xff".to_vec())),
        KeyStoreError::Failed
    );
}

#[tokio::test]
async fn session_only_default_does_not_persist_to_os_store() {
    let store = FakeKeyStore::new(true);
    let app = TabAi::with_store(store.clone());

    let status = app
        .set_key(Provider::OpenAi, "session-secret", false)
        .await
        .unwrap();
    assert!(
        status.configured
            && !status.remembered
            && status.store_available
            && !status.stored_for_session_only
    );
    assert_eq!(store.0.lock().unwrap().saves, 0);
    assert_eq!(store.stored(Provider::OpenAi), None);
    assert!(!TabAi::with_store(store).has_key(Provider::OpenAi).await);
}

#[tokio::test]
async fn remembered_key_hydrates_on_restart_and_forget_removes_it() {
    let store = FakeKeyStore::new(true);
    let app = TabAi::with_store(store.clone());

    let saved = app
        .set_key(Provider::OpenAi, "persisted-key", true)
        .await
        .unwrap();
    assert!(saved.configured && saved.remembered && saved.store_available);
    assert_eq!(
        store.stored(Provider::OpenAi).as_deref(),
        Some("persisted-key")
    );

    let relaunched = TabAi::with_store(store.clone());
    assert_eq!(relaunched.status(Provider::OpenAi).await, saved);
    relaunched.ensure_hydrated(Provider::OpenAi).await;
    let (header, token) = relaunched.session().begin(Provider::OpenAi, ID).unwrap();
    assert_eq!(header, "Bearer persisted-key");

    let forgotten = relaunched.forget_key(Provider::OpenAi).await.unwrap();
    assert!(!forgotten.configured && !forgotten.remembered && forgotten.store_available);
    assert!(token.is_cancelled());
    assert_eq!(store.stored(Provider::OpenAi), None);
    assert!(store.0.lock().unwrap().deletes >= 1);
    assert!(!TabAi::with_store(store).has_key(Provider::OpenAi).await);
}

#[tokio::test]
async fn unavailable_keystore_falls_back_cleanly_to_session_only() {
    let app = TabAi::with_store(FakeKeyStore::new(false));
    let initial = app.status(Provider::Gemini).await;
    assert!(!initial.configured && !initial.remembered && !initial.store_available);

    let saved = app
        .set_key(Provider::Gemini, "fallback-key", true)
        .await
        .unwrap();
    assert!(
        saved.configured
            && !saved.remembered
            && !saved.store_available
            && saved.stored_for_session_only
    );
    assert!(app.has_key(Provider::Gemini).await);
}

#[tokio::test]
async fn unhydrated_session_only_set_key_deletes_previously_persisted_entry() {
    let store = FakeKeyStore::new(true);
    store.seed(Provider::OpenAi, "old-persisted-key");

    let cold_app = TabAi::with_store(store.clone());
    let updated = cold_app
        .set_key(Provider::OpenAi, "session-only-replacement", false)
        .await
        .unwrap();
    assert!(updated.configured && !updated.remembered && updated.store_available);
    assert_eq!(store.stored(Provider::OpenAi), None);
    assert!(!TabAi::with_store(store).has_key(Provider::OpenAi).await);
}

#[tokio::test]
async fn failed_delete_when_replacing_remembered_key_keeps_memory_atomic() {
    let store = FakeKeyStore::new(true);
    let app = TabAi::with_store(store.clone());
    app.set_key(Provider::OpenAi, "persisted-key", true)
        .await
        .unwrap();
    store.0.lock().unwrap().faults.delete = true;

    assert_eq!(
        app.set_key(Provider::OpenAi, "session-only-key", false)
            .await
            .unwrap_err(),
        "keystore_delete_failed"
    );
    let (header, _token) = app.session().begin(Provider::OpenAi, ID).unwrap();
    assert_eq!(header, "Bearer persisted-key");
    app.session().finish(ID);

    let after_replace = app.status(Provider::OpenAi).await;
    assert!(after_replace.configured && after_replace.remembered);

    assert_eq!(
        app.forget_key(Provider::OpenAi).await.unwrap_err(),
        "keystore_delete_failed"
    );
    let after_forget = app.status(Provider::OpenAi).await;
    assert!(!after_forget.configured && after_forget.remembered);
    assert_eq!(
        store.stored(Provider::OpenAi).as_deref(),
        Some("persisted-key")
    );
}

#[tokio::test]
async fn failed_save_on_remembered_key_returns_error_without_split_brain() {
    let store = FakeKeyStore::new(true);
    store.seed(Provider::Gemini, "old-remembered-key");
    store.0.lock().unwrap().faults.save = true;

    let app = TabAi::with_store(store.clone());
    assert_eq!(
        app.set_key(Provider::Gemini, "new-key", true)
            .await
            .unwrap_err(),
        "keystore_save_failed"
    );
    let status = app.status(Provider::Gemini).await;
    assert!(status.configured && status.remembered && status.store_available);
    app.ensure_hydrated(Provider::Gemini).await;
    let (header, _token) = app.session().begin(Provider::Gemini, ID).unwrap();
    assert_eq!(header, "old-remembered-key");
    app.session().finish(ID);
    assert_eq!(
        store.stored(Provider::Gemini).as_deref(),
        Some("old-remembered-key")
    );

    let first_save = app
        .set_key(Provider::OpenAi, "first-key", true)
        .await
        .unwrap();
    assert!(
        first_save.configured
            && !first_save.remembered
            && first_save.store_available
            && first_save.stored_for_session_only
    );
}

#[tokio::test]
async fn transient_load_failure_does_not_poison_hydration_or_store_availability() {
    let store = FakeKeyStore::new(true);
    store.seed(Provider::OpenAi, "locked-keychain-secret");
    store.0.lock().unwrap().faults.load = true;

    let app = TabAi::with_store(store.clone());
    app.ensure_hydrated(Provider::OpenAi).await;
    assert!(!app.session().has_key(Provider::OpenAi));
    assert!(!app.session().is_hydrated(Provider::OpenAi));
    assert!(app.resolve_store_available().await);

    store.0.lock().unwrap().faults.load = false;
    app.ensure_hydrated(Provider::OpenAi).await;
    let unlocked = app.status(Provider::OpenAi).await;
    assert!(unlocked.configured && unlocked.remembered && unlocked.store_available);
    assert_eq!(store.0.lock().unwrap().loads, [Provider::OpenAi; 2]);
}

#[cfg(target_os = "macos")]
#[tokio::test]
async fn import_and_settings_do_not_read_passwords_even_after_denied_access() {
    let store = FakeKeyStore::new(true);
    store.seed(Provider::OpenAi, "stored-key");
    let app = TabAi::with_store(store.clone());

    assert!(app.has_key(Provider::OpenAi).await);
    assert!(!app.has_key(Provider::Gemini).await);
    let status = app.status(Provider::OpenAi).await;
    assert!(status.configured && status.remembered && status.store_available);
    assert_eq!(store.0.lock().unwrap().loads, []);

    store.0.lock().unwrap().faults.load = true;
    app.ensure_hydrated(Provider::OpenAi).await;
    assert_eq!(
        app.session().begin(Provider::OpenAi, ID).unwrap_err(),
        "keystore_read_failed"
    );
    assert!(app.has_key(Provider::OpenAi).await);
    assert_eq!(app.status(Provider::OpenAi).await, status);
    assert_eq!(store.0.lock().unwrap().loads, [Provider::OpenAi]);
}

#[cfg(target_os = "macos")]
#[tokio::test]
async fn cold_replacement_failure_preserves_remembered_key_without_loading_it() {
    let store = FakeKeyStore::new(true);
    store.seed(Provider::OpenAi, "old-key");
    let app = TabAi::with_store(store.clone());
    let saved = app.status(Provider::OpenAi).await;
    store.0.lock().unwrap().faults.save = true;
    assert_eq!(
        app.set_key(Provider::OpenAi, "new-key", true).await,
        Err("keystore_save_failed")
    );
    assert_eq!(app.status(Provider::OpenAi).await, saved);
    assert_eq!(store.0.lock().unwrap().loads, []);
    assert_eq!(store.stored(Provider::OpenAi).as_deref(), Some("old-key"));

    store.delete(Provider::OpenAi).unwrap();
    app.ensure_hydrated(Provider::OpenAi).await;
    let missing = app.status(Provider::OpenAi).await;
    assert!(!missing.configured && !missing.remembered);
}

#[cfg(target_os = "macos")]
#[tokio::test]
async fn only_the_selected_provider_is_read_once_per_session() {
    let store = FakeKeyStore::new(true);
    store.seed(Provider::OpenAi, "openai-key");
    store.seed(Provider::Gemini, "gemini-key");
    let app = TabAi::with_store(store.clone());

    for provider in [Provider::OpenAi, Provider::Gemini] {
        assert!(app.has_key(provider).await);
        assert!(app.status(provider).await.remembered);
    }
    tokio::join!(
        app.ensure_hydrated(Provider::Gemini),
        app.ensure_hydrated(Provider::Gemini),
    );
    assert!(app.has_key(Provider::Gemini).await);
    app.ensure_hydrated(Provider::Gemini).await;
    let (credential, _, _guard) = app.begin_request(Provider::Gemini, ID.to_owned()).unwrap();
    assert_eq!(credential, "gemini-key");
    assert_eq!(store.0.lock().unwrap().loads, [Provider::Gemini]);
}

#[tokio::test]
async fn corrupt_persisted_key_is_deleted_during_hydration() {
    let store = FakeKeyStore::new(true);
    store.seed(Provider::Gemini, "corrupt\nkey\tvalue");

    let app = TabAi::with_store(store.clone());
    app.ensure_hydrated(Provider::Gemini).await;
    let status = app.status(Provider::Gemini).await;
    assert!(!status.configured && !status.remembered && status.store_available);
    assert_eq!(store.stored(Provider::Gemini), None);
    assert_eq!(store.0.lock().unwrap().deletes, 1);
}

#[tokio::test]
async fn pre_hydration_forget_propagates_keystore_delete_failure() {
    let store = FakeKeyStore::new(true);
    store.seed(Provider::OpenAi, "persisted-before-launch");
    store.0.lock().unwrap().faults.delete = true;

    let cold_app = TabAi::with_store(store);
    assert_eq!(
        cold_app.forget_key(Provider::OpenAi).await.unwrap_err(),
        "keystore_delete_failed"
    );
    let status = cold_app.status(Provider::OpenAi).await;
    assert!(status.configured && status.remembered);
}

#[tokio::test]
async fn tab_ai_stream_hydrates_remembered_key_on_first_request() {
    let store = FakeKeyStore::new(true);
    TabAi::with_store(store.clone())
        .set_key(Provider::Gemini, "cold-start-key", true)
        .await
        .unwrap();

    let cold_app = TabAi::with_store(store);
    cold_app.ensure_hydrated(Provider::Gemini).await;
    let (cred, _token, _guard) = cold_app
        .begin_request(Provider::Gemini, ID.to_owned())
        .unwrap();
    assert_eq!(cred, "cold-start-key");
}

#[tokio::test]
async fn concurrent_forget_waits_for_in_flight_save_and_deletes_persisted_entry() {
    struct BlockingSaveStore {
        entered: std::sync::mpsc::Sender<()>,
        release: Mutex<Option<std::sync::mpsc::Receiver<()>>>,
        entries: Mutex<HashMap<Provider, String>>,
    }

    impl KeyStore for BlockingSaveStore {
        fn is_available(&self) -> bool {
            true
        }
        #[cfg(target_os = "macos")]
        fn contains(&self, provider: Provider) -> Result<bool, KeyStoreError> {
            Ok(self.entries.lock().unwrap().contains_key(&provider))
        }
        fn load(&self, provider: Provider) -> Result<Option<ZeroizingString>, KeyStoreError> {
            Ok(self
                .entries
                .lock()
                .unwrap()
                .get(&provider)
                .cloned()
                .map(ZeroizingString::new))
        }
        fn save(&self, provider: Provider, key: &str) -> Result<(), KeyStoreError> {
            let _ = self.entered.send(());
            let release_rx = self.release.lock().unwrap().take();
            if let Some(rx) = release_rx {
                let _ = rx.recv();
            }
            self.entries
                .lock()
                .unwrap()
                .insert(provider, key.to_owned());
            Ok(())
        }
        fn delete(&self, provider: Provider) -> Result<(), KeyStoreError> {
            self.entries.lock().unwrap().remove(&provider);
            Ok(())
        }
    }

    let (entered_tx, entered_rx) = std::sync::mpsc::channel();
    let (release_tx, release_rx) = std::sync::mpsc::channel();
    let store = Arc::new(BlockingSaveStore {
        entered: entered_tx,
        release: Mutex::new(Some(release_rx)),
        entries: Mutex::new(HashMap::new()),
    });
    let app = Arc::new(TabAi::with_store(store.clone()));

    let app_save = Arc::clone(&app);
    let save_task = tokio::spawn(async move {
        app_save
            .set_key(Provider::OpenAi, "race-secret", true)
            .await
    });
    tokio::task::spawn_blocking(move || entered_rx.recv().unwrap())
        .await
        .unwrap();

    let app_forget = Arc::clone(&app);
    let forget_task = tokio::spawn(async move { app_forget.forget_key(Provider::OpenAi).await });
    tokio::task::yield_now().await;
    release_tx.send(()).unwrap();

    save_task.await.unwrap().unwrap();
    let forgotten = forget_task.await.unwrap().unwrap();
    assert!(!forgotten.configured && !forgotten.remembered);
    assert_eq!(store.entries.lock().unwrap().get(&Provider::OpenAi), None);
    assert!(!TabAi::with_store(store).has_key(Provider::OpenAi).await);
}
