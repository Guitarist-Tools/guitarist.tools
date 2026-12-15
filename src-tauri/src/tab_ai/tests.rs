use serde_json::json;
use tauri::ipc::{Channel, InvokeResponseBody};

use super::session::{MAX_PRE_CANCELLED, SecretKey, Session, zeroize_bytes, zeroize_string};
use super::validation::{valid_gemini, valid_openai};
use super::*;

const ID: &str = "9f2e2f3d-0293-4135-a7d0-e0c6c29274a7";
const OTHER_ID: &str = "945737af-7b8b-47ef-a04b-50781d84316d";

fn nth_uuid(index: usize) -> String {
    format!("00000000-0000-4000-8000-{index:012x}")
}

#[test]
fn keys_and_cancellation_are_scoped_to_the_session_and_request() {
    let mut session = Session::default();
    assert_eq!(
        session.begin(Provider::OpenAi, ID).unwrap_err(),
        "missing_key"
    );
    assert_eq!(Provider::OpenAi.credential("").unwrap_err(), "invalid_key");
    assert_eq!(Provider::Gemini.credential("").unwrap_err(), "invalid_key");
    session.set_key(Provider::OpenAi, "  first  ").unwrap();
    session.set_key(Provider::Gemini, "second").unwrap();
    assert_eq!(
        session.set_key(Provider::OpenAi, "bad\nheader"),
        Err("invalid_key")
    );
    let (key, token) = session.begin(Provider::OpenAi, ID).unwrap();
    assert_eq!(key, "Bearer first");
    assert_eq!(session.begin(Provider::Gemini, ID).unwrap_err(), "busy");
    let (other_key, other_token) = session.begin(Provider::Gemini, OTHER_ID).unwrap();
    assert_eq!(other_key, "second");
    session.cancel("unknown");
    assert!(!token.is_cancelled());
    session.cancel(ID);
    assert!(token.is_cancelled());
    assert!(!other_token.is_cancelled());
    session.set_key(Provider::Gemini, " ").unwrap();
    assert!(other_token.is_cancelled());
    assert!(!session.has_key(Provider::Gemini));
    assert_eq!(Session::default().key_count(), 0);
}

#[test]
fn early_cancel_before_begin_is_honored_once_and_bounded() {
    let mut session = Session::default();
    session.set_key(Provider::OpenAi, "session-key").unwrap();

    // Invalid IDs are ignored and never recorded.
    session.cancel("not-a-uuid");
    assert_eq!(session.pre_cancelled_len(), 0);

    // Pre-cancelling a valid UUID before `begin` rejects that exact request once.
    session.cancel(ID);
    session.cancel(ID); // duplicate cancel must not consume extra FIFO capacity
    assert_eq!(session.pre_cancelled_len(), 1);
    assert_eq!(
        session.begin(Provider::OpenAi, ID).unwrap_err(),
        "cancelled"
    );
    assert_eq!(session.pre_cancelled_len(), 0);
    assert!(!session.is_active(ID));

    // Bounding FIFO evicts the oldest entry when exceeding MAX_PRE_CANCELLED.
    let oldest = nth_uuid(0);
    for idx in 0..=MAX_PRE_CANCELLED {
        session.cancel(&nth_uuid(idx));
    }
    assert_eq!(session.pre_cancelled_len(), MAX_PRE_CANCELLED);
    let (_, token) = session.begin(Provider::OpenAi, &oldest).unwrap();
    assert!(!token.is_cancelled());
    session.finish(&oldest);

    let newest = nth_uuid(MAX_PRE_CANCELLED);
    assert_eq!(
        session.begin(Provider::OpenAi, &newest).unwrap_err(),
        "cancelled"
    );
}

#[tokio::test]
async fn active_request_guard_releases_slot_on_future_drop_and_unwind() {
    let state = TabAi::default();
    state.session().set_key(Provider::OpenAi, "secret").unwrap();

    // 1. Future dropped mid-flight releases the slot immediately.
    {
        let future = async {
            let (_cred, _token, _guard) = state
                .begin_request(Provider::OpenAi, ID.to_owned())
                .unwrap();
            assert!(state.session().is_active(ID));
            std::future::pending::<()>().await;
        };
        tokio::pin!(future);
        let _ = tokio::time::timeout(Duration::from_millis(10), &mut future).await;
    }
    assert_eq!(state.session().active_count(), 0);

    // 2. Panic unwind while holding the guard also releases the slot.
    let unwind = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let (_cred, _token, _guard) = state
            .begin_request(Provider::OpenAi, OTHER_ID.to_owned())
            .unwrap();
        assert!(state.session().is_active(OTHER_ID));
        panic!("simulated stream panic");
    }));
    assert!(unwind.is_err());
    assert_eq!(state.session().active_count(), 0);
}

