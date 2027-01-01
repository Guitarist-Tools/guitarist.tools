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
    assert_eq!(
        client.execute(wrong_host).await.unwrap().status(),
        StatusCode::FORBIDDEN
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

#[tokio::test]
async fn rotating_token_aborts_in_flight_tool_call() {
    let app = tauri::test::mock_app();
    let listener = TcpListener::bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0))
        .await
        .expect("bind an isolated IPv4 loopback port");
    let endpoint = format!("http://{}/mcp", listener.local_addr().unwrap());
    let bridge = Arc::new(WebviewBridge::default());
    bridge.set_ready(true);
    let window = WebviewWindowBuilder::new(&app, MAIN_WEBVIEW, tauri::WebviewUrl::default())
        .build()
        .unwrap();
    let (dispatched_tx, dispatched_rx) = tokio::sync::oneshot::channel();
    let dispatched_tx = Arc::new(std::sync::Mutex::new(Some(dispatched_tx)));
    window.once(REQUEST_EVENT, move |_| {
        let tx = dispatched_tx.lock().unwrap().take();
        if let Some(tx) = tx {
            let _ = tx.send(());
        }
    });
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
    let in_flight = tokio::spawn({
        let client = client.clone();
        let endpoint = endpoint.clone();
        async move {
            rpc(
                &client,
                &endpoint,
                "tools/call",
                json!({"name": "get_routines", "arguments": {}}),
            )
            .bearer_auth("initial-token")
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap()
        }
    });
    dispatched_rx.await.unwrap();
    server.replace_token("rotated-token".into());
    let body: Value = serde_json::from_str(&in_flight.await.unwrap()).unwrap();
    assert_eq!(body["result"]["isError"], true);
    assert_eq!(body["result"]["structuredContent"]["ok"], false);
    server.stop().await;
}

#[test]
fn config_saves_atomically_and_rejects_invalid_enabled_tokens() {
    let dir = std::env::temp_dir().join(format!(
        "guitarist-tools-mcp-cfg-test-{}",
        std::process::id()
    ));
    let path = dir.join("nested").join("mcp-settings.json");
    let token = "a".repeat(64);
    let cfg = super::Config {
        enabled: true,
        token: Some(token.clone()),
    };
    cfg.save(&path).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
    }
    let loaded = super::Config::load(&path).unwrap();
    assert!(loaded.enabled);
    assert_eq!(loaded.token.as_deref(), Some(token.as_str()));

    std::fs::write(&path, r#"{"enabled":true,"token":"too-short"}"#).unwrap();
    assert!(super::Config::load(&path).is_err());
    let _ = std::fs::remove_dir_all(&dir);
}

async fn assert_bridge_round_trip(
    window: &WebviewWindow<MockRuntime>,
    bridge: Arc<WebviewBridge>,
    client: &Client,
    endpoint: &str,
) {
    bridge.set_ready(true);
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
    let tools = listed["result"]["tools"].as_array().unwrap();
    assert_tab_tools(tools);
    assert_metronome_tools(tools);
    assert_organization_tools(tools);
    assert_theory_tools(tools);
    assert_extra_tools(tools);
    let create = tools
        .iter()
        .find(|tool| tool["name"] == "create_exercise")
        .unwrap();
    let definition = &create["inputSchema"]["properties"]["definition"];
    assert_eq!(
        definition["examples"][0]["meters"][0]["groups"],
        json!([3, 2, 2])
    );
    assert_eq!(definition["properties"]["backing"]["type"], "boolean");
    assert_eq!(definition["properties"]["transpose"]["minimum"], -24);
    assert_eq!(definition["properties"]["transpose"]["maximum"], 24);
    assert!(
        definition["description"]
            .as_str()
            .unwrap()
            .contains("blank")
    );
    let names = tools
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
            "delete_routine",
            "list_tab_folders",
            "create_tab_folder",
            "read_tab",
            "create_tab",
            "edit_tab",
            "list_exercises",
            "read_exercise",
            "delete_exercise",
            "validate_exercise",
            "create_exercise",
            "edit_exercise",
            "duplicate_exercise",
            "list_materials",
            "read_material",
            "delete_material",
            "validate_material",
            "create_material",
            "edit_material",
            "duplicate_material",
            "list_exercise_organization",
            "organize_exercises",
            "edit_exercise_organization",
            "set_exercise_visibility",
            "get_exercise_note",
            "set_exercise_note",
            "list_chord_sequences",
            "read_chord_sequence",
            "create_chord_sequence",
            "edit_chord_sequence",
            "delete_chord_sequence",
            "get_practice_stats",
            "list_practice_history",
            "lookup_scales",
            "lookup_chords",
            "solve_chord_voicings",
            "get_metronome",
            "set_metronome",
        ]
    );
}

