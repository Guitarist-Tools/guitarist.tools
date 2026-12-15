//! Strict IPC payload allowlists for desktop `OpenAI` and Gemini tab transcription requests.

use serde_json::Value;

const IMAGE_DATA_URL_PREFIXES: [&str; 3] = [
    "data:image/png;base64,",
    "data:image/jpeg;base64,",
    "data:image/webp;base64,",
];

fn is_valid_image_data_url(url: &str) -> bool {
    IMAGE_DATA_URL_PREFIXES
        .iter()
        .any(|prefix| url.starts_with(prefix))
}

fn valid_openai_part(part: &Value) -> bool {
    let Some(obj) = part.as_object() else {
        return false;
    };
    match obj.get("type").and_then(Value::as_str) {
        Some("input_text") => obj.len() == 2 && obj.get("text").is_some_and(Value::is_string),
        Some("input_image") => {
            let allowed_keys = obj
                .keys()
                .all(|key| matches!(key.as_str(), "type" | "image_url" | "detail"));
            let valid_url = obj
                .get("image_url")
                .and_then(Value::as_str)
                .is_some_and(is_valid_image_data_url);
            let valid_detail = obj
                .get("detail")
                .is_none_or(|detail| matches!(detail.as_str(), Some("auto" | "low" | "high")));
            allowed_keys && valid_url && valid_detail
        }
        _ => false,
    }
}

fn valid_openai_message(message: &Value) -> bool {
    let Some(obj) = message.as_object() else {
        return false;
    };
    if obj.len() != 2 || obj.get("role").and_then(Value::as_str) != Some("user") {
        return false;
    }
    let Some(parts) = obj.get("content").and_then(Value::as_array) else {
        return false;
    };
    parts
        .iter()
        .any(|part| part.get("type").and_then(Value::as_str) == Some("input_image"))
        && parts.iter().all(valid_openai_part)
}

pub(super) fn valid_openai(payload: &Value, model: &str) -> bool {
    let Some(object) = payload.as_object() else {
        return false;
    };
    let allowed_top_level = object.keys().all(|field| {
        matches!(
            field.as_str(),
            "model" | "input" | "text" | "stream" | "store" | "max_output_tokens"
        )
    });
    if !allowed_top_level
        || object.get("model").and_then(Value::as_str) != Some(model)
        || object.get("store").and_then(Value::as_bool) != Some(false)
        || object.get("stream").and_then(Value::as_bool) != Some(true)
    {
        return false;
    }
    let Some([message]) = object
        .get("input")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
    else {
        return false;
    };
    valid_openai_message(message)
}

fn valid_gemini_inline_data(inline: &Value) -> bool {
    let Some(obj) = inline.as_object() else {
        return false;
    };
    obj.len() == 2
        && matches!(
            obj.get("mimeType").and_then(Value::as_str),
            Some("image/png" | "image/jpeg" | "image/webp")
        )
        && obj.get("data").is_some_and(Value::is_string)
}

fn valid_gemini_part(part: &Value) -> bool {
    let Some(obj) = part.as_object() else {
        return false;
    };
    if obj.len() != 1 {
        return false;
    }
    if let Some(text) = obj.get("text") {
        return text.is_string();
    }
    obj.get("inlineData").is_some_and(valid_gemini_inline_data)
}

fn valid_gemini_message(message: &Value) -> bool {
    let Some(obj) = message.as_object() else {
        return false;
    };
    if obj.len() != 2 || obj.get("role").and_then(Value::as_str) != Some("user") {
        return false;
    }
    let Some(parts) = obj.get("parts").and_then(Value::as_array) else {
        return false;
    };
    parts
        .iter()
        .any(|part| part.get("inlineData").is_some_and(Value::is_object))
        && parts.iter().all(valid_gemini_part)
}

pub(super) fn valid_gemini(payload: &Value) -> bool {
    let Some(object) = payload.as_object() else {
        return false;
    };
    let allowed_top_level = object
        .keys()
        .all(|field| matches!(field.as_str(), "contents" | "generationConfig"));
    if !allowed_top_level {
        return false;
    }
    let Some([message]) = object
        .get("contents")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
    else {
        return false;
    };
    valid_gemini_message(message)
}
