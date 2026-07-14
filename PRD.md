# HeartMuLa WebUI — Product Requirements Document

| Field | Value |
| --- | --- |
| Product | HeartMuLa WebUI (working name) |
| Document status | Implementation baseline |
| Version | 0.2 |
| Date | 2026-07-14 |
| Product posture | Local-first, dual-host Web UI |
| Upstream baseline | `HeartMuLa/heartlib` commit `3783bdb8441f2c298b1e64c8651173aac200361c` (2026-04-10) |
| Companion document | [ARCHITECT.md](./ARCHITECT.md) |

## 1. Executive summary

HeartMuLa WebUI makes the official HeartMuLa project usable by musicians, creators, and technically curious users without asking them to assemble command-line workflows. It covers every public, user-facing capability in the audited upstream repository: multilingual song generation conditioned on lyrics and comma-separated tags, the full published generation parameter set, model/device/memory configuration, checkpoint acquisition, and lyrics transcription.

The product also owns the surrounding experience that the model repository intentionally does not: cloning or attaching a local repository, creating an isolated Python environment with Conda, uv, or Python `venv`, one-click dependency installation, checkpoint management, queued jobs, diagnostics, and a durable `Gallery` with playlists and provenance.

This is a local-first product. Audio, lyrics, prompts, model weights, settings, and library metadata remain on the user's computer unless the user explicitly initiates a download or opens an external link. The UI can run inside the thin desktop shell or in a normal browser connected to the bundled loopback-only web host. The local host performs the privileged work that a browser sandbox cannot safely perform by itself.

## 2. Product promise

> From a clean computer to a generated, organized, replayable song through a guided and recoverable visual workflow.

The product should feel like a creative studio, not an installer wrapped around a terminal. Technical detail remains available, but progressive disclosure keeps it out of the main creative path.

## 3. Source-of-truth and scope contract

### 3.1 Audited upstream behavior

