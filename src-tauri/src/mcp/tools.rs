use std::future::{Future, ready};
use std::sync::{Arc, LazyLock, RwLock};

use rig_core::metronome::ClickSound;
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
                "For Tabs, use list_tab_folders and create_tab. Before edit_tab, call ",
                "read_tab for editable bars and updatedAt. Set startBar for partial edits. ",
                "Use list_exercises and list_materials to find reusable definitions. ",
                "Use list_exercise_organization, organize_exercises, edit_exercise_organization, set_exercise_visibility, get_exercise_note and set_exercise_note to organize exercises and notes. ",
                "Use list_chord_sequences, read_chord_sequence, create_chord_sequence, edit_chord_sequence and delete_chord_sequence for Chord Explorer progressions. ",
                "Use lookup_chords and solve_chord_voicings to verify melody-pinned, handspan-checked chord grips before saving chord-melody tabs. ",
                "Use get_practice_stats and list_practice_history to inspect recent sessions, tempos and weak spots before designing new drills. ",
                "To start from scratch call validate_exercise with definition.title, add musical ",
                "fields to the returned draft and call create_exercise with a new requestId. ",
                "Read a definition before editing. To include a complete tab passage ",
                "use tabSource even if read_tab_excerpt paginates it. ",
                "create_routine accepts libraryExerciseId to link an exercise. ",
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
            .destructive(name.starts_with("edit_") || name.starts_with("delete_"))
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
        "exerciseId": {"type": "string", "description": "Preset ID from get_builder_catalog. Omit when linking an exercise."},
        "libraryExerciseId": {"type": "string", "description": "Use the ID from list_exercises to follow a saved exercise. Include durationMin and optional bpm. Omit exerciseId, settings, title and cues."},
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
        tool(
            "delete_routine",
            "Delete a saved editable routine at expectedUpdatedAt and record a sync tombstone.",
            json!({
                "type": "object",
                "properties": {
                    "routineId": {"type": "string", "description": "The routine ID from get_routines."},
                    "expectedUpdatedAt": {"type": "string", "description": "The exact updatedAt value from get_routines."}
                },
                "required": ["routineId", "expectedUpdatedAt"],
                "additionalProperties": false
            }),
            false,
        ),
    ];
    tools.extend(tab_tools());
    tools.extend(composition_tools());
    tools.extend(organization_tools());
    tools.extend(exercise_note_tools());
    tools.extend(chord_sequence_tools());
    tools.extend(stats_tools());
    tools.extend(theory_tools());
    tools.extend(metronome_tools());
    tools
}