#[test]
fn secret_key_redacts_debug_and_zeroize_scrubs_buffers() {
    let secret = SecretKey::new("sk-top-secret").unwrap();
    let rendered = format!("{secret:?}");
    assert!(!rendered.contains("sk-top-secret"));
    assert!(rendered.contains("REDACTED"));

    let mut raw = b"super-secret-bytes".to_vec();
    zeroize_bytes(&mut raw);
    assert!(raw.iter().all(|&b| b == 0));

    let mut owned = String::from("ephemeral-key");
    zeroize_string(&mut owned);
    assert_eq!(owned, "");
}

#[test]
fn openai_validator_enforces_endpoint_and_strict_message_and_part_allowlists() {
    let provider = Provider::OpenAi;
    let model = "gpt-6.1-terra";
    let key = provider.credential("session-only").unwrap();
    let mut payload = json!({
        "model": model, "stream": true, "store": false,
        "input": [{"role":"user","content":[
            {"type":"input_text","text":"Describe bars"},
            {"type":"input_image","image_url":"data:image/png;base64,Zm9v","detail":"auto"}
        ]}]
    });
    let request = build_provider_request(provider, model, &payload, key.clone()).unwrap();
    assert_eq!(
        request.url().as_str(),
        "https://api.openai.com/v1/responses"
    );
    assert!(request.headers()[AUTHORIZATION].is_sensitive());
    assert_eq!(request.headers()[AUTHORIZATION], "Bearer session-only");
    assert!(!format!("{request:?}").contains("session-only"));
    assert_eq!(
        request.body().unwrap().as_bytes().unwrap(),
        serde_json::to_vec(&payload).unwrap()
    );

    // Extra key on message object is rejected.
    let mut extra_msg_key = payload.clone();
    extra_msg_key["input"][0]["extra"] = json!("nope");
    assert!(!valid_openai(&extra_msg_key, model));

    // Extra key on input_text part is rejected.
    let mut extra_text_key = payload.clone();
    extra_text_key["input"][0]["content"][0]["file_id"] = json!("file_123");
    assert!(!valid_openai(&extra_text_key, model));

    // Extra key on input_image part is rejected.
    let mut extra_img_key = payload.clone();
    extra_img_key["input"][0]["content"][1]["file_id"] = json!("file_123");
    assert!(!valid_openai(&extra_img_key, model));

    // Invalid detail value is rejected.
    let mut bad_detail = payload.clone();
    bad_detail["input"][0]["content"][1]["detail"] = json!("extreme");
    assert!(!valid_openai(&bad_detail, model));

    // Storage, tools, and external URLs are rejected.
    payload["store"] = json!(true);
    assert!(!valid_openai(&payload, model));
    payload["store"] = json!(false);
    payload["tools"] = json!([]);
    assert!(!valid_openai(&payload, model));
    payload.as_object_mut().unwrap().remove("tools");
    payload["input"][0]["content"][1]["image_url"] = json!("https://example.org/image.png");
    assert_eq!(
        build_provider_request(provider, model, &payload, key).unwrap_err(),
        "invalid_request"
    );
}

#[test]
fn gemini_validator_enforces_header_models_and_strict_part_allowlists() {
    let provider = Provider::Gemini;
    let key = provider.credential("session-only").unwrap();
    let payload = json!({
        "contents": [{"role":"user", "parts":[
            {"text": "Describe bars"},
            {"inlineData":{"mimeType":"image/png","data":"Zm9v"}}
        ]}]
    });
    assert_eq!(
        build_provider_request(provider, "other", &payload, key.clone()).unwrap_err(),
        "invalid_request"
    );
    let request = build_provider_request(provider, "gemini-4-hydrogen", &payload, key).unwrap();
    assert_eq!(
        request.url().as_str(),
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:streamGenerateContent?alt=sse"
    );
    assert!(request.headers()["x-goog-api-key"].is_sensitive());
    assert_eq!(request.headers()["x-goog-api-key"], "session-only");
    assert!(!request.headers().contains_key(AUTHORIZATION));

    // Sneaking fileData or functionCall alongside text is rejected.
    let mut file_data = payload.clone();
    file_data["contents"][0]["parts"][0]["fileData"] =
        json!({"fileUri": "https://example.org/x.png"});
    assert!(!valid_gemini(&file_data));

    let mut fn_call = payload.clone();
    fn_call["contents"][0]["parts"][0]["functionCall"] = json!({"name": "exec"});
    assert!(!valid_gemini(&fn_call));

    // Extra key on inlineData or message object is rejected.
    let mut extra_inline = payload.clone();
    extra_inline["contents"][0]["parts"][1]["inlineData"]["extra"] = json!(true);
    assert!(!valid_gemini(&extra_inline));

    let mut extra_message = payload;
    extra_message["contents"][0]["extra"] = json!(true);
    assert!(!valid_gemini(&extra_message));
}

