use std::future::{Future, ready};
use std::sync::{Arc, LazyLock, RwLock};

use rmcp::ServerHandler;
use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ErrorData, Implementation,
    ListToolsResult, PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool,
    ToolAnnotations,
};
use rmcp::service::{RequestContext, RoleServer};
use serde_json::{Value, json};
use tauri::{AppHandle, Runtime};
use tokio_util::sync::CancellationToken;

use super::WebviewBridge;

static TOOLS: LazyLock<Vec<Tool>> = LazyLock::new(tool_definitions);

pub(super) struct Handler<R: Runtime> {
    app: AppHandle<R>,
    bridge: Arc<WebviewBridge>,
    token_cancellation: Arc<RwLock<CancellationToken>>,
}

impl<R: Runtime> Handler<R> {
    pub(super) const fn new(
        app: AppHandle<R>,
        bridge: Arc<WebviewBridge>,
        token_cancellation: Arc<RwLock<CancellationToken>>,
    ) -> Self {
        Self {
            app,
            bridge,
            token_cancellation,
        }
    }
}

impl<R: Runtime> ServerHandler for Handler<R> {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(
                Implementation::new("guitarist-tools", env!("CARGO_PKG_VERSION"))
                    .with_title("Guitarist Tools"),
            )
            .with_instructions(concat!(
                "Find arrangements with search_library, inspect passages with read_tab_excerpt, ",
                "and use get_builder_catalog before choosing a generated exercise. ",
                "create_routine copies the exact selected tab bars from the library. ",
                "Reuse the same requestId when retrying creation. ",
                "Use get_routines to inspect a saved routine before editing it."
            ))
    }

    fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> impl Future<Output = Result<ListToolsResult, ErrorData>> {
        ready(Ok(ListToolsResult::with_all_items(TOOLS.clone())))
    }

    fn get_tool(&self, name: &str) -> Option<Tool> {
        TOOLS.iter().find(|tool| tool.name == name).cloned()
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        if self.get_tool(&request.name).is_none() {
            return Err(ErrorData::invalid_params(
                "Unknown Guitarist Tools tool",
                None,
            ));
        }
        let token_ct = self
            .token_cancellation
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();
        let raw_result = self
            .bridge
            .call(
                &self.app,
                &request.name,
                request.arguments.unwrap_or_default(),
                &token_ct,
                &context.ct,
            )
            .await
            .unwrap_or_else(|error| json!({"ok": false, "error": error}));
        let result = if raw_result.is_object() {
            raw_result
        } else {
            json!({"ok": false, "error": "Invalid tool response"})
        };
        let response = if result.get("ok").and_then(Value::as_bool) == Some(true) {
            CallToolResult::structured(result)
        } else {
            CallToolResult::structured_error(result)
        };
        Ok(response.into())
    }
}

fn tool(name: &'static str, description: &'static str, schema: Value, read_only: bool) -> Tool {
    Tool::new(
        name,
        description,
        schema.as_object().cloned().unwrap_or_default(),
    )
    .with_annotations(
        ToolAnnotations::new()
            .read_only(read_only)
            .destructive(name == "edit_routine")
            .idempotent(true)
            .open_world(false),
    )
}

