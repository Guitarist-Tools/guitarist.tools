//! Runtime platform capabilities mirroring `src/audio/runtimeCapabilities.ts`.

use serde::{Deserialize, Serialize};

/// Target host platform running the GPUI application.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PlatformKind {
    DesktopMac,
    DesktopWindows,
    DesktopLinux,
    MobileIos,
    MobileAndroid,
    WebWasm,
}

impl PlatformKind {
    /// Detects the compiled host platform at build time.
    pub const fn current() -> Self {
        #[cfg(target_family = "wasm")]
        {
            Self::WebWasm
        }
        #[cfg(target_os = "ios")]
        {
            Self::MobileIos
        }
        #[cfg(target_os = "android")]
        {
            Self::MobileAndroid
        }
        #[cfg(target_os = "macos")]
        {
            Self::DesktopMac
        }
        #[cfg(target_os = "windows")]
        {
            Self::DesktopWindows
        }
        #[cfg(all(
            not(target_family = "wasm"),
            not(target_os = "ios"),
            not(target_os = "android"),
            not(target_os = "macos"),
            not(target_os = "windows")
        ))]
        {
            Self::DesktopLinux
        }
    }

    /// Returns true for macOS, Windows, and Linux desktop builds.
    pub const fn is_desktop(self) -> bool {
        matches!(
            self,
            Self::DesktopMac | Self::DesktopWindows | Self::DesktopLinux
        )
    }

    /// Returns true for native iOS and Android builds.
    pub const fn is_mobile(self) -> bool {
        matches!(self, Self::MobileIos | Self::MobileAndroid)
    }

    /// Returns true for constrained WebAssembly browser builds.
    pub const fn is_web(self) -> bool {
        matches!(self, Self::WebWasm)
    }

    /// Human-readable OS / driver display label.
    pub const fn driver_label(self) -> &'static str {
        match self {
            Self::DesktopMac => "CoreAudio",
            Self::DesktopWindows => "ASIO / WASAPI",
            Self::DesktopLinux => "PipeWire / ALSA",
            Self::MobileIos => "CoreAudio (iOS)",
            Self::MobileAndroid => "AAudio",
            Self::WebWasm => "Web Audio API",
        }
    }
}

/// Feature gates for the active host platform.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "Mirrors independent frontend runtime capability flags"
)]
pub struct RuntimeCapabilities {
    pub platform: PlatformKind,
    pub is_native_audio: bool,
    pub is_live_rig_available: bool,
    pub is_track_extraction_available: bool,
    pub is_tab_upload_available: bool,
    pub is_mobile_layout_default: bool,
    pub default_buffer_frames: u32,
}

impl RuntimeCapabilities {
    /// Resolves capabilities for a given `PlatformKind`.
    pub const fn for_platform(platform: PlatformKind) -> Self {
        let is_desktop = platform.is_desktop();
        let is_mobile = platform.is_mobile();
        let is_native = is_desktop || is_mobile;
        let default_buffer_frames = match platform {
            PlatformKind::DesktopLinux => 256,
            PlatformKind::MobileIos | PlatformKind::MobileAndroid => 128,
            PlatformKind::DesktopMac | PlatformKind::DesktopWindows | PlatformKind::WebWasm => 64,
        };
        Self {
            platform,
            is_native_audio: is_native,
            is_live_rig_available: is_native,
            is_track_extraction_available: is_desktop,
            is_tab_upload_available: true,
            is_mobile_layout_default: is_mobile,
            default_buffer_frames,
        }
    }

    /// Short audio input button label ("Interface" on native Desktop/Mobile, "Mic" on Web).
    pub const fn input_short_label(self) -> &'static str {
        if self.is_native_audio {
            "Interface"
        } else {
            "Mic"
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_web_constrained_vs_desktop_and_mobile_capabilities() {
        let desktop = RuntimeCapabilities::for_platform(PlatformKind::DesktopMac);
        assert!(desktop.is_native_audio);
        assert!(desktop.is_live_rig_available);
        assert!(desktop.is_track_extraction_available);
        assert_eq!(desktop.default_buffer_frames, 64);

        let mobile = RuntimeCapabilities::for_platform(PlatformKind::MobileIos);
        assert!(mobile.is_native_audio);
        assert!(mobile.is_live_rig_available);
        assert!(!mobile.is_track_extraction_available);
        assert_eq!(mobile.default_buffer_frames, 128);

        let web = RuntimeCapabilities::for_platform(PlatformKind::WebWasm);
        assert!(!web.is_native_audio);
        assert!(!web.is_live_rig_available);
        assert!(!web.is_track_extraction_available);
        assert!(web.is_tab_upload_available);
        assert_eq!(web.input_short_label(), "Mic");
    }
}
