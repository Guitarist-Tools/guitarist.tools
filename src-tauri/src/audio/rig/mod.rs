//! Desktop live rig: interface input → amp (NAM) + cab → interface output, run natively so the
//! webview stays out of the signal path. The UI only sends settings, models and IRs.

pub mod chain;
pub mod convolver;
pub mod filters;
pub mod compressor;
pub mod ring;
pub mod engine;
pub mod commands;
pub mod resampler;
pub mod shaper;
pub mod modulation;
pub mod pedals;