fn tab_write_schema(for_edit: bool) -> Value {
    let note = json!({
        "type": "object", "required": ["stringIndex", "fret"],
        "properties": {
            "stringIndex": {"type": "integer", "minimum": 0, "maximum": 7, "description": "0 is the highest string."},
            "fret": {"type": "integer", "minimum": 0, "maximum": 24},
            "durationSteps": {"type": "integer", "minimum": 1},
            "finger": {"enum": ["1", "2", "3", "4", "T"]},
            "technique": {"enum": ["h", "p", "s", "b", "v", "pm"]},
            "voice": {"type": "integer", "enum": [1, 2], "description": "Optional staff voice (1 = upper/melody stems up, 2 = lower/accompaniment stems down)."}
        }
    });
    let bar = json!({
        "type": "object", "required": ["columns"],
        "properties": {
            "beats": {"type": "integer", "minimum": 1, "maximum": 128, "default": 4},
            "beatType": {"enum": [1, 2, 4, 8, 16, 32], "default": 4},
            "section": {"type": "string", "maxLength": 120},
            "bpm": {"type": "integer", "minimum": 1, "maximum": 999},
            "columns": {
                "type": "array", "minItems": 1, "maxItems": 4096,
                "description": "One column per equal time step. Use {} for a blank step and restDurationSteps for an explicit rest.",
                "items": {
                    "type": "object",
                    "properties": {
                        "notes": {"type": "array", "items": note},
                        "restDurationSteps": {"type": "integer", "minimum": 1}
                    }
                }
            }
        }
    });
    let mut fields = json!({
        "title": {"type": "string", "minLength": 1, "maxLength": 100},
        "artist": {"type": "string", "maxLength": 200},
        "folderId": {"type": ["string", "null"], "description": "Folder ID from list_tab_folders or null for the Tabs root."},
        "bpm": {"type": "integer", "minimum": 1, "maximum": 999},
        "capo": {"type": "integer", "minimum": 0, "maximum": 12},
        "trackName": {"type": "string", "minLength": 1, "maxLength": 100},
        "bars": {
            "type": "array", "minItems": 1, "maxItems": 1024, "items": bar,
            "description": "Native bars as returned by read_tab. Column IDs, indices, stepsPerBar and MIDI pitches are derived.",
            "examples": [[{"beats": 2, "beatType": 8, "columns": [
                {"notes": [{"stringIndex": 0, "fret": 5, "durationSteps": 1}]}, {"restDurationSteps": 1}
            ]}]]
        }
    });
    let required = if for_edit {
        fields["tabId"] = json!({"type": "string", "description": "Exact tabId from read_tab."});
        fields["expectedUpdatedAt"] =
            json!({"type": "string", "description": "Exact updatedAt from read_tab."});
        fields["startBar"] = json!({
            "type": "integer", "minimum": 1,
            "description": "First bar to overwrite, counting from 1. Set this when editing a page of bars. Omitting it replaces the full track if bars are supplied."
        });
        fields["allowResize"] = json!({
            "type": "boolean", "default": false,
            "description": "Set true to change the total bar count when replacing a full single-track tab. Multitrack scores must keep their length."
        });
        vec!["tabId", "expectedUpdatedAt"]
    } else {
        fields["requestId"] =
            json!({"type": "string", "pattern": "^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$"});
        fields["midiNotes"] = json!({
            "type": "array", "minItems": 4, "maxItems": 8,
            "description": "Open-string MIDI pitches from highest string to lowest. Defaults to the active tuning.",
            "items": {"type": "integer", "minimum": 21, "maximum": 76}
        });
        vec!["requestId", "title", "bars"]
    };
    json!({
        "type": "object", "additionalProperties": false, "properties": fields, "required": required, "minProperties": 3
    })
}

fn tab_tools() -> [Tool; 5] {
    [
        tool(
            "list_tab_folders",
            "List visible Tabs folders and their IDs. Follow nextOffset to browse more folders.",
            json!({
                "type": "object", "additionalProperties": false,
                "properties": {
                    "offset": {"type": "integer", "minimum": 0},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 20}
                }
            }),
            true,
        ),
        tool(
            "create_tab_folder",
            "Create a Tabs folder at the root or under a visible parent folder. Reuse requestId to retry.",
            json!({
                "type": "object", "additionalProperties": false,
                "required": ["requestId", "name"],
                "properties": {
                    "requestId": {"type": "string", "pattern": "^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$"},
                    "name": {"type": "string", "minLength": 1, "maxLength": 100},
                    "parentId": {"type": ["string", "null"], "description": "Parent folder ID from list_tab_folders, or null for root."}
                }
            }),
            false,
        ),
        tool(
            "read_tab",
            "Read a Tabs track with editable bars, metadata and updatedAt. Follow nextOffset for subsequent bars.",
            json!({
                "type": "object", "additionalProperties": false, "required": ["tabId"],
                "properties": {
                    "tabId": {"type": "string", "description": "Exact tabId beginning with builder: from search_library or create_tab."},
                    "offset": {"type": "integer", "minimum": 0, "description": "Number of bars to skip."},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 64, "default": 16}
                }
            }),
            true,
        ),
        tool(
            "create_tab",
            "Save a new tab in Tabs from structured bars. Reuse requestId to retry. Use the returned tabId with read_tab or tabSource.",
            tab_write_schema(false),
            false,
        ),
        tool(
            "edit_tab",
            "Update a saved Tabs track. Omitted fields stay unchanged. Supply startBar with bars for a partial replacement.",
            tab_write_schema(true),
            false,
        ),
    ]
}