fn routine_blocks(for_edit: bool) -> Value {
    let mut properties = json!({
        "type": {"type": "string", "enum": ["exercise", "tab", "song"], "description": "Required when adding a new block."},
        "title": {"type": "string", "maxLength": 160},
        "durationMin": {"type": "number", "minimum": 1, "maximum": 90, "description": "Required for new blocks. Must correspond to a whole number of seconds."},
        "bpm": {"type": "number", "minimum": 1, "description": "Target practice tempo. Specify at most one of bpm and playbackRate."},
        "playbackRate": {"type": "number", "minimum": 0.01, "description": "Fraction of source tempo for tab or song blocks, for example 0.75 for 75%."},
        "cues": {"type": "array", "maxItems": 12, "items": {"type": "string", "minLength": 1, "maxLength": 500}, "description": "Coaching cues for the player."},
        "exerciseId": {"type": "string", "description": "Required for new exercise blocks. Use an ID from get_builder_catalog."},
        "settings": {"type": "object", "description": "Exercise settings from get_builder_catalog."},
        "tabId": {"type": "string", "description": "Required for new tab blocks. Use an exact tab ID from search_library."},
        "songId": {"type": "string", "description": "Required for new song blocks. Use an exact Songs Studio ID from search_library."},
        "section": {"type": "string", "description": "Optional section ID or unique label for a new tab or song block."},
        "startBar": {"type": "integer", "minimum": 1, "description": "One-based inclusive position in the full tab track."},
        "endBar": {"type": "integer", "minimum": 1, "description": "One-based inclusive position in the full tab track."}
    });
    if for_edit {
        properties["blockId"] = json!({
            "type": "string",
            "description": "Use the ID from get_routines to retain a block. For an existing block, send only blockId and any changed title, durationMin, bpm, playbackRate, cues, or settings."
        });
    }
    json!({
        "type": "array",
        "minItems": 1,
        "maxItems": 24,
        "description": if for_edit {
            "Complete desired block order. To retain an existing block, include its blockId. Omit a block to remove it. To add a block, supply the same fields as create_routine. Omit blocks if the order and contents should stay the same."
        } else {
            "Ordered blocks to save in the routine."
        },
        "items": {
            "type": "object",
            "properties": properties,
            "required": if for_edit { vec![] } else { vec!["type", "durationMin"] },
            "additionalProperties": false
        }
    })
}

fn tool_definitions() -> Vec<Tool> {
    let mut tools = vec![
        tool(
            "get_builder_catalog",
            "Get the active instrument, tuning, Builder exercises, and supported exercise settings.",
            json!({"type": "object", "properties": {}, "additionalProperties": false}),
            true,
        ),
        tool(
            "search_library",
            "Find saved tab arrangements and completed Songs Studio tracks by title or artist. Returns IDs, track names, sections, and notation and audio availability.",
            json!({
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Title or artist search text. Omit to browse."},
                    "offset": {"type": "integer", "minimum": 0, "description": "Use the next offset returned by the previous page."},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 20}
                },
                "additionalProperties": false
            }),
            true,
        ),
        tool(
            "read_tab_excerpt",
            "Read tuning, tempo, meter, rhythm, and note techniques for a tab passage. Long results are paginated. Audio-only songs report that notation is unavailable.",
            json!({
                "type": "object",
                "properties": {
                    "tabId": {"type": "string", "description": "Exact tab ID from search_library. A Songs Studio ID may be used to check for notation."},
                    "section": {"type": "string", "description": "Section ID from search_library, or its unique label."},
                    "startBar": {"type": "integer", "minimum": 1, "description": "One-based inclusive position in the full track."},
                    "endBar": {"type": "integer", "minimum": 1, "description": "One-based inclusive position in the full track."},
                    "offset": {"type": "integer", "minimum": 0, "description": "Number of bars to skip within the selected passage."},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 16, "default": 8}
                },
                "required": ["tabId"],
                "additionalProperties": false
            }),
            true,
        ),
        tool(
            "create_routine",
            "Save and open an editable Builder routine with ordered timed blocks. Tab blocks copy the selected source bars. Returns the saved routine ID, duration, and whether it opened.",
            json!({
                "type": "object",
                "properties": {
                    "requestId": {"type": "string", "pattern": "^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$", "description": "Generate a new unique ID for each new routine. Reuse it for retries of the same creation."},
                    "name": {"type": "string", "minLength": 1, "maxLength": 160},
                    "description": {"type": "string", "minLength": 1, "maxLength": 1000},
                    "blocks": routine_blocks(false)
                },
                "required": ["requestId", "name", "blocks"],
                "additionalProperties": false
            }),
            false,
        ),
        tool(
            "get_routines",
            "List saved editable routines for the active instrument, optionally matching a name, or get one routine with its block IDs, settings, and update version.",
            json!({
                "type": "object",
                "properties": {
                    "routineId": {"type": "string", "description": "Exact routine ID for full details. Omit to list routines."},
                    "query": {"type": "string", "description": "Filter the list by name."},
                    "offset": {"type": "integer", "minimum": 0, "description": "Use the next offset returned by the previous page."},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 20}
                },
                "additionalProperties": false
            }),
            true,
        ),
        tool(
            "edit_routine",
            "Update an editable routine. Use get_routines to obtain its current version and block IDs. Existing block content is preserved unless changed.",
            json!({
                "type": "object",
                "properties": {
                    "routineId": {"type": "string", "description": "The routine ID from get_routines."},
                    "expectedUpdatedAt": {"type": "string", "description": "The exact updatedAt value from get_routines."},
                    "name": {"type": "string", "minLength": 1, "maxLength": 160},
                    "description": {"type": "string", "maxLength": 1000},
                    "blocks": routine_blocks(true)
                },
                "required": ["routineId", "expectedUpdatedAt"],
                "additionalProperties": false
            }),
            false,
        ),
    ];
    tools.extend(theory_tools());
    tools.extend(metronome_tools());
    tools
}

