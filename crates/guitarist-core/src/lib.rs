//! Cross-platform pure-Rust domain core for `guitarist.tools`.
//!
//! Compiles identically across macOS, Windows, Linux, iOS, Android, and WebAssembly (`wasm32`),
//! guaranteeing 100% behavioral parity between the native GPUI desktop/mobile apps and the
//! constrained GPUI WebAssembly app.

pub mod capabilities;
pub mod chords;
pub mod exercises;
pub mod i18n;
pub mod jam;
pub mod music;
pub mod pitch;
pub mod rig;
pub mod scales;
pub mod songs;
pub mod statistics;
pub mod storage;
pub mod tabs;
pub mod workouts;