fn click_sound_schema() -> Value {
    let sounds: Vec<_> = ClickSound::ALL
        .iter()
        .map(|sound| sound.web_key())
        .collect();
    json!({"type": "string", "enum": sounds})
}

fn accent_sound_schema() -> Value {
    json!({
        "description": "Use this sound for accented pulses only. Set null to follow the normal sound.",
        "anyOf": [click_sound_schema(), {"type": "null"}]
    })
}

fn study_ramp_schema() -> Value {
    json!({
        "type": ["object", "null"],
        "description": "Increase tempo after complete bars or loops, then hold targetBpm. Target must exceed startBpm. Set null to remove the ramp.",
        "required": ["startBpm", "targetBpm", "stepBpm", "every", "unit"],
        "properties": {
            "startBpm": {"type": "integer", "minimum": 20, "maximum": 399},
            "targetBpm": {"type": "integer", "minimum": 21, "maximum": 400},
            "stepBpm": {"type": "integer", "minimum": 1, "maximum": 380},
            "every": {"type": "integer", "minimum": 1, "maximum": 32},
            "unit": {"enum": ["bars", "loops"]}
        },
        "additionalProperties": false
    })
}

fn composition_definition(exercise: bool) -> Value {
    let rhythm = json!({
        "type": "array", "minItems": 1,
        "description": "Durations are whole-note fractions. For example [1,8] is an eighth and [1,12] is a triplet eighth.",
        "items": {
            "type": "object", "required": ["action", "duration"],
            "properties": {
                "action": {"enum": ["play", "rest", "tie"]},
                "duration": {"type": "array", "minItems": 2, "maxItems": 2, "items": {"type": "integer", "minimum": 1}},
                "direction": {"enum": ["up", "down", "mute"]},
                "accent": {"type": "boolean"}
            }
        }
    });
    if !exercise {
        return json!({
            "type": "object",
            "description": "For a new material supply a title and kind. Rhythm needs steps. Harmony accepts sequenceId from list_materials with an optional duration fraction per chord. Melody needs mode and values. Use tabSource to import a tab. For edits supply only changed fields.",
            "properties": {
                "title": {"type": "string"}, "kind": {"enum": ["rhythm", "harmony", "melody", "scale", "tab", "metronome", "song"]},
                "steps": rhythm, "sequenceId": {"type": "string"},
                "durations": {"type": "array", "items": {"type": "array"}},
                "mode": {"enum": ["notes", "degrees", "intervals", "generate"]},
                "values": {"type": "array", "items": {"type": "integer"}},
                "settings": {"type": "object", "description": "Scale Explorer settings from a scale material."},
                "note": {"type": "string", "description": "Metronome subdivision, e.g. beat, quarter, eighth, eighth-triplet."},
                "accent": {"description": "Metronome accents: group, bar, none, or an interval from 1 to 6."},
                "sound": click_sound_schema(),
                "accentSound": accent_sound_schema(),
                "ramp": study_ramp_schema(),
                "overrides": {"type": "object", "description": "Pulse states by meter and tick (96 ticks per whole note)."},
                "bars": {"type": "array", "description": "Full tab bars from read_material or read_exercise."},
                "trackJobId": {"type": "string"},
                "strictTrackJobId": {"type": "boolean"},
                "songTitle": {"type": "string"},
                "artist": {"type": "string"},
                "sourceBpm": {"type": "number"},
                "playbackRate": {"type": "number"},
                "sectionQuery": {"type": "string"},
                "sectionRange": {"type": "object", "properties": {"startTime": {"type": "number"}, "endTime": {"type": "number"}}},
                "autoLoop": {"type": "boolean"},
                "autoCountIn": {"type": "boolean"}
            }
        });
    }
    json!({
        "type": "object",
        "description": "Begin with just a title for a blank 4/4 exercise. validate_exercise returns every default. Use inline materials or pin saved revisions with materials. On edit, omit unchanged fields or set a material to null to remove it. Use transpose and rotation in semitones, displacement in rhythm steps.",
        "examples": [{"title": "Seven", "meters": [{"beats": 7, "unit": 8, "groups": [3,2,2]}], "rhythm": {"steps": [{"action": "play", "duration": [1,8]}]}}],
        "properties": {
            "title": {"type": "string", "minLength": 1, "maxLength": 200},
            "cues": {"type": "string", "description": "Coaching notes displayed with the exercise."},
            "template": {"type": "boolean"},
            "bpm": {"type": "integer", "minimum": 20, "maximum": 400},
            "beat": {"type": "array", "description": "Tempo unit as a whole-note fraction, e.g. [1,4]."},
            "meters": {"type": "array", "description": "One entry per bar. Group lengths must total beats."},
            "countIn": {"type": "integer", "minimum": 0, "maximum": 8},
            "click": {"type": "boolean"},
            "backing": {"type": "boolean"},
            "loop": {"type": "boolean"},
            "echo": {"type": "boolean"},
            "random": {"type": "boolean"},
            "advancePosition": {"type": "boolean"},
            "repeats": {"type": "integer", "minimum": 1, "maximum": 999},
            "transpose": {"type": "integer", "minimum": -24, "maximum": 24},
            "rotation": {"type": "integer", "minimum": -12, "maximum": 12},
            "displacement": {"type": "integer", "minimum": -4096, "maximum": 4096},
            "views": {"type": "array", "items": {"enum": ["grid", "chart", "fretboard", "tab"]}},
            "rhythm": {"type": ["object","null"], "properties": {"steps": rhythm}},
            "harmony": {"type": ["object","null"], "description": "Use sequenceId from list_materials and optional durations as whole-note fractions."},
            "melody": {"type": ["object","null"], "description": "Supply mode (notes, degrees, intervals, generate) and integer values."},
            "scale": {"type": ["object","null"], "description": "Provide Scale Explorer settings."},
            "metronome": {
                "type": ["object","null"],
                "description": "Use {} for meter beats and group accents, or set note, accent, sound, accentSound, ramp and overrides.",
                "properties": {"sound": click_sound_schema(), "accentSound": accent_sound_schema(), "ramp": study_ramp_schema()}
            },
            "tab": {"type": ["object","null"], "description": "Use tabSource when importing. To vary a tab provide the full changed bars array."},
            "song": {"type": ["object","null"], "description": "Link a Songs Studio stem-mixer track, section, speed, loop and count-in."},
            "tones": {"type": "array", "description": "Chord degrees, e.g. [3,7]."},
            "strings": {"type": "array", "description": "String numbers starting at 1."},
            "frets": {"type": "array", "description": "Inclusive [first,last] fret range."}
        }
    })
}