fn theory_tools() -> [Tool; 2] {
    [
        tool(
            "lookup_scales",
            "Find scales by name or ID. Include a root to get transposed note names along with degrees and intervals.",
            json!({
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Scale name, stable ID, or a root and name such as D Dorian. Omit to browse."},
                    "root": {"type": "string", "description": "Optional note name such as C# or Bb."},
                    "offset": {"type": "integer", "minimum": 0},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 40}
                },
                "additionalProperties": false
            }),
            true,
        ),
        tool(
            "lookup_chords",
            "Look up chords by symbol or by root and quality. Exact matches include chord tones and voicings for the active tuning. Omit the query to browse chord qualities.",
            json!({
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Chord symbol such as Bbmaj7 or Dm/F, or quality name or ID."},
                    "root": {"type": "string", "description": "Explicit root such as C# or Bb."},
                    "quality": {"type": "string", "description": "Quality name or ID."},
                    "inversion": {"type": "integer", "minimum": 0, "maximum": 6, "description": "Zero is root position. Specify bass or inversion."},
                    "bass": {"type": "string", "description": "Explicit bass note. Specify bass or inversion."},
                    "spacing": {"type": "string", "enum": ["any", "close", "spread"]},
                    "voicingLimit": {"type": "integer", "minimum": 0, "maximum": 12}
                },
                "additionalProperties": false
            }),
            true,
        ),
    ]
}

fn metronome_tools() -> [Tool; 2] {
    [
        tool(
            "get_metronome",
            "Read the Tools Studio metronome tempo, beat unit, sound, current pattern, available settings, and pulse ticks.",
            json!({"type": "object", "properties": {}, "additionalProperties": false}),
            true,
        ),
        tool(
            "set_metronome",
            "Update Tools Studio metronome settings and return the resulting pattern. Playback is controlled in the app.",
            json!({
                "type": "object",
                "minProperties": 1,
                "properties": {
                    "bpm": {"type": "integer", "minimum": 30, "maximum": 300},
                    "sound": {"type": "string", "enum": ["woodblock", "synth", "cowbell"]},
                    "meter": {"type": "string", "enum": ["2/4", "3/4", "4/4", "5/4", "6/4", "7/4", "3/8", "6/8", "7/8", "9/8", "12/8"]},
                    "note": {"type": "string", "enum": ["half", "dotted-quarter", "quarter", "dotted-eighth", "eighth", "dotted-sixteenth", "eighth-triplet", "sixteenth", "sixteenth-triplet"]},
                    "accent": {
                        "description": "Accent the bar, disable automatic accents, or accent every 1–6 beats.",
                        "anyOf": [
                            {"type": "string", "enum": ["bar", "none"]},
                            {"type": "integer", "minimum": 1, "maximum": 6}
                        ]
                    },
                    "pulses": {
                        "type": "array",
                        "description": "Override specific pulse ticks returned by get_metronome for the selected meter and note.",
                        "items": {
                            "type": "object",
                            "properties": {
                                "tick": {"type": "integer", "minimum": 0},
                                "state": {"type": "string", "enum": ["normal", "accent", "off"]}
                            },
                            "required": ["tick", "state"],
                            "additionalProperties": false
                        }
                    },
                    "resetPulses": {"type": "boolean", "description": "Clear existing manual pulse overrides before applying any provided pulses."}
                },
                "additionalProperties": false
            }),
            false,
        ),
    ]
}