#[test]
fn preserves_unicode_split_across_network_frames() {
    let mut pending = Vec::new();
    let mut output = String::new();
    let original = "data: ♭ A♯ 🌔\n\n";
    for byte in original.bytes() {
        pending.push(byte);
        let text = utf8_prefix(&pending).unwrap();
        output.push_str(text);
        pending.drain(..text.len());
    }
    assert_eq!(pending, [] as [u8; 0]);
    assert_eq!(output, original);
    assert_eq!(utf8_prefix(&[0xff]), Err("invalid_response"));
}

#[tokio::test]
async fn stream_counts_successful_chunks_and_suppresses_error_bodies() {
    let response = |status, bytes: Vec<u8>| {
        Response::from(
            axum::http::Response::builder()
                .status(status)
                .body(bytes)
                .unwrap(),
        )
    };
    let (tx, rx) = std::sync::mpsc::channel();
    let channel = Channel::new(move |body| {
        let InvokeResponseBody::Json(json) = body else {
            panic!("expected JSON IPC message")
        };
        tx.send(serde_json::from_str::<String>(&json).unwrap())
            .unwrap();
        Ok(())
    });
    let text = "data: ♭\r\n\r\n";
    let ok = stream_response(response(200, text.as_bytes().to_vec()), &channel)
        .await
        .unwrap();
    assert_eq!((ok.status, ok.chunks), (200, 1));
    assert_eq!(rx.try_recv().unwrap(), text);
    let fail = stream_response(response(401, b"secret".to_vec()), &channel)
        .await
        .unwrap();
    assert_eq!((fail.status, fail.chunks), (401, 0));
    assert_eq!(
        stream_response(response(200, vec![0xe2]), &channel)
            .await
            .unwrap_err(),
        "invalid_response"
    );
    assert_eq!(
        stream_response(response(200, vec![0; MAX_RESPONSE_BYTES + 1]), &channel)
            .await
            .unwrap_err(),
        "response_too_large"
    );
    assert!(rx.try_recv().is_err());
}

#[derive(Default)]
struct FakeKeyStore {
    available: Mutex<bool>,
    fail_delete: Mutex<bool>,
    entries: Mutex<std::collections::HashMap<Provider, String>>,
    saves: Mutex<usize>,
    deletes: Mutex<usize>,
}

impl FakeKeyStore {
    fn available() -> Arc<Self> {
        Arc::new(Self {
            available: Mutex::new(true),
            ..Self::default()
        })
    }

    fn unavailable() -> Arc<Self> {
        Arc::new(Self {
            available: Mutex::new(false),
            ..Self::default()
        })
    }

    fn save_count(&self) -> usize {
        *self.saves.lock().unwrap()
    }

    fn delete_count(&self) -> usize {
        *self.deletes.lock().unwrap()
    }

    fn stored(&self, provider: Provider) -> Option<String> {
        self.entries.lock().unwrap().get(&provider).cloned()
    }

    fn set_fail_delete(&self, fail: bool) {
        *self.fail_delete.lock().unwrap() = fail;
    }
}

impl KeyStore for FakeKeyStore {
    fn is_available(&self) -> bool {
        *self.available.lock().unwrap()
    }

    fn load(&self, provider: Provider) -> Result<Option<String>, KeyStoreError> {
        if !self.is_available() {
            return Err(KeyStoreError::Unavailable);
        }
        Ok(self.entries.lock().unwrap().get(&provider).cloned())
    }

    fn save(&self, provider: Provider, key: &str) -> Result<(), KeyStoreError> {
        if !self.is_available() {
            return Err(KeyStoreError::Unavailable);
        }
        *self.saves.lock().unwrap() += 1;
        self.entries
            .lock()
            .unwrap()
            .insert(provider, key.to_owned());
        Ok(())
    }

    fn delete(&self, provider: Provider) -> Result<(), KeyStoreError> {
        if !self.is_available() {
            return Err(KeyStoreError::Unavailable);
        }
        *self.deletes.lock().unwrap() += 1;
        if *self.fail_delete.lock().unwrap() {
            return Err(KeyStoreError::Failed);
        }
        self.entries.lock().unwrap().remove(&provider);
        Ok(())
    }
}