fn composition_discovery_tools(
    list: &'static str,
    read: &'static str,
    delete: &'static str,
) -> [Tool; 3] {
    let is_exercise = list == "list_exercises";
    let mut list_props = json!({
        "query": {"type": "string"},
        "offset": {"type": "integer", "minimum": 0},
        "limit": {"type": "integer", "minimum": 1, "maximum": 50}
    });
    if is_exercise {
        list_props["folder"] = json!({"type": ["string", "null"], "description": "Filter by folder ID or name, or null for unfiled."});
        list_props["tag"] = json!({"type": "string", "description": "Filter by tag ID or name."});
    }
    [
        tool(
            list,
            if is_exercise {
                "Browse compatible exercises for the active instrument with IDs, revisions, folder and tags."
            } else {
                "Browse compatible definitions for the active instrument. Returns IDs and revisions."
            },
            json!({"type": "object", "additionalProperties": false, "properties": list_props}),
            true,
        ),
        tool(
            read,
            "Read a full definition and its exact revision. Reuse musical fields in a new definition.",
            json!({
                "type": "object", "additionalProperties": false,
                "properties": {"id": {"type": "string"}},
                "required": ["id"]
            }),
            true,
        ),
        tool(
            delete,
            if is_exercise {
                "Delete a saved custom exercise (or reset a built-in override) at expectedRevision. Purges organization edges and notes for custom exercises."
            } else {
                "Delete a saved material at expectedRevision."
            },
            json!({
                "type": "object", "additionalProperties": false,
                "required": ["id", "expectedRevision"],
                "properties": {"id": {"type": "string"}, "expectedRevision": {"type": "string"}}
            }),
            false,
        ),
    ]
}

