use std::net::{Ipv4Addr, SocketAddrV4};
use std::sync::Arc;
use std::time::Duration;

use reqwest::header::{self, HeaderValue};
use reqwest::{Client, RequestBuilder, StatusCode};
use serde_json::{Value, json};
use tauri::test::MockRuntime;
use tauri::{Listener, WebviewWindow, WebviewWindowBuilder};
use tokio::net::TcpListener;
use tokio_util::sync::CancellationToken;

use super::{AUTHORITY, HttpServer, MAIN_WEBVIEW, REQUEST_EVENT, WebviewBridge};

fn rpc(client: &Client, endpoint: &str, method: &str, params: Value) -> RequestBuilder {
    client
        .post(endpoint)
        .header(header::HOST, AUTHORITY)
        .header(header::ACCEPT, "application/json, text/event-stream")
        .header(header::CONTENT_TYPE, "application/json")
        .header("MCP-Protocol-Version", "2025-11-25")
        .body(json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).to_string())
}

#[tokio::test]
async fn streamable_http_discovers_tools_and_enforces_connection_lifecycle() {
    let app = tauri::test::mock_app();
    let listener = TcpListener::bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0))
        .await
        .expect("bind an isolated IPv4 loopback port");
    let endpoint = format!("http://{}/mcp", listener.local_addr().unwrap());
    let bridge = Arc::new(WebviewBridge::default());
    let server = HttpServer::start(
        listener,
        app.handle().clone(),
        Arc::clone(&bridge),
        "initial-token".into(),
        CancellationToken::new(),
    );
    let client = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(3))
        .build()
        .unwrap();
    let initialize = || {
        rpc(
            &client,
            &endpoint,
            "initialize",
            json!({
                "protocolVersion": "2025-11-25",
                "capabilities": {},
                "clientInfo": {"name": "guitarist-tools-smoke-test", "version": "1"}
            }),
        )
    };

    assert_eq!(
        initialize().send().await.unwrap().status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        initialize()
            .bearer_auth("initial-token")
            .header(header::ORIGIN, "https://example.invalid")
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::FORBIDDEN
    );
    let mut wrong_host = initialize().bearer_auth("initial-token").build().unwrap();
    wrong_host
        .headers_mut()
        .insert(header::HOST, HeaderValue::from_static("example.invalid"));
    assert!(
        !client
            .execute(wrong_host)
            .await
            .unwrap()
            .status()
            .is_success()
    );
    let list = || rpc(&client, &endpoint, "tools/list", json!({}));
    assert_discovery(initialize(), list()).await;

    let unready = rpc(
        &client,
        &endpoint,
        "tools/call",
        json!({"name": "get_builder_catalog", "arguments": {}}),
    )
    .bearer_auth("initial-token")
    .send()
    .await
    .unwrap();
    let unready: Value = serde_json::from_str(&unready.text().await.unwrap()).unwrap();
    assert_eq!(unready["result"]["isError"], true);
    assert_eq!(unready["result"]["structuredContent"]["ok"], false);
    let window = WebviewWindowBuilder::new(&app, MAIN_WEBVIEW, tauri::WebviewUrl::default())
        .build()
        .unwrap();
    assert_bridge_round_trip(&window, bridge, &client, &endpoint).await;

    server.replace_token("new-token".into());
    assert_eq!(
        list()
            .bearer_auth("initial-token")
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        list()
            .bearer_auth("new-token")
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );
    server.stop().await;
    assert!(list().bearer_auth("new-token").send().await.is_err());
}

async fn assert_bridge_round_trip(
    window: &WebviewWindow<MockRuntime>,
    bridge: Arc<WebviewBridge>,
    client: &Client,
    endpoint: &str,
) {
    bridge.set_ready(true).unwrap();
    window.once(REQUEST_EVENT, move |event| {
        let request: Value = serde_json::from_str(event.payload()).unwrap();
        assert_eq!(request["tool"], "search_library");
        assert_eq!(request["arguments"], json!({"query": "Example"}));
        let id = request["id"].as_str().unwrap();
        let reply = bridge.state.lock().unwrap().pending.remove(id).unwrap();
        reply
            .send(json!({"ok": true, "data": {"matches": []}}))
            .unwrap();
    });
    let response = rpc(
        client,
        endpoint,
        "tools/call",
        json!({"name": "search_library", "arguments": {"query": "Example"}}),
    )
    .bearer_auth("initial-token")
    .send()
    .await
    .unwrap();
    let response: Value = serde_json::from_str(&response.text().await.unwrap()).unwrap();
    assert_eq!(response["result"]["isError"], false);
    assert_eq!(
        response["result"]["structuredContent"],
        json!({"ok": true, "data": {"matches": []}})
    );
}

async fn assert_discovery(initialize: RequestBuilder, list: RequestBuilder) {
    let handshake = initialize
        .bearer_auth("initial-token")
        .send()
        .await
        .unwrap();
    assert_eq!(handshake.status(), StatusCode::OK);
    assert_eq!(
        handshake.headers().get(header::CACHE_CONTROL),
        Some(&HeaderValue::from_static("no-store"))
    );
    let handshake: Value = serde_json::from_str(&handshake.text().await.unwrap()).unwrap();
    assert_eq!(handshake["result"]["serverInfo"]["name"], "guitarist-tools");
    assert_eq!(handshake["result"]["protocolVersion"], "2025-11-25");

    let listed = list.bearer_auth("initial-token").send().await.unwrap();
    assert_eq!(listed.status(), StatusCode::OK);
    let listed: Value = serde_json::from_str(&listed.text().await.unwrap()).unwrap();
    let names = listed["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|tool| tool["name"].as_str())
        .collect::<Vec<_>>();
    assert_eq!(
        names,
        [
            "get_builder_catalog",
            "search_library",
            "read_tab_excerpt",
            "create_routine",
            "get_routines",
            "edit_routine",
            "lookup_scales",
            "lookup_chords",
            "get_metronome",
            "set_metronome",
        ]
    );
}
