# HeartMuLa Web UI

A local-first Studio, Gallery, playlist, setup, model, job, and preferences interface for HeartMuLa. It implements the experience and interaction model specified in [PRD.md](PRD.md) and [ARCHITECT.md](ARCHITECT.md).

## Install

```powershell
npm install
```

## Run the full local web app

The browser UI can run every implemented setup and generation operation without the Tauri executable. Start the Vite UI and the loopback web host together:

```powershell
npm run web
```

Open `http://localhost:4173`. Keep the terminal open while using repository detection, environment management, model downloads, generation, native path pickers, or local audio playback.

For a production build served by the local web host:

```powershell
npm run web:build
npm run web:start
```

Open `http://127.0.0.1:4174`. Web mode requires Node.js plus the tools selected by the user (`git`, Python 3.10, and optionally `uv` or Conda), but it does not require Rust, Tauri, WebView2 packaging, or the desktop executable.

Run the loopback API, security, media, Gallery, and command-contract tests with:

```powershell
npm run web:test
```

## Run the UI-only preview

```powershell
npm run dev
```

Open `http://localhost:4173`. When the loopback web host is not running, the UI remains a safe preview: local-runtime controls show an offline state and do not simulate repository setup, environment changes, downloads, or generation.

Build or preview the frontend-only production bundle with:

```powershell
npm run build
npm run preview
```

The frontend bundle is written to `dist/`.

## Run as the desktop app

The desktop host uses Tauri v2. On Windows, install the Rust toolchain and Visual Studio Build Tools with the Desktop development with C++ workload once. Then start the native app with:

```powershell
npm run tauri:dev
```

The Windows wrapper automatically loads the Visual C++ build environment and adds the Cargo toolchain directory to the process path before calling Tauri.

Build an optimized desktop executable with:

```powershell
npm run tauri:build
```

The Windows executable is written to `src-tauri/target/release/heartmula-webui.exe`. Installer bundling is currently disabled, so this command produces the standalone executable rather than an MSI or setup package.

## Included product surface

- A focused music-generation Studio with lyrics, tags, advanced sampling controls, job progress, and a persistent player surface.
- A searchable Gallery, favorites, metadata, generated-track provenance, and playlist management.
- Guided repository/environment/install/model setup for a cloned or attached source, plus `uv`, Conda, and `.venv` choices.
- Local-host Settings for selecting an existing `heartlib` checkout, probing its repository and checkpoint layout, creating a managed environment, attaching an existing environment by name or path, and choosing from environments discovered on the computer.
- A model manager and capability disclosure that distinguishes available HeartMuLa flows from planned or unavailable upstream features.
- Persisted appearance, Catppuccin Latte/Frappé/Macchiato/Mocha, Absolutely Light/Dark, Custom Studio themes, font selection, interface size, reduced motion, and Gallery location.
- Locally bundled FiraCode Nerd Font assets under `public/fonts`.

## Routes and clean workspace

Each module has a browser route: `/studio`, `/gallery`, `/playlists`, `/jobs`, `/setup`, `/models`, and `/settings`.

The app now starts with an empty Gallery, playlist library, job queue, lyric draft, and unconfigured local runtime. This first-launch reset is versioned, so your own practice data persists normally after you begin using the app.

## Local runtime boundaries

The frontend uses the same typed operations through either Tauri IPC or the local web host. In Settings, users can point the app at an existing local `heartlib` checkout and validate its repository and model layout. They can also create a managed `uv`, Conda, or `.venv` environment; enter an existing environment name or path; or select a compatible environment discovered by the host.

The native host can clone or validate the official `heartlib` checkout, resolve and verify the selected Python environment, install the editable package and Hugging Face downloader, fetch and validate the official generator, language-model, and codec checkpoint layout, and invoke the upstream music-generation example with structured lyrics, tags, and sampling values. Audio and an atomic `.heartmula.json` provenance sidecar are written to Gallery.

Both hosts use executable-plus-argument arrays and expose only named operations; neither exposes a general shell to the frontend. The web host binds only to `127.0.0.1`, validates local origins and request shapes, restricts file serving to signed audio URLs, and is not a LAN or cloud service. HeartMuLa documents Python 3.10, editable installation, its checkpoint layout, and the corresponding generation arguments in its official repository. [HeartMuLa heartlib README](https://github.com/HeartMuLa/heartlib/blob/main/README.md)
