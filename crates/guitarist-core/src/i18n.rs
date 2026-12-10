//! 11-locale internationalization engine backed by canonical JSON bundles.
//!
//! Synced from `src/i18n/locales/*.ts` with 100% key parity across English, Bulgarian,
//! German, Spanish, French, Hindi, Japanese, Korean, Portuguese, Russian, and Simplified Chinese.

use std::collections::HashMap;
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

/// All 11 supported interface languages matching `src/i18n/types.ts`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Locale {
    #[default]
    En,
    Bg,
    De,
    Es,
    Fr,
    Hi,
    Ja,
    Ko,
    Pt,
    Ru,
    Zh,
}

impl Locale {
    pub const ALL: [Self; 11] = [
        Self::En,
        Self::Bg,
        Self::De,
        Self::Es,
        Self::Fr,
        Self::Hi,
        Self::Ja,
        Self::Ko,
        Self::Pt,
        Self::Ru,
        Self::Zh,
    ];

    pub const fn code(self) -> &'static str {
        match self {
            Self::En => "en",
            Self::Bg => "bg",
            Self::De => "de",
            Self::Es => "es",
            Self::Fr => "fr",
            Self::Hi => "hi",
            Self::Ja => "ja",
            Self::Ko => "ko",
            Self::Pt => "pt",
            Self::Ru => "ru",
            Self::Zh => "zh",
        }
    }

    pub const fn native_label(self) -> &'static str {
        match self {
            Self::En => "English",
            Self::Bg => "Български",
            Self::De => "Deutsch",
            Self::Es => "Español",
            Self::Fr => "Français",
            Self::Hi => "हिन्दी",
            Self::Ja => "日本語",
            Self::Ko => "한국어",
            Self::Pt => "Português",
            Self::Ru => "Русский",
            Self::Zh => "简体中文",
        }
    }

    #[must_use]
    pub const fn next(self) -> Self {
        match self {
            Self::En => Self::Bg,
            Self::Bg => Self::De,
            Self::De => Self::Es,
            Self::Es => Self::Fr,
            Self::Fr => Self::Hi,
            Self::Hi => Self::Ja,
            Self::Ja => Self::Ko,
            Self::Ko => Self::Pt,
            Self::Pt => Self::Ru,
            Self::Ru => Self::Zh,
            Self::Zh => Self::En,
        }
    }

    const fn raw_json(self) -> &'static str {
        match self {
            Self::En => include_str!("../locales/en.json"),
            Self::Bg => include_str!("../locales/bg.json"),
            Self::De => include_str!("../locales/de.json"),
            Self::Es => include_str!("../locales/es.json"),
            Self::Fr => include_str!("../locales/fr.json"),
            Self::Hi => include_str!("../locales/hi.json"),
            Self::Ja => include_str!("../locales/ja.json"),
            Self::Ko => include_str!("../locales/ko.json"),
            Self::Pt => include_str!("../locales/pt.json"),
            Self::Ru => include_str!("../locales/ru.json"),
            Self::Zh => include_str!("../locales/zh.json"),
        }
    }
}

type Dict = HashMap<String, String>;

fn dict_for(locale: Locale) -> &'static Dict {
    static CACHE: [OnceLock<Dict>; 11] = [
        OnceLock::new(),
        OnceLock::new(),
        OnceLock::new(),
        OnceLock::new(),
        OnceLock::new(),
        OnceLock::new(),
        OnceLock::new(),
        OnceLock::new(),
        OnceLock::new(),
        OnceLock::new(),
        OnceLock::new(),
    ];
    let idx = locale as usize;
    CACHE[idx].get_or_init(|| serde_json::from_str::<Dict>(locale.raw_json()).unwrap_or_default())
}

/// Translates `key` in `locale`, falling back to English and then `key` itself.
pub fn tr(locale: Locale, key: &str) -> String {
    if let Some(val) = dict_for(locale).get(key) {
        return val.clone();
    }
    if locale != Locale::En
        && let Some(val) = dict_for(Locale::En).get(key)
    {
        return val.clone();
    }
    key.to_string()
}

/// Translates `key` in `locale`, falling back to `fallback` if missing.
pub fn tr_or(locale: Locale, key: &str, fallback: &str) -> String {
    if let Some(val) = dict_for(locale).get(key) {
        return val.clone();
    }
    if locale != Locale::En
        && let Some(val) = dict_for(Locale::En).get(key)
    {
        return val.clone();
    }
    fallback.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_all_11_locales_with_full_key_parity() {
        let en_count = dict_for(Locale::En).len();
        assert!(en_count > 500);
        for locale in Locale::ALL {
            assert_eq!(
                dict_for(locale).len(),
                en_count,
                "locale {locale:?} key count mismatch"
            );
            assert_ne!(tr(locale, "nav.today"), "");
            assert_ne!(tr(locale, "nav.settings"), "");
        }
    }
}