fn assert_metronome_tools(tools: &[Value]) {
    let properties = |name: &str| {
        let tool = tools.iter().find(|tool| tool["name"] == name).unwrap();
        &tool["inputSchema"]["properties"]
    };
    let studio = properties("set_metronome");
    let material = &properties("create_material")["definition"]["properties"];
    let exercise =
        &properties("edit_exercise")["definition"]["properties"]["metronome"]["properties"];
    assert_eq!(
        studio["sound"]["enum"],
        json!([
            "woodblock",
            "synth",
            "cowbell",
            "clave-warm",
            "clave-low",
            "clave-african",
            "clave-meinl"
        ])
    );
    assert_eq!(material["sound"], studio["sound"]);
    assert_eq!(exercise["sound"], studio["sound"]);
    assert_eq!(studio["accentSound"]["anyOf"][0], studio["sound"]);
    assert_eq!(studio["accentSound"]["anyOf"][1]["type"], "null");
    assert_eq!(material["accentSound"], studio["accentSound"]);
    assert_eq!(exercise["accentSound"], studio["accentSound"]);
    assert_eq!(exercise["ramp"], material["ramp"]);
    assert_eq!(
        exercise["ramp"]["properties"]["unit"]["enum"],
        json!(["bars", "loops"])
    );
    assert!(studio.get("ramp").is_none());
}

fn assert_tab_tools(tools: &[Value]) {
    let find = |name: &str| tools.iter().find(|tool| tool["name"] == name).unwrap();
    for name in ["list_tab_folders", "read_tab"] {
        assert_eq!(find(name)["annotations"]["readOnlyHint"], true);
    }
    for name in ["create_tab", "edit_tab"] {
        let annotations = &find(name)["annotations"];
        assert_eq!(annotations["readOnlyHint"], false);
        assert_eq!(annotations["destructiveHint"], name == "edit_tab");
    }
    let create = &find("create_tab")["inputSchema"];
    let edit = &find("edit_tab")["inputSchema"];
    assert_eq!(create["required"], json!(["requestId", "title", "bars"]));
    assert_eq!(edit["required"], json!(["tabId", "expectedUpdatedAt"]));
    let bars = &create["properties"]["bars"];
    assert_eq!(bars["maxItems"], 1024);
    assert_eq!(bars["items"]["required"], json!(["columns"]));
    assert_eq!(edit["properties"]["bars"], *bars);
    assert_eq!(edit["properties"]["startBar"]["minimum"], 1);
    assert_eq!(edit["properties"]["allowResize"]["default"], false);
    assert!(edit["properties"].get("midiNotes").is_none());
    let create_voice = &bars["items"]["properties"]["columns"]["items"]["properties"]["notes"]["items"]
        ["properties"]["voice"];
    let edit_voice = &edit["properties"]["bars"]["items"]["properties"]["columns"]["items"]["properties"]
        ["notes"]["items"]["properties"]["voice"];
    assert_eq!(create_voice["type"], "integer");
    assert_eq!(create_voice["enum"], json!([1, 2]));
    assert_eq!(edit_voice, create_voice);
}