fn composition_tools() -> Vec<Tool> {
    let mut result = Vec::with_capacity(14);
    for [list, read, validate, create, edit, duplicate, delete] in [
        [
            "list_exercises",
            "read_exercise",
            "validate_exercise",
            "create_exercise",
            "edit_exercise",
            "duplicate_exercise",
            "delete_exercise",
        ],
        [
            "list_materials",
            "read_material",
            "validate_material",
            "create_material",
            "edit_material",
            "duplicate_material",
            "delete_material",
        ],
    ] {
        result.extend(composition_discovery_tools(list, read, delete));
        for (name, description) in [
            (
                validate,
                "Validate a definition without saving. Return the resolved draft.",
            ),
            (
                create,
                "Create a definition for the current instrument. Reuse requestId to retry.",
            ),
            (
                edit,
                "Update fields in a definition at expectedRevision. Other fields are preserved.",
            ),
            (
                duplicate,
                "Copy a definition to an independent ID, optionally changing fields. The original remains intact.",
            ),
        ] {
            let mut fields = json!({
                "definition": composition_definition(list == "list_exercises"),
                "tabSource": {
                    "type": "object", "additionalProperties": false, "required": ["tabId"],
                    "description": "Copy all selected bars from search_library with tuning, meter, tempo and capo.",
                    "properties": {
                        "tabId": {"type": "string"}, "section": {"type": "string"},
                        "startBar": {"type": "integer", "minimum": 1},
                        "endBar": {"type": "integer", "minimum": 1}
                    }
                }
            });
            if list == "list_exercises" {
                fields["materials"] = json!({
                    "type": "array", "maxItems": 7,
                    "description": "Pin one revision per material kind. Supply IDs and revisions from list_materials.",
                    "items": {
                        "type": "object", "additionalProperties": false,
                        "properties": {"id": {"type": "string"}, "revision": {"type": "string"}},
                        "required": ["id", "revision"]
                    }
                });
            }
            let mut required = Vec::new();
            if name == edit || name == duplicate {
                fields["id"] = json!({"type": "string"});
                fields["expectedRevision"] = json!({"type": "string"});
                required.extend(["id", "expectedRevision"]);
            }
            if name == create || name == duplicate {
                fields["requestId"] =
                    json!({"type": "string", "pattern": "^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$"});
                required.push("requestId");
            }
            result.push(tool(
                name,
                description,
                json!({
                    "type": "object", "additionalProperties": false,
                    "properties": fields, "required": required, "minProperties": 1
                }),
                name == validate,
            ));
        }
    }
    result
}

fn organization_tools() -> [Tool; 4] {
    [
        tool(
            "list_exercise_organization",
            "List exercise folders, tags, and current folder/tag assignments for visible exercises in the active instrument.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "properties": {
                    "exerciseIds": {
                        "type": "array",
                        "maxItems": 100,
                        "items": {"type": "string"},
                        "description": "Filter to specific visible exercise IDs."
                    },
                    "folder": {
                        "type": ["string", "null"],
                        "description": "Folder ID or name to filter by, or null for unfiled exercises."
                    },
                    "tag": {
                        "type": "string",
                        "description": "Tag ID or name to filter by."
                    },
                    "query": {
                        "type": "string",
                        "description": "Filter exercises by title."
                    }
                }
            }),
            true,
        ),
        tool(
            "organize_exercises",
            "Assign a folder and/or add or remove tags across one or more visible exercises. Passing a new folder or tag name creates it automatically.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["exerciseIds"],
                "minProperties": 2,
                "properties": {
                    "exerciseIds": {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": 100,
                        "items": {"type": "string"},
                        "description": "Visible exercise IDs from list_exercises."
                    },
                    "folder": {
                        "type": ["string", "null"],
                        "description": "Folder ID or name to assign, or null to unfile."
                    },
                    "addTags": {
                        "type": "array",
                        "maxItems": 50,
                        "items": {"type": "string", "minLength": 1, "maxLength": 64},
                        "description": "Tag IDs or names to add. Missing tag names are created."
                    },
                    "removeTags": {
                        "type": "array",
                        "maxItems": 50,
                        "items": {"type": "string", "minLength": 1, "maxLength": 64},
                        "description": "Tag IDs or names to remove. Unknown tag names are ignored."
                    }
                }
            }),
            false,
        ),
        tool(
            "edit_exercise_organization",
            "Rename or delete an exercise folder or tag, or merge one tag into another.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["kind", "action", "id"],
                "properties": {
                    "kind": {"type": "string", "enum": ["folder", "tag"]},
                    "action": {"type": "string", "enum": ["rename", "delete", "merge"]},
                    "id": {"type": "string", "description": "Existing folder/tag ID or exact name."},
                    "name": {"type": "string", "minLength": 1, "maxLength": 64, "description": "New name when action is rename."},
                    "mergeInto": {"type": "string", "description": "Destination tag ID or name when action is merge (tag only)."}
                }
            }),
            false,
        ),
        tool(
            "set_exercise_visibility",
            "Hide or unhide one or more exercises in the active instrument, including currently hidden exercises.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["exerciseIds", "hidden"],
                "properties": {
                    "exerciseIds": {"type": "array", "minItems": 1, "maxItems": 100, "items": {"type": "string"}},
                    "hidden": {"type": "boolean"}
                }
            }),
            false,
        ),
    ]
}

