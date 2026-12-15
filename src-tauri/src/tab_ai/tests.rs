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