#[tokio::test]
async fn session_only_default_does_not_persist_to_os_store() {
    let store = FakeKeyStore::available();
    let store_dyn: Arc<dyn KeyStore> = store.clone();
    let app = TabAi::default();

    let status = app
        .set_key(&store_dyn, Provider::OpenAi, "session-secret", false)
        .await
        .unwrap();
    assert_eq!(
        status,
        KeyStatus {
            configured: true,
            remembered: false,
            store_available: true,
            stored_for_session_only: false,
        }
    );
    assert_eq!(store.save_count(), 0);
    assert_eq!(store.stored(Provider::OpenAi), None);

    // A fresh app launch starts with no key when remember was not opted in.
    let relaunched = TabAi::default();
    assert!(!relaunched.has_key(&store_dyn, Provider::OpenAi).await);
}

#[tokio::test]
async fn remembered_key_hydrates_on_restart_and_forget_removes_it() {
    let store = FakeKeyStore::available();
    let store_dyn: Arc<dyn KeyStore> = store.clone();
    let app = TabAi::default();

    let saved = app
        .set_key(&store_dyn, Provider::OpenAi, "persisted-key", true)
        .await
        .unwrap();
    assert_eq!(
        saved,
        KeyStatus {
            configured: true,
            remembered: true,
            store_available: true,
            stored_for_session_only: false,
        }
    );
    assert_eq!(
        store.stored(Provider::OpenAi).as_deref(),
        Some("persisted-key")
    );

    // Fresh TabAi instance simulates relaunching the desktop app.
    let relaunched = TabAi::default();
    let hydrated = relaunched.status(&store_dyn, Provider::OpenAi).await;
    assert_eq!(
        hydrated,
        KeyStatus {
            configured: true,
            remembered: true,
            store_available: true,
            stored_for_session_only: false,
        }
    );
    let (header, token) = relaunched.session().begin(Provider::OpenAi, ID).unwrap();
    assert_eq!(header, "Bearer persisted-key");

    let forgotten = relaunched
        .forget_key(&store_dyn, Provider::OpenAi)
        .await
        .unwrap();
    assert_eq!(
        forgotten,
        KeyStatus {
            configured: false,
            remembered: false,
            store_available: true,
            stored_for_session_only: false,
        }
    );
    assert!(token.is_cancelled());
    assert_eq!(store.stored(Provider::OpenAi), None);
    assert!(store.delete_count() >= 1);

    let after_forget = TabAi::default();
    assert!(!after_forget.has_key(&store_dyn, Provider::OpenAi).await);
}

#[tokio::test]
async fn unavailable_keystore_falls_back_cleanly_to_session_only() {
    let store = FakeKeyStore::unavailable();
    let store_dyn: Arc<dyn KeyStore> = store.clone();
    let app = TabAi::default();

    let initial = app.status(&store_dyn, Provider::Gemini).await;
    assert_eq!(
        initial,
        KeyStatus {
            configured: false,
            remembered: false,
            store_available: false,
            stored_for_session_only: false,
        }
    );

    let saved = app
        .set_key(&store_dyn, Provider::Gemini, "fallback-key", true)
        .await
        .unwrap();
    assert_eq!(
        saved,
        KeyStatus {
            configured: true,
            remembered: false,
            store_available: false,
            stored_for_session_only: true,
        }
    );
    assert!(app.has_key(&store_dyn, Provider::Gemini).await);
}

#[tokio::test]
async fn unchecking_remember_removes_previously_persisted_entry() {
    let store = FakeKeyStore::available();
    let store_dyn: Arc<dyn KeyStore> = store.clone();
    let app = TabAi::default();

    app.set_key(&store_dyn, Provider::Gemini, "persisted-first", true)
        .await
        .unwrap();
    assert_eq!(
        store.stored(Provider::Gemini).as_deref(),
        Some("persisted-first")
    );

    let updated = app
        .set_key(&store_dyn, Provider::Gemini, "session-replacement", false)
        .await
        .unwrap();
    assert_eq!(
        updated,
        KeyStatus {
            configured: true,
            remembered: false,
            store_available: true,
            stored_for_session_only: false,
        }
    );
    assert_eq!(store.stored(Provider::Gemini), None);
}