fn exercise_note_tools() -> [Tool; 2] {
    [
        tool(
            "get_exercise_note",
            "Read the personal note attached to a visible exercise.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["id"],
                "properties": {"id": {"type": "string"}}
            }),
            true,
        ),
        tool(
            "set_exercise_note",
            "Set or clear (null or empty string) the personal note on a visible exercise.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["id", "note"],
                "properties": {
                    "id": {"type": "string"},
                    "note": {"type": ["string", "null"], "maxLength": 4000}
                }
            }),
            false,
        ),
    ]
}

fn chord_sequence_tools() -> [Tool; 5] {
    let key_schema = json!({
        "type": ["object", "null"],
        "required": ["rootPc", "mode"],
        "additionalProperties": false,
        "properties": {
            "rootPc": {"type": "integer", "minimum": 0, "maximum": 11},
            "mode": {"type": "string", "enum": ["major", "minor"]}
        }
    });
    let chords_schema = json!({
        "type": "array", "minItems": 1, "maxItems": 256,
        "description": "Ordered ChordSequence entries matching the tuning string count.",
        "items": {"type": "object"}
    });
    let tuning_schema = json!({
        "type": "object",
        "description": "Guitar/bass tuning config (stringCount and midiNotes high-to-low). Defaults to active tuning on create."
    });
    [
        tool(
            "list_chord_sequences",
            "List saved Chord Explorer sequences for the active instrument.",
            json!({
                "type": "object", "additionalProperties": false,
                "properties": {
                    "query": {"type": "string"},
                    "offset": {"type": "integer", "minimum": 0},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 50}
                }
            }),
            true,
        ),
        tool(
            "read_chord_sequence",
            "Read a saved Chord Explorer sequence with chords, tuning and updatedAt.",
            json!({
                "type": "object", "additionalProperties": false,
                "required": ["sequenceId"],
                "properties": {"sequenceId": {"type": "string"}}
            }),
            true,
        ),
        tool(
            "create_chord_sequence",
            "Create a saved Chord Explorer sequence for the active instrument. Reuse requestId to retry.",
            json!({
                "type": "object", "additionalProperties": false,
                "required": ["requestId", "name", "chords"],
                "properties": {
                    "requestId": {"type": "string", "pattern": "^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$"},
                    "name": {"type": "string", "minLength": 1, "maxLength": 160},
                    "key": key_schema,
                    "tuning": tuning_schema,
                    "chords": chords_schema
                }
            }),
            false,
        ),
        tool(
            "edit_chord_sequence",
            "Update a saved Chord Explorer sequence at expectedUpdatedAt.",
            json!({
                "type": "object", "additionalProperties": false,
                "required": ["sequenceId", "expectedUpdatedAt"],
                "minProperties": 3,
                "properties": {
                    "sequenceId": {"type": "string"},
                    "expectedUpdatedAt": {"type": "string"},
                    "name": {"type": "string", "minLength": 1, "maxLength": 160},
                    "key": key_schema,
                    "tuning": tuning_schema,
                    "chords": chords_schema
                }
            }),
            false,
        ),
        tool(
            "delete_chord_sequence",
            "Delete a saved Chord Explorer sequence at expectedUpdatedAt.",
            json!({
                "type": "object", "additionalProperties": false,
                "required": ["sequenceId", "expectedUpdatedAt"],
                "properties": {
                    "sequenceId": {"type": "string"},
                    "expectedUpdatedAt": {"type": "string"}
                }
            }),
            false,
        ),
    ]
}