The scope below is based on the official [HeartMuLa repository](https://github.com/HeartMuLa/heartlib/tree/3783bdb8441f2c298b1e64c8651173aac200361c), its [README](https://github.com/HeartMuLa/heartlib/blob/3783bdb8441f2c298b1e64c8651173aac200361c/README.md), public examples, and exported Python package surface.

| Upstream capability | Upstream status at baseline | WebUI commitment |
| --- | --- | --- |
| Generate music from lyrics and tags | Shipped through `HeartMuLaGenPipeline` | MVP, first-class Studio workflow |
| Multilingual lyrics input | Shipped; upstream states broad multilingual coverage | MVP; Unicode-safe editor and metadata |
| Sampling controls: maximum duration, top-k, temperature, CFG scale | Shipped | MVP; Simple and Advanced controls |
| Model version selector | API accepts `3B` and `7B`; only 3B checkpoint is released | MVP; show installed/compatible versions, disable unavailable 7B with explanation |
| Separate HeartMuLa and HeartCodec devices | Shipped | MVP; automatic recommendation plus manual mapping |
| Separate model dtypes | Shipped | MVP Advanced controls with safe presets |
| Lazy loading for lower VRAM | Shipped | MVP; automatic recommendation and manual override |
| HeartCodec audio decoding | Shipped as generation's decoding stage | MVP transitively; diagnostics show the stage. No unsupported token-file UI in MVP |
| Lyrics transcription from audio | Shipped through `HeartTranscriptorPipeline` | MVP Transcription workspace |
| Hugging Face and ModelScope checkpoints | Documented download sources | MVP Model Manager |
| HeartCLAP audio-text retrieval | Described as a model-family member, but no source, public pipeline, or usage example exists in the audited repo | Capability-gated placeholder only; implement when upstream publishes a stable interface |
| Reference-audio conditioning | Explicitly raises `NotImplementedError` and is in upstream TODO | Do not expose as working; future capability gate |
| Fine-grained control and “hot song” generation | Upstream TODO | Future capability gate |
| Accelerated and streaming inference | Upstream TODO; README reports roughly real-time-factor 1 | Future capability gate; job progress is estimated, not audio streaming |
| HeartMuLa 7B checkpoint | Upstream TODO | Future capability gate |

“Includes all functions” means all supported public user workflows and published CLI parameters, not every internal neural-network helper class. Unsupported or undocumented internals must not be presented as stable product features.

### 3.2 Upstream defaults retained by the UI

| Setting | Product default | Notes |
| --- | --- | --- |
| Python | 3.10 | Recommended by upstream even though package metadata permits Python 3.9+ |
| Model | HeartMuLa OSS 3B, newest compatible installed checkpoint | The upstream recommended checkpoint at baseline is `HeartMuLa-oss-3B-happy-new-year` |
| Codec | `HeartCodec-oss-20260123` when available | Validate checkpoint layout before enabling generation |
| Maximum audio length | 240,000 ms | Four-minute example default; user-adjustable |
| Top-k | 50 | Advanced control |
| Temperature | 1.0 | Advanced control |
| CFG scale | 1.5 | Advanced control |
| HeartMuLa dtype | bfloat16 | Warn/fallback when the selected device does not support it |
| HeartCodec dtype | float32 | Upstream warns that bfloat16 may degrade audio quality |
| Devices | Automatic | Resolve to one GPU or separate GPUs; manual override is available |
| Lazy load | Automatic | Recommend on a single constrained GPU; off for split-device operation |
| Audio output | MP3 in `Gallery` | Unique filename plus metadata sidecar; gallery root is configurable |

## 4. Problem statement

The upstream project assumes comfort with Git, Python environments, editable installs, model hubs, checkpoint layouts, CUDA devices, dtypes, paths, and long-running command-line processes. Errors frequently appear only after a large download or model load. Generated files have weak naming and no library context. This creates four problems:

1. Setup failure is common and hard to diagnose.
2. Creative settings are mixed with infrastructure settings.
3. Long-running generation lacks durable queue and recovery semantics.
4. Outputs lose the lyrics, tags, model version, and sampling parameters needed to reproduce them.

## 5. Goals, non-goals, and success measures

### 5.1 Goals

- Guide a new user from no HeartMuLa checkout to a verified installation without manual command entry.
- Preserve complete upstream generation and transcription control without making the default experience intimidating.
- Make every generated track reproducible through stored provenance.
- Provide a fast, attractive music library with playlists and a persistent player.
- Detect failures early, explain them plainly, and preserve the underlying technical logs.
- Remain compatible with upstream changes through explicit adapter and capability versions.
- Treat accessibility, reduced motion, keyboard use, and legibility as core quality requirements.

### 5.2 Non-goals for MVP

- Training, fine-tuning, benchmark execution, or dataset management.
- Cloud accounts, hosted inference, social feeds, publishing, or collaboration.
- DAW-grade multitrack editing, mastering, source separation, or MIDI editing.
- Pretending that unreleased upstream capabilities work.
- Automatically executing arbitrary repository code without an explicit trust confirmation.
- Mobile generation. The library may become responsive, but local model setup and inference are desktop workflows.

### 5.3 Product success measures

All measures are computed locally unless users opt into anonymous telemetry in a future release.

| Measure | MVP target |
| --- | --- |
| First-run setup completion | At least 80% of users with supported hardware and network reach the verified state without opening a terminal |
| Time to actionable setup failure | Under 60 seconds for missing Git, Python/manager, unsupported GPU, unwritable path, or insufficient disk |
| Successful job recovery | A failed or cancelled job can be retried without re-entering inputs |
| Provenance coverage | 100% of WebUI-generated tracks have a sidecar and database record |
| Library responsiveness | First 1,000-track page visible in under 500 ms from warm local storage |
| UI responsiveness | User input remains responsive while installing, downloading, scanning, or generating |
| Accessibility | WCAG 2.2 AA for core workflows; full keyboard navigation and reduced-motion mode |

## 6. Users and jobs to be done

### 6.1 Creator

Wants to write lyrics, describe a style, generate variants, compare them, and group keepers into playlists. Does not want to understand CUDA or Python.

### 6.2 Power user

Wants explicit sampling controls, checkpoint choice, deterministic provenance where possible, device placement, dtypes, logs, and quick reruns.

### 6.3 Local-AI operator

Maintains multiple checkouts and environments, needs predictable setup, model-source choices, health checks, update safety, and repair actions.

### 6.4 Lyric editor or researcher

Imports an existing song, transcribes lyrics, corrects the result, exports text, and keeps it connected to the audio and model provenance.

## 7. Product principles

1. **Creative first:** infrastructure state is visible but does not dominate the Studio.
2. **Truthful capability UI:** unsupported upstream features are labeled “Not available in this HeartMuLa version,” never silently ignored.
3. **Safe automation:** show the plan, obtain trust once, execute typed commands, stream logs, and make repair/retry obvious.
4. **Local and recoverable:** durable jobs, atomic metadata writes, resumable downloads, and a rebuildable Gallery index.
5. **Progressive disclosure:** safe presets first; raw parameters and logs one layer deeper.
6. **Reproducibility:** every artifact records its source inputs, environment, upstream commit, checkpoints, settings, and app version.
7. **Motion with purpose:** animation communicates continuity and state; it never delays work or ignores reduced-motion preferences.

## 8. Supported product shape

### 8.1 Distribution

- Primary: local browser application started with its loopback-only Node host; no Tauri executable is required.
- Alternative: signed desktop application using the same web frontend and typed operations through Tauri.
- Initial platform priority: Windows 11, then Linux, then macOS subject to upstream/PyTorch compatibility.
- Generation requires a runtime validated against HeartMuLa. NVIDIA CUDA is the supported MVP acceleration path. Other backends appear as experimental only after verified tests.

### 8.2 Core navigation

| Area | Purpose |
| --- | --- |
| Studio | Create songs from lyrics and tags |
| Transcribe | Import audio and run HeartTranscriptor |
| Gallery | Browse, search, organize, and manage tracks |
| Playlists | Manual and smart playlist management |
| Jobs | Queue, progress, logs, retry, cancel, and history |
| Models | Download, verify, activate, and remove checkpoints |
| Setup | Repository, environment, installation, and system health |
| Settings | Storage, appearance, themes, fonts, audio, privacy, and advanced defaults |

A persistent bottom player remains available across all areas.

## 9. Primary end-to-end workflows

### 9.1 First-run setup

1. Welcome explains local processing, storage footprint, hardware expectations, and network downloads.
2. System probe checks OS, architecture, GPU/driver, RAM, free disk, Git, Conda, uv, and suitable Python interpreters.
3. User chooses **Clone official repository** or **Use existing folder**.
4. Clone flow defaults to the official URL and lets the user select destination, branch/tag/commit, and shallow/full clone. Existing-folder flow validates `.git`, `pyproject.toml`, package identity, remote, and commit.
5. User chooses environment provider: Conda, uv, or Python `venv`. Unavailable providers show an install/help action, not a dead control.
6. Product proposes Python 3.10, an environment location, compute profile, and estimated space.
7. Review shows every executable, argument, target folder, and network source. User confirms that the repository is trusted.
8. One-click install creates the environment, installs the upstream package and WebUI worker dependencies, verifies imports, and records a reproducible environment snapshot.
9. Model Manager offers Hugging Face or ModelScope, calculates required space, downloads with resume, and validates the expected checkpoint tree.
10. A smoke test imports `heartlib`, probes the selected devices/dtypes, loads lightweight metadata, and optionally runs a user-initiated short generation test.
11. The profile becomes **Ready**. Partial progress is durable and setup can resume after restart.

### 9.2 Generate a song

1. User opens Studio and selects or creates a project draft.
2. User enters structured lyrics. One-click section chips insert `[Intro]`, `[Verse]`, `[Prechorus]`, `[Chorus]`, `[Bridge]`, and `[Outro]` without constraining free-form text.
3. User adds tags as token chips. The serialized upstream value is lowercase and comma-separated with no spaces; the original display casing is retained in metadata.
4. User chooses duration and a safe quality preset or opens Advanced for every upstream parameter.
5. Preflight validates readiness, checkpoint layout, estimated disk/VRAM, devices, dtype support, and output path.
6. **Generate** creates an immutable job snapshot and a draft track record. The user can keep editing; the queued job does not change.
7. Progress distinguishes queue, model load, token generation, codec decode, write, waveform analysis, and index stages. Estimates are labeled estimates because upstream does not stream structured progress.
8. On success, the track appears in Gallery, starts playing only if the user's preference allows it, and offers Favorite, Add to playlist, Make variation, Reveal, and Export.

### 9.3 Transcribe lyrics

1. User drops or selects supported audio.
2. UI explains that upstream HeartTranscriptor is trained on separated vocal tracks and may perform better on vocals-only audio.
3. User selects the transcription checkpoint and optional advanced Whisper parameters. MVP does not silently add source separation.
4. The queued job produces editable text and, where the runtime returns them, segment timestamps.
5. User saves the transcript beside the track, exports `.txt` or timestamp-capable formats when timestamps exist, or sends the text to Studio.

### 9.4 Organize the Gallery

1. Gallery indexes the configured root, defaulting to a folder named `Gallery`.
2. Grid, list, and compact views share search and filters for title, date, duration, tag, favorite, model, job state, and playlist.
3. The user creates, renames, reorders, duplicates, and deletes playlists; tracks may belong to multiple playlists.
4. Deleting a track defaults to moving managed files to an application trash area. Permanent deletion requires confirmation and names every affected file.
5. Moving the Gallery root offers **move managed files**, **use existing files in new root**, or **change for future outputs only**. It never performs an ambiguous bulk move.

## 10. Functional requirements

Priority definitions: P0 is required for the first usable release; P1 follows after MVP stability; P2 is an extension.

### 10.1 Repository and profile management

| ID | Pri | Requirement and acceptance |
| --- | --- | --- |
| SET-01 | P0 | Clone the official upstream URL into a user-selected empty folder. Progress, bytes, current phase, and complete logs are visible; cancellation leaves a clearly labeled partial folder with retry or remove options. |
| SET-02 | P0 | Attach an existing local checkout. Validation reports repository identity, remote URL, current branch/commit, dirty state, required files, and compatibility result without changing the checkout. |
| SET-03 | P0 | Support multiple named setup profiles. Exactly one profile is active for a job snapshot; changing the active profile does not mutate queued or historical jobs. |
| SET-04 | P0 | Check for upstream changes without modifying files. Pull/update requires confirmation; dirty worktrees are never auto-stashed, reset, or overwritten. |
| SET-05 | P0 | Pin and record a commit. Compatibility is `verified`, `compatible-unknown`, or `unsupported`; unknown versions require a warning, not an unconditional block. |
| SET-06 | P1 | Allow advanced users to attach a compatible fork after a high-visibility trust warning and adapter validation. |

### 10.2 Environment and installation

| ID | Pri | Requirement and acceptance |
| --- | --- | --- |
| ENV-01 | P0 | Detect Conda, uv, and system Python candidates with path and version. Never rely on shell activation to find the environment interpreter. |
| ENV-02 | P0 | Create an isolated environment via Conda prefix, uv virtual environment, or `python -m venv`; default Python is 3.10. Existing non-empty targets require a different path or explicit attach flow. |
| ENV-03 | P0 | One-click install uses the exact environment interpreter, installs `heartlib` from the selected checkout, installs the versioned WebUI worker, and streams structured and raw logs. |
| ENV-04 | P0 | Before executing repository build/install code, show origin, commit, path, commands, network indexes, and a one-time trust acknowledgement for that exact source identity. |
| ENV-05 | P0 | Installation is resumable by step and idempotent where tools permit. A failed step exposes Retry, Copy error, Open log, and Repair environment. |
| ENV-06 | P0 | Verification checks Python version, imports, package path, Torch version/backend, visible devices, dtype support, `soundfile`/audio write, and upstream checkpoint structure. |
| ENV-07 | P0 | Store a redacted diagnostic manifest and environment freeze after success. Tokens, credentials, and unrelated environment variables are excluded. |
| ENV-08 | P1 | Export/import a setup recipe without machine-specific secrets or absolute paths unless explicitly included. |

### 10.3 Checkpoint management

| ID | Pri | Requirement and acceptance |
| --- | --- | --- |
| MOD-01 | P0 | Download official generation, codec, and transcription checkpoints from user-selected Hugging Face or ModelScope sources. Display license/source links, expected size when known, destination, free space, progress, speed, and ETA. |
| MOD-02 | P0 | Resume interrupted downloads when the provider supports it. A partial checkpoint is never marked Ready. |
| MOD-03 | P0 | Validate the expected generation layout: `HeartMuLa-oss-3B/`, `HeartCodec-oss/`, `gen_config.json`, and `tokenizer.json`; validate `HeartTranscriptor-oss/` separately. |
| MOD-04 | P0 | Detect local checkpoint folders and record source, revision if discoverable, size, last validation, and compatibility. |
| MOD-05 | P0 | Only enable versions actually installed and compatible. Unreleased 7B and other missing capabilities are disabled with an upstream-status explanation. |
| MOD-06 | P1 | Verify provider-supplied checksums or file metadata where available and offer safe removal of only app-managed model folders. |

### 10.4 Studio and generation

| ID | Pri | Requirement and acceptance |
| --- | --- | --- |
| GEN-01 | P0 | Accept inline Unicode lyrics or a user-selected UTF-8 text file; preserve the exact user input in provenance even though the upstream adapter normalizes for inference. |
| GEN-02 | P0 | Provide structured section helpers without rejecting free-form upstream-compatible lyrics. Empty lyrics require explicit confirmation rather than being silently treated as instrumental support. |
| GEN-03 | P0 | Provide a searchable tag-chip editor and raw mode. Serialization follows upstream comma-without-spaces guidance and shows the exact serialized value. |
| GEN-04 | P0 | Expose maximum audio length, top-k, temperature, CFG scale, model version, HeartMuLa device/dtype, HeartCodec device/dtype, and lazy loading. Validate ranges in the UI and worker. |
| GEN-05 | P0 | Offer Auto, Low VRAM, Balanced, and Multi-GPU presets. Any preset resolves to visible raw values before enqueue. |
| GEN-06 | P0 | Every click on Generate creates an immutable job request with inputs and resolved parameters. Duplicate clicks are debounced, but intentional variants are permitted. |
| GEN-07 | P0 | Generate a collision-safe filename in the configured Gallery and write audio, sidecar metadata, and database state atomically. Existing user files are never overwritten. |
| GEN-08 | P0 | Store app version, adapter version, upstream remote/commit/dirty marker, environment identity, model/checkpoint identity, parameters, normalized inputs, original inputs, timestamps, duration, file hash, and terminal outcome. |
| GEN-09 | P0 | Reject reference audio at the adapter boundary with a clear `CAPABILITY_NOT_AVAILABLE` result until upstream support is detected. Never discard it silently. |
| GEN-10 | P1 | Make variation clones all inputs into a new editable draft and clearly identifies changed parameters. |

### 10.5 Transcription

| ID | Pri | Requirement and acceptance |
| --- | --- | --- |
| TRN-01 | P0 | Accept a supported local audio path through drag/drop or file dialog, validate readability, and preserve the original file. |
| TRN-02 | P0 | Run the official HeartTranscriptor pipeline with the upstream example defaults, while exposing the model device/dtype and advanced inference options in a collapsible panel. |
| TRN-03 | P0 | Warn that vocals-only input is recommended. Direct mixed-track transcription remains allowed. |
| TRN-04 | P0 | Present editable transcript text, raw result, provenance, and copy/save/export actions. Link transcripts to Gallery tracks when applicable. |
| TRN-05 | P1 | Add optional source separation only as a separately installed, clearly labeled non-upstream extension with its own license and compute requirements. |

### 10.6 Jobs and resource management

| ID | Pri | Requirement and acceptance |
| --- | --- | --- |
| JOB-01 | P0 | Durable states are `queued`, `preflight`, `starting`, `loading`, `running`, `decoding`, `finalizing`, `succeeded`, `failed`, `cancelled`, and `interrupted`. Restart converts orphaned active jobs to `interrupted` and offers Retry. |
| JOB-02 | P0 | Default to one GPU-heavy job at a time per environment/device set. Lightweight scans/downloads may run concurrently without starving the UI. |
| JOB-03 | P0 | Show stage, elapsed time, estimated progress/ETA when defensible, device utilization when available, and a live redacted log. Estimated values are visually distinguished from measured values. |
| JOB-04 | P0 | Cancel sends a graceful request, then escalates to terminating only the tracked worker process tree after a timeout. Partial outputs are quarantined and never indexed as successful tracks. |
| JOB-05 | P0 | Retry uses the original immutable snapshot by default. “Edit and retry” creates a new draft and preserves lineage. |
| JOB-06 | P1 | Reordering and priority changes are supported for queued jobs; a running inference is not preempted. |

### 10.7 Gallery, playlists, and player

| ID | Pri | Requirement and acceptance |
| --- | --- | --- |
| GAL-01 | P0 | Default output root is `<user-selected base>/Gallery` or an application-data `Gallery` chosen during onboarding. Settings can change it at any time. |
| GAL-02 | P0 | Index managed audio and sidecars into SQLite. Missing database state can be rebuilt from sidecars; missing files are marked unavailable rather than immediately deleted from history. |
| GAL-03 | P0 | Grid/list views support paging or virtualization, search, sort, filters, multi-select, Favorite, editable title, custom tags, and reveal-in-file-manager. |
| GAL-04 | P0 | Manual playlists support create, rename, description, cover/accent, add/remove multiple tracks, drag reorder, duplicate, and safe delete. Deleting a playlist never deletes tracks. |
| GAL-05 | P0 | A persistent player supports play/pause, seek, previous/next, queue, shuffle, repeat off/all/one, volume, mute, waveform/progress, and media-key integration where the OS permits. |
| GAL-06 | P0 | Track detail shows lyrics, generation tags and parameters, transcript, lineage, technical file details, and actions to make a variation or restore inputs to Studio. |
| GAL-07 | P0 | Managed track deletion defaults to app trash with restore. Permanent deletion names audio, sidecar, waveform cache, and DB effects before confirmation. External files are unlinked by default. |
| GAL-08 | P1 | Smart playlists use saved local filters such as Favorites, Recently generated, model, language, tags, duration, or rating. |
| GAL-09 | P1 | Export audio alone or as a bundle containing audio, lyrics, transcript, cover, and provenance JSON. |

### 10.8 Appearance, themes, and fonts

| ID | Pri | Requirement and acceptance |
| --- | --- | --- |
| APP-01 | P0 | Appearance is Light, Dark, or System. System reacts to OS changes without reload. Users select a light-theme mapping and dark-theme mapping independently. |
| APP-02 | P0 | Built-ins include Catppuccin Latte for light; Catppuccin Frappé, Macchiato, and Mocha for dark; and an “Absolutely” warm Claude-inspired light/dark pair. The product does not imply affiliation with Anthropic. |
| APP-03 | P0 | Theme changes preview instantly and can be applied, cancelled, or reset. They affect all app surfaces including charts, waveforms, syntax/editor states, focus rings, toasts, and native title treatment where possible. |
| APP-04 | P0 | Theme Studio can duplicate a built-in, name a custom theme, edit semantic color/elevation/radius/motion tokens, preview representative components, check contrast, save, reset, import, and export versioned JSON. Built-ins are immutable. |
| APP-05 | P0 | Raw arbitrary CSS and JavaScript are not accepted as theme extensions. Invalid, unknown, or low-contrast tokens produce actionable validation and never make Settings inaccessible. |
| APP-06 | P0 | Bundle FiraCode Nerd Font files in the project and make that family the default. Include the applicable font and glyph licenses/attributions in distribution. |
| APP-07 | P0 | Settings supports packaged fonts, discovered system fonts where the platform API permits, and user-imported `.woff2`, `.ttf`, or `.otf` files. Imported files are copied into app-managed storage only after validation. |
| APP-08 | P0 | Global font size defaults to 14 px and is adjustable from 12–22 px with immediate preview. Editor and player metadata may have independent accessible scale overrides in P1. |
| APP-09 | P0 | Follow OS reduced-motion by default and provide On/Off/System. Reduced motion removes parallax, blur travel, spring overshoot, waveform flourish, and nonessential crossfades while retaining state feedback. |

### 10.9 Diagnostics, privacy, and help

| ID | Pri | Requirement and acceptance |
| --- | --- | --- |
| DIA-01 | P0 | Health page reports repository, environment, model, device, Gallery, worker, and audio subsystem status with specific repair actions. |
| DIA-02 | P0 | Export a support bundle only after preview. It contains app logs, redacted manifests, and recent errors; excludes audio, lyrics, prompts, tokens, credentials, and full home paths by default. |
| DIA-03 | P0 | No telemetry or cloud upload is enabled by default. Provider logins are optional and credentials use the OS credential store. |
| DIA-04 | P0 | In-product upstream capability notes link to official sources and show the active compatibility baseline. |

## 11. Information and interaction design

### 11.1 Layout

- Collapsible left rail: product mark, primary workspaces, active profile readiness, and Settings.
- Top context bar: page title, active draft/profile, global search, queue indicator, and diagnostics status.
- Main canvas: responsive two- or three-pane layout with inspector panels that remember width.
- Bottom player: persistent, compact by default, expandable to Now Playing.
- Job drawer: non-modal live progress; full history lives in Jobs.

At widths below 900 px, inspectors become drawers and the player collapses. Setup and generation are not optimized for phone-sized screens in MVP.

### 11.2 Visual language

- Calm dark surfaces, warm light surfaces, restrained glass, and audio-reactive accent gradients.
- Layering comes from semantic elevation and soft border contrast, not excessive shadows.
- Waveform, spectrum-inspired ornaments, and subtle noise texture establish a music identity without reducing text contrast.
- Large creative inputs and track art receive visual emphasis; infrastructure uses compact, precise cards.
- Icons supplement labels and never carry critical meaning alone.

### 11.3 Motion system

| Motion | Normal behavior | Reduced motion |
| --- | --- | --- |
| Hover/focus | 100–140 ms color/elevation transition | Instant color/focus change |
| Panel/drawer | 180–240 ms decelerating slide/fade | Short opacity change or instant |
| Page continuity | Shared-element or 180 ms crossfade for track/draft context | Instant replacement |
| Queue state | Small directional progress transition | Static state icon/text |
| Generation ambience | Low-frequency gradient drift; never tied to fake progress | Disabled |
| Player waveform | Smooth playhead and measured audio response | Discrete playhead updates |

No essential interaction waits for animation completion. Animations must remain smooth during background model activity because inference runs outside the UI process.

### 11.4 Accessibility

- WCAG 2.2 AA contrast for text, controls, states, focus indicators, and charts.
- Keyboard access to all core actions; logical focus restoration after dialogs and route changes.
- Screen-reader labels for waveform controls, job stages, tag chips, playlists, and validation.
- Never use color alone for readiness, failure, selection, or progress.
- Font scaling must not clip controls at 200% page zoom or the 22 px app setting.
- Respect OS reduced motion, high contrast where feasible, and media preferences.
- Destructive actions have explicit verbs and affected-item counts.

## 12. Naming and content guidelines

- Use “lyrics” for user input and “transcript” for transcription output.
- Use “tags” in the Studio because that is upstream terminology; helper text may call them style descriptors.
- Distinguish **repository**, **environment**, **model/checkpoint**, and **profile**. Never call all four “installation.”
- Pair plain-language errors with technical details: “The codec checkpoint is missing” followed by expected and observed paths.
- Label simulated or inferred progress as “Estimated.”
- Use “Absolutely” exactly as the in-product theme name and “Claude-inspired” only in descriptive/help text.

## 13. Storage and portability behavior

- Settings and database live in the platform application-data directory.
- The default managed output folder is named `Gallery`.
- Each generated audio file has a same-basename `.heartmula.json` sidecar written atomically.
- Waveforms, thumbnails, and temporary downloads live in disposable caches, not beside user audio.
- Drafts and job snapshots are durable and independent of whether the UI is open.
- Gallery relocation is a guided operation with a preflight, explicit strategy, progress, validation, and recovery report.
- Paths are displayed in the user's native style and stored canonically without assuming case sensitivity.

## 14. Reliability and performance requirements

| Area | Requirement |
| --- | --- |
| UI isolation | Clone, install, download, scan, model load, inference, decode, and waveform analysis never run on the UI thread |
| Crash recovery | Durable state is committed before a worker starts; orphaned work is marked interrupted on next launch |
| Writes | Audio is written to a temporary filename, flushed, validated, then atomically renamed where the filesystem permits |
| Queue | At-most-one active execution per job ID; retries create a new attempt record |
| Library | Virtualized rendering; incremental filesystem scan; no full audio decoding for list display |
| Player | Playback controls respond in under 100 ms when audio is local and readable |
| Setup logs | Last 10 MB per operation retained by default with rotation; full export is opt-in |
| Disk | Preflight reserves headroom and fails before large downloads/writes when space is insufficient |
| Sleep/restart | Product prevents accidental sleep only during configured critical finalization; otherwise records interruption safely |

Generation duration is model- and hardware-bound and is not given an artificial SLA. The product measures actual stage times and builds local estimates only after sufficient history.

## 15. Error and edge-case policy

| Scenario | Required behavior |
| --- | --- |
| Clone destination exists | Offer attach only if it validates; otherwise require a new/empty destination |
| Attached repo is dirty | Show dirty marker; no automatic reset, stash, clean, or pull |
| Environment manager disappears | Mark profile Degraded and offer locate/recreate; never guess another interpreter |
| Install partially succeeds | Preserve log and completed steps; verification determines repair plan |
| Checkpoint tree is incomplete | Quarantine status as Incomplete; resume or locate missing files |
| CUDA OOM | Keep job inputs, explain Low VRAM/lazy-load and device options, offer Edit and retry |
| Gallery root is offline | Preserve database records, disable new output, and offer Locate/Change root |
| Filename collision | Generate a new suffix; never overwrite |
| App exits during generation | Confirm; graceful cancel if requested. Unexpected exit becomes Interrupted |
| Worker loses contact | Stop accepting new work, preserve logs, terminate only the tracked process if safe, and mark attempt failed/interrupted |
| Theme becomes invalid | Fall back to last-known-good built-in theme and keep the invalid draft editable |
| Imported font fails | Reject the copy, retain prior font, and identify the invalid/unsupported file |

## 16. Security and trust requirements

- Treat every selected or cloned repository as executable untrusted code until the user confirms its origin and exact revision.
- Never construct shell command strings from user input; invoke known executables with argument arrays.
- Restrict frontend privileges to narrow typed commands and user-approved filesystem scopes.
- Canonicalize and validate repository, environment, checkpoint, Gallery, import, export, and trash paths, including symlink/reparse-point behavior.
- Bind any worker endpoint to loopback only, use a high-entropy per-launch token, validate origins, and never persist the token in logs.
- Store Hugging Face/ModelScope credentials only through the OS credential facility; also support unauthenticated public downloads.
- Redact URL credentials, tokens, home-directory prefixes, and sensitive environment variables from logs and exports.
- Show file counts and resolved targets before recursive move, delete, or cleanup.
- Use a restrictive Content Security Policy; do not execute remote scripts, theme code, lyrics, tags, or metadata.
- Ship third-party notices for HeartMuLa/Apache-2.0, fonts/glyphs, frontend components, and bundled native libraries.

## 17. Delivery plan

### Phase 0 — Foundation and compatibility harness

- Tauri shell, React design system, typed command boundary, local settings, SQLite migrations.
- Upstream adapter pinned to the audited commit with contract fixtures.
- System probe, profile model, fake runner, job state machine, and security baseline.
- Theme token engine with all built-in themes and packaged FiraCode Nerd Font.

### Phase 1 — Setup MVP

- Clone/attach, Conda/uv/venv adapters, trust review, one-click install, verification, model downloads, health page, logs, resume/repair.

### Phase 2 — Creative MVP

- Studio, every upstream generation parameter, generation worker, durable jobs, progress stages, Gallery root, metadata sidecars, player, and core track detail.

### Phase 3 — Library MVP and release

- Transcription, playlists, search/filter, trash/restore, variations, support bundle, accessibility audit, Windows GPU matrix, signed installer.

### Phase 4 — Post-MVP

- Linux/macOS validation, smart playlists, export bundles, optional source separation, richer theme/font tooling, and optional authenticated remote companion access.
- Integrate HeartCLAP, reference audio, streaming, fine-grained control, hot-song generation, or 7B only after upstream ships a stable, testable interface/checkpoint and the capability contract passes.

## 18. MVP release acceptance

The release candidate is acceptable only when all of the following pass on at least two supported Windows/NVIDIA hardware profiles:

1. A clean user can clone the official repository, create each supported environment type, install, download models from either provider, and reach Ready.
2. An attached valid checkout reaches Ready without being modified during inspection.
3. Generation with default parameters creates playable audio in `Gallery`, a valid sidecar, a complete database record, and visible provenance.
4. Every published upstream generation parameter can be changed, survives the job snapshot, and reaches the adapter with the resolved value.
5. Lazy-load and split-device modes are represented correctly; incompatible combinations are rejected before worker start.
6. HeartTranscriptor can process a selected audio file and save an editable linked transcript.
7. Restart during setup/download/job/library scan recovers to a truthful, actionable state.
8. Playlists and the persistent player work across navigation and app restart.
9. Appearance Light/Dark/System, all requested built-ins, custom theme creation, FiraCode Nerd Font, imported fonts, and font sizing work without inaccessible states.
10. Keyboard-only, screen-reader smoke, reduced-motion, contrast, and 200% zoom checks pass for onboarding, Studio, Jobs, Gallery, player, and Settings.
11. The app never exposes reference-audio or 7B controls as usable against the audited upstream baseline.
12. Security review confirms command allowlisting, path validation, least-privilege capabilities, loopback protection, log redaction, and trust confirmation.

## 19. Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Upstream API changes without releases | Broken setup/inference | Commit-aware compatibility registry, adapter contract tests, unknown-version warning, pinned known-good profile |
| Large models and dependency downloads | Abandonment and disk failure | Upfront estimates, resumable transfers, explicit destinations, disk headroom, provider choice |
| PyTorch/CUDA matrix complexity | Install or runtime failures | System probe, maintained compute profiles, verification smoke tests, precise diagnostics |
| Arbitrary repo install executes code | Local compromise | Official default, source/commit trust gate, typed commands, warning for forks, no silent execution |
| GPU OOM or worker crash | Lost time | Preflight recommendations, lazy-load preset, durable inputs, process isolation, retry lineage |
| Gallery DB/file drift | Missing or stale library | Sidecar source of truth, incremental reconciliation, missing state, rebuild tool |
| Fancy visuals hurt performance/accessibility | Poor creative experience | GPU-light CSS/canvas effects, performance budget, reduced motion, no animation dependency |
| Theme extensions create unreadable UI | Settings lockout | Semantic tokens, contrast validator, last-known-good fallback, no arbitrary CSS/JS |
| “Claude-inspired” theme confusion | Trademark/affiliation concern | Use “Absolutely” product name, describe inspiration without logos or affiliation claims |

## 20. Decisions and open questions

### Decisions made in this PRD

- The product remains local-host-first because process and filesystem control are essential; either the loopback web host or Tauri supplies that boundary.
- “All functions” is anchored to public user-facing upstream APIs at a recorded commit.
- Unreleased upstream functions use disabled capability gates, not speculative controls.
- The default Gallery is managed but remains normal user-readable audio plus JSON sidecars.
- Appearance and palette are separate: System can map to one light and one dark theme.
- Custom themes use safe semantic tokens; arbitrary CSS/JavaScript is out of scope.
- Telemetry is off by default.

### Questions to validate during implementation discovery

- Final product name, icon, and whether the HeartMuLa name/logo can be used under the desired distribution identity.
- Minimum supported NVIDIA driver/CUDA combinations after a real hardware matrix is tested.
- Default model download root: shared application data or per-profile repository folder.
- Whether to bundle a portable uv binary, or only detect/install it through an explicit user action.
- Whether short smoke-test generation should be offered by default given its time and GPU cost.
- Whether the Absolutely theme should ship both light and dark variants or only a warm light variant; this PRD recommends both for coherent System behavior.

## 21. Glossary

| Term | Meaning |
| --- | --- |
| Adapter | Versioned WebUI code translating stable product requests into a specific upstream API |
| Checkpoint | Downloaded model weights and configuration files |
| Environment | Isolated Python interpreter and packages created by Conda, uv, or `venv` |
| Gallery | Configurable managed output root plus indexed library experience |
| Profile | A repository, environment, model set, compute defaults, compatibility state, and Gallery association |
| Sidecar | Same-basename `.heartmula.json` file containing portable track provenance |
| Upstream | The official `HeartMuLa/heartlib` repository and official model artifacts |

## 22. References

- [Official HeartMuLa repository at the audited commit](https://github.com/HeartMuLa/heartlib/tree/3783bdb8441f2c298b1e64c8651173aac200361c)
- [Official HeartMuLa README](https://github.com/HeartMuLa/heartlib/blob/3783bdb8441f2c298b1e64c8651173aac200361c/README.md)
- [Official music-generation example](https://github.com/HeartMuLa/heartlib/blob/3783bdb8441f2c298b1e64c8651173aac200361c/examples/run_music_generation.py)
- [Official lyrics-transcription example](https://github.com/HeartMuLa/heartlib/blob/3783bdb8441f2c298b1e64c8651173aac200361c/examples/run_lyrics_transcription.py)
- [HeartMuLa paper](https://arxiv.org/abs/2601.10547)
- [Catppuccin palette project](https://catppuccin.com/)
- [Nerd Fonts project and licensing information](https://github.com/ryanoasis/nerd-fonts)
