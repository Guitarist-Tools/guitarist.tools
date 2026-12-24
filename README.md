# guitarist.tools

A free, local-first guitar practice studio, tablature workstation, Neural Amp Modeler rig, and AI stem separator — available in **11 languages** in your browser and as a native desktop app for **macOS, Windows, and Linux**.

---

## Getting Started

### Option 1: Use in the Browser (No Install)
Open **[guitarist.tools](https://guitarist.tools)** in Chrome, Edge, Safari, or Firefox.
Everything runs locally in your browser: practice routines, statistics, live guitar drills (CAGED, Open & Barre Chords, Strumming, Call & Response, Galloping, Legato, Bending), Tab Builder & Player with Neural Amp Modeler tones, Rig Builder, and Chromatic Tuner.

### Option 2: Install the Desktop App *(Recommended)*
Download the latest installer for your OS from **[GitHub Releases](https://github.com/Guitarist-Tools/guitarist.tools/releases/latest)**:

- **macOS (Apple Silicon & Intel):** Download the `.dmg`, open it, and drag **Guitarist Tools** into **Applications**.
  *(First launch on macOS Sequoia 15+ if not Apple-notarized: run `xattr -cr "/Applications/Guitarist Tools.app"`, or allow it in **System Settings → Privacy & Security → Open Anyway**.)*
- **Windows (x64):** Download and run the `.exe` (NSIS) or `.msi` installer, or download the **`*_x64-portable.zip`** archive to extract and run `Guitarist Tools.exe` without installing (stores all data in a local `data/` folder beside the executable).
  *(First launch on Windows: click **More info → Run anyway** if SmartScreen prompts for an unsigned binary. Portable ZIP requires the Microsoft Edge WebView2 Runtime, which is pre-installed on Windows 11 and updated Windows 10 systems.)*
- **Linux (x64):** Download the `.AppImage`, `.deb`, or `.rpm` package.
  *(Upgrading an installed `.deb` on Ubuntu: run `sudo apt install ./Guitarist.Tools_<version>_amd64.deb` from a terminal instead of double-clicking in App Center.)*

The Desktop app adds native low-latency USB audio (**CoreAudio / WASAPI / ALSA**) across every input tool, **Play Live** native amp/cab/14-pedal play-through in Rig Builder, and **Songs Studio** local stem separation with synced tabs and play-along video recording.

---

## First 5 Minutes

For ungraded practice, choose **Advanced** in Settings and open **Exercises**. [Build a study](docs/EXERCISES.md) with custom rhythms, saved chords or a TAB passage.

1. **Plug in your guitar** (USB audio interface, amp modeler, or mic) and pick your device in **Settings → Audio Interface** (6-, 7-, and 8-string tunings supported).
2. **Build a routine** in **Practice → Builder**, run sessions from **Today**, and track streaks and BPM progress in **Statistics**.
3. **Practice tabs & tone** in **Tabs** (loop sections at `25%–150%`, export vector PDFs) or jam live through Neural Amp Modeler + cab IRs + pedals in **Rig Builder → Play Live** *(Desktop)*.
4. **Back up or sync anytime** in **Settings** via 1-click JSON export/import. All data stays on your device.

---

## Optional Local Features

Core practice tools, tabs, Rig Builder, and live audio work immediately with **zero extra installs** (no Ollama, Python, or FFmpeg setup required).

### Songs Studio (Stem Separation, Synced Tabs & Video Recording — Desktop)
Splits any audio/video song locally into Vocals, Drums, Bass, Guitar, Piano, and Other stems with automatic tempo/beat mapping, synced tabs with draggable loop regions, and zero-dropout play-along video recording.

- Open **Songs** and click **Install Extraction Engine** — downloads a self-contained Python 3.12 runtime and open-source stem/beat models automatically into your Desktop data folder.
- In **Synced Tabs**, choose **TAB**, **Staff** or **Both** beside the zoom controls. Each song remembers its view independently of the tab in **My Tabs**.
- **Linux GPU acceleration:** uses the pre-built SHA-256-verified CPU Studio Runtime Pack by default for fast setup. To install GPU-aware PyTorch wheels via `uv` instead, launch with `UV_TORCH_BACKEND=auto` (or e.g. `UV_TORCH_BACKEND=rocm7.2` / `cu130`) before setup; `cpu` keeps the pre-built pack.

### Scanned PDF Tab Import *(Optional)*
Tab imports check PDF tuning and string count locally. Review the suggested tuning or choose your own. Guitar Pro, MusicXML and supported vector or text PDFs work offline.

For scans and images, enter a Gemini key or, on desktop, an OpenAI key under **Settings → AI tab import**. Keys last for the session. Older backups may still contain a Gemini key. Imports send score images to the selected provider and can incur API charges. Automatic header reading is opt-in and sends the header and first staff when you select a scan. Select **Offline only** before picking a file to keep it local.

---

## Contributing

Interested in fixing bugs, improving DSP/audio accuracy, or adding features? Read **[CONTRIBUTING.md](CONTRIBUTING.md)** for the architecture overview, local dev setup, and testing checklist.