fn assert_theory_tools(tools: &[Value]) {
    let find = |name: &str| tools.iter().find(|tool| tool["name"] == name).unwrap();
    let lookup = find("lookup_chords");
    assert_eq!(lookup["annotations"]["readOnlyHint"], true);
    let lp = &lookup["inputSchema"]["properties"];
    assert_eq!(lp["rootless"]["type"], "boolean");
    assert_eq!(lp["autoExtend"]["type"], "boolean");
    assert_eq!(lp["lower"]["required"], json!(["root", "quality"]));
    assert_eq!(lp["lower"]["additionalProperties"], false);
    assert_eq!(lp["topNote"]["type"], "string");
    assert_eq!(lp["topMidi"]["maximum"], 127);
    assert_eq!(lp["followNotes"]["maxItems"], 32);
    assert_eq!(lp["fretRange"]["minItems"], 2);
    assert_eq!(lp["fretRange"]["maxItems"], 2);
    assert_eq!(lp["strings"]["minItems"], 1);
    assert_eq!(lp["strings"]["maxItems"], 8);
    assert_eq!(
        lp["voicingFamily"]["enum"],
        json!(["drop2", "drop3", "shell", "quartal"])
    );
    assert_eq!(lp["voicingLimit"]["maximum"], 24);

    let solve = find("solve_chord_voicings");
    assert_eq!(solve["annotations"]["readOnlyHint"], true);
    assert_eq!(solve["annotations"]["destructiveHint"], false);
    assert_eq!(solve["inputSchema"]["required"], json!(["chords"]));
    let sp = &solve["inputSchema"]["properties"];
    assert_eq!(sp["chords"]["minItems"], 1);
    assert_eq!(sp["chords"]["maxItems"], 128);
    let item = &sp["chords"]["items"]["properties"];
    assert_eq!(item["chord"]["type"], "string");
    assert_eq!(
        item["spec"]["required"],
        json!(["rootPc", "quality", "inversion", "spacing"])
    );
    assert_eq!(item["lockGrip"]["minItems"], 4);
    assert_eq!(item["lockGrip"]["maxItems"], 8);
    let opts = &sp["options"]["properties"];
    assert_eq!(
        opts["bassMotion"]["enum"],
        json!(["smooth", "walking", "free"])
    );
    assert_eq!(
        opts["voicingFamily"]["enum"],
        json!(["drop2", "drop3", "shell", "quartal"])
    );
    assert_eq!(opts["maxProposals"]["minimum"], 1);
    assert_eq!(opts["maxProposals"]["maximum"], 6);
    assert_eq!(opts["maxProposals"]["default"], 3);
    assert_eq!(sp["midiNotes"]["minItems"], 4);
    assert_eq!(sp["midiNotes"]["maxItems"], 8);
}

fn assert_organization_tools(tools: &[Value]) {
    let find = |name: &str| tools.iter().find(|tool| tool["name"] == name).unwrap();
    assert_eq!(
        find("list_exercise_organization")["annotations"]["readOnlyHint"],
        true
    );
    let write = find("organize_exercises");
    assert_eq!(write["annotations"]["readOnlyHint"], false);
    assert_eq!(write["annotations"]["destructiveHint"], false);
    assert_eq!(write["inputSchema"]["required"], json!(["exerciseIds"]));
    assert_eq!(write["inputSchema"]["minProperties"], 2);
}

fn assert_extra_tools(tools: &[Value]) {
    let find = |name: &str| tools.iter().find(|tool| tool["name"] == name).unwrap();
    for name in [
        "delete_routine",
        "delete_exercise",
        "delete_material",
        "delete_chord_sequence",
        "edit_exercise_organization",
        "edit_chord_sequence",
    ] {
        assert_eq!(find(name)["annotations"]["destructiveHint"], true);
    }
    for name in [
        "get_exercise_note",
        "list_chord_sequences",
        "read_chord_sequence",
        "get_practice_stats",
        "list_practice_history",
    ] {
        assert_eq!(find(name)["annotations"]["readOnlyHint"], true);
    }
    for name in [
        "create_tab_folder",
        "set_exercise_visibility",
        "set_exercise_note",
        "create_chord_sequence",
    ] {
        assert_eq!(find(name)["annotations"]["destructiveHint"], false);
    }
    assert_eq!(
        find("list_exercises")["inputSchema"]["properties"]["tag"]["type"],
        "string"
    );
}