fn stats_tools() -> [Tool; 2] {
    let category_enum = json!([
        "rhythm",
        "chords",
        "lead",
        "fretboard",
        "tabs",
        "songs",
        "workout"
    ]);
    [
        tool(
            "get_practice_stats",
            "Summarize practice streak, weekly minutes, mastery pillars, tempo frontier, timing/pitch diagnostics, weak-spot hotspots and BPM records for the active instrument.",
            json!({
                "type": "object", "additionalProperties": false,
                "properties": {
                    "days": {"type": "integer", "minimum": 1, "maximum": 365, "default": 30},
                    "category": {"type": "string", "enum": category_enum}
                }
            }),
            true,
        ),
        tool(
            "list_practice_history",
            "List recent practice activity runs (newest first) for the active instrument with tempos, accuracy and timing metrics.",
            json!({
                "type": "object", "additionalProperties": false,
                "properties": {
                    "source": {"type": "string", "enum": ["workout", "exercise", "tab", "song"]},
                    "category": {"type": "string", "enum": category_enum},
                    "itemId": {"type": "string"},
                    "query": {"type": "string"},
                    "days": {"type": "integer", "minimum": 1, "maximum": 365},
                    "offset": {"type": "integer", "minimum": 0},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 20}
                }
            }),
            true,
        ),
    ]
}

fn solve_chord_voicings_tool(
    follow_notes_schema: &Value,
    fret_range_schema: &Value,
    strings_schema: &Value,
    voicing_family_schema: &Value,
) -> Tool {
    let chord_spec_schema = json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["rootPc", "quality", "inversion", "spacing"],
        "properties": {
            "rootPc": {"type": "integer", "minimum": 0, "maximum": 11},
            "quality": {"type": "string"},
            "inversion": {"type": "integer", "minimum": 0, "maximum": 6},
            "spacing": {"type": "string", "enum": ["any", "close", "spread"]},
            "rootless": {"type": "boolean"},
            "bassPc": {"type": "integer", "minimum": 0, "maximum": 11},
            "lower": {
                "type": "object",
                "additionalProperties": false,
                "required": ["rootPc", "quality"],
                "properties": {
                    "rootPc": {"type": "integer", "minimum": 0, "maximum": 11},
                    "quality": {"type": "string"}
                }
            }
        }
    });
    tool(
        "solve_chord_voicings",
        "Solve voice-led, handspan-checked chord-melody voicings across a progression with optional pinned top melody notes, followNotes reachability, locked bass/grips, voicing families, and bass motion policies.",
        json!({
            "type": "object",
            "required": ["chords"],
            "additionalProperties": false,
            "properties": {
                "chords": {
                    "type": "array",
                    "minItems": 1,
                    "maxItems": 128,
                    "items": {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                            "chord": {"type": "string", "maxLength": 128, "description": "Chord symbol such as Bbmaj7, Dm/F, or D over Cshell7."},
                            "spec": chord_spec_schema,
                            "topNote": {"type": "string", "maxLength": 32, "description": "Exact melody note with octave, e.g. F#5 or Bb4."},
                            "topMidi": {"type": "integer", "minimum": 0, "maximum": 127},
                            "followNotes": follow_notes_schema,
                            "autoExtend": {"type": "boolean"},
                            "lockBass": {"type": "boolean"},
                            "lockGrip": {
                                "type": "array",
                                "minItems": 4,
                                "maxItems": 8,
                                "items": {"type": ["integer", "null"], "minimum": 0, "maximum": 24}
                            }
                        }
                    }
                },
                "options": {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                        "spacing": {"type": "string", "enum": ["written", "any", "close", "spread"]},
                        "bass": {"type": "string", "enum": ["free", "keep", "root"]},
                        "bassMotion": {"type": "string", "enum": ["smooth", "walking", "free"]},
                        "voicingFamily": voicing_family_schema,
                        "root": {"type": "string", "enum": ["include", "optional", "rootless"]},
                        "extensions": {"type": "boolean"},
                        "priority": {"type": "string", "enum": ["voices", "hand"]},
                        "loop": {"type": "boolean"},
                        "range": fret_range_schema,
                        "strings": strings_schema,
                        "maxProposals": {"type": "integer", "minimum": 1, "maximum": 6, "default": 3}
                    }
                },
                "midiNotes": {
                    "type": "array",
                    "minItems": 4,
                    "maxItems": 8,
                    "description": "Open-string MIDI pitches from highest string to lowest. Defaults to the active tuning.",
                    "items": {"type": "integer", "minimum": 21, "maximum": 76}
                }
            }
        }),
        true,
    )
}