#[tokio::test]
async fn keystore_delete_failure_surfaces_error_and_preserves_remembered_flag() {
    let store = FakeKeyStore::available();
    let store_dyn: Arc<dyn KeyStore> = store.clone();
    let app = TabAi::default();

    app.set_key(&store_dyn, Provider::OpenAi, "persisted-key", true)
        .await
        .unwrap();
    store.set_fail_delete(true);

    // Replacing a remembered key with session-only must fail loudly if OS deletion fails.
    assert_eq!(
        app.set_key(&store_dyn, Provider::OpenAi, "session-only-key", false)
            .await
            .unwrap_err(),
        "keystore_delete_failed"
    );
    let after_replace = app.status(&store_dyn, Provider::OpenAi).await;
    assert!(after_replace.configured);
    assert!(after_replace.remembered);

    // Forgetting a remembered key must still wipe memory, but report the OS delete failure
    // and keep `remembered: true` so the user can retry forgetting it.
    assert_eq!(
        app.forget_key(&store_dyn, Provider::OpenAi)
            .await
            .unwrap_err(),
        "keystore_delete_failed"
    );
    let after_forget = app.status(&store_dyn, Provider::OpenAi).await;
    assert!(!after_forget.configured);
    assert!(after_forget.remembered);
    assert_eq!(
        store.stored(Provider::OpenAi).as_deref(),
        Some("persisted-key")
    );
}

#[tokio::test]
async fn tab_ai_stream_hydrates_remembered_key_on_first_request() {
    let store = FakeKeyStore::available();
    let store_dyn: Arc<dyn KeyStore> = store.clone();
    let initial = TabAi::default();
    initial
        .set_key(&store_dyn, Provider::Gemini, "cold-start-key", true)
        .await
        .unwrap();

    let cold_app = TabAi::default();
    cold_app.ensure_hydrated(&store_dyn, Provider::Gemini).await;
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
        entries: Mutex<std::collections::HashMap<Provider, String>>,
    }

    impl KeyStore for BlockingSaveStore {
        fn is_available(&self) -> bool {
            true
        }

        fn load(&self, provider: Provider) -> Result<Option<String>, KeyStoreError> {
            Ok(self.entries.lock().unwrap().get(&provider).cloned())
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
        entries: Mutex::new(std::collections::HashMap::new()),
    });
    let store_dyn: Arc<dyn KeyStore> = store.clone();
    let app = Arc::new(TabAi::default());

    let app_save = Arc::clone(&app);
    let store_save = Arc::clone(&store_dyn);
    let save_task = tokio::spawn(async move {
        app_save
            .set_key(&store_save, Provider::OpenAi, "race-secret", true)
            .await
    });

    // Wait until `store.save(...)` is actively executing on the blocking pool.
    tokio::task::spawn_blocking(move || entered_rx.recv().unwrap())
        .await
        .unwrap();

    // Launch `forget_key` while `save` is in flight; `keystore_lock` must serialize it after `save`.
    let app_forget = Arc::clone(&app);
    let store_forget = Arc::clone(&store_dyn);
    let forget_task =
        tokio::spawn(async move { app_forget.forget_key(&store_forget, Provider::OpenAi).await });

    // Give `forget_key` a chance to reach the keystore lock before releasing `save`.
    tokio::task::yield_now().await;
    release_tx.send(()).unwrap();

    save_task.await.unwrap().unwrap();
    let forgotten = forget_task.await.unwrap().unwrap();
    assert!(!forgotten.configured);
    assert!(!forgotten.remembered);
    assert_eq!(store.entries.lock().unwrap().get(&Provider::OpenAi), None);

    // A relaunched instance must see no remembered key.
    let relaunched = TabAi::default();
    assert!(!relaunched.has_key(&store_dyn, Provider::OpenAi).await);
}

#[tokio::test]
async fn pre_hydration_forget_propagates_keystore_delete_failure() {
    let store = FakeKeyStore::available();
    let store_dyn: Arc<dyn KeyStore> = store.clone();
    store
        .entries
        .lock()
        .unwrap()
        .insert(Provider::OpenAi, "persisted-before-launch".to_owned());
    store.set_fail_delete(true);

    // Cold instance calls `forget_key` before ever hydrating; delete failure must not be silenced.
    let cold_app = TabAi::default();
    assert_eq!(
        cold_app
            .forget_key(&store_dyn, Provider::OpenAi)
            .await
            .unwrap_err(),
        "keystore_delete_failed"
    );

    // Because hydration was not marked complete on failure, a later `status` still surfaces the key.
    let status = cold_app.status(&store_dyn, Provider::OpenAi).await;
    assert!(status.configured);
    assert!(status.remembered);
}