fn theory_tools() -> [Tool; 3] {
    let note_or_midi = json!({
        "anyOf": [
            {"type": "string", "maxLength": 32},
            {"type": "integer", "minimum": 0, "maximum": 127}
        ]
    });
    let follow_notes_schema = json!({
        "type": "array",
        "maxItems": 32,
        "items": note_or_midi
    });
    let fret_range_schema = json!({
        "type": "array",
        "minItems": 2,
        "maxItems": 2,
        "items": {"type": "integer", "minimum": 0, "maximum": 24}
    });
    let strings_schema = json!({
        "type": "array",
        "minItems": 1,
        "maxItems": 8,
        "items": {"type": "integer", "minimum": 1, "maximum": 8}
    });
    let voicing_family_schema = json!({
        "type": "string",
        "enum": ["drop2", "drop3", "shell", "quartal"]
    });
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
            "Look up chords by symbol (including polychords such as 'D over E(♭5)'), or by root and quality. Exact matches include chord tones and handspan-checked voicings for the active tuning. Omit the query to browse chord qualities.",
            json!({
                "type": "object",
                "properties": {
                    "query": {"type": "string", "maxLength": 128, "description": "Chord symbol such as Bbmaj7, Dm/F, or D over E(♭5), or quality name or ID."},
                    "root": {"type": "string", "maxLength": 32, "description": "Explicit root such as C# or Bb."},
                    "quality": {"type": "string", "maxLength": 128, "description": "Quality name or ID."},
                    "inversion": {"type": "integer", "minimum": 0, "maximum": 6, "description": "Zero is root position. Specify bass or inversion."},
                    "bass": {"type": "string", "maxLength": 32, "description": "Explicit bass note. Specify bass or inversion."},
                    "spacing": {"type": "string", "enum": ["any", "close", "spread"]},
                    "rootless": {"type": "boolean"},
                    "lower": {
                        "type": "object",
                        "required": ["root", "quality"],
                        "additionalProperties": false,
                        "properties": {
                            "root": {"type": "string", "maxLength": 32},
                            "quality": {"type": "string", "maxLength": 128}
                        }
                    },
                    "topNote": {"type": "string", "maxLength": 32, "description": "Exact melody note with octave, e.g. F#5 or Bb4."},
                    "topMidi": {"type": "integer", "minimum": 0, "maximum": 127},
                    "followNotes": follow_notes_schema,
                    "fretRange": fret_range_schema,
                    "strings": strings_schema,
                    "voicingFamily": voicing_family_schema,
                    "autoExtend": {"type": "boolean"},
                    "voicingLimit": {"type": "integer", "minimum": 0, "maximum": 24}
                },
                "additionalProperties": false
            }),
            true,
        ),
        solve_chord_voicings_tool(
            &follow_notes_schema,
            &fret_range_schema,
            &strings_schema,
            &voicing_family_schema,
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
                    "sound": click_sound_schema(),
                    "accentSound": accent_sound_schema(),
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
