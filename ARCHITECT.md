# HeartMuLa WebUI — Architecture

| Field | Value |
| --- | --- |
| Architecture status | Implemented dual-host baseline |
| Version | 0.2 |
| Date | 2026-07-14 |
| Product requirements | [PRD.md](./PRD.md) |
| Upstream compatibility baseline | `HeartMuLa/heartlib@3783bdb8441f2c298b1e64c8651173aac200361c` |

## 1. Architecture summary

HeartMuLa WebUI is a local-first application built from one React/TypeScript frontend with two interchangeable privileged transports: Tauri v2 with its Rust control plane, or a loopback-only Node web host. Both invoke Python from the selected HeartMuLa environment and expose the same narrow application operations.

This split is deliberate:

- The web frontend owns rendering, interaction, editor state, theming, accessibility, and the player.
- The Rust control plane owns privileged host operations: file dialogs, canonical path authorization, Git, environment creation, dependency installation, model downloads, durable job scheduling, SQLite, process supervision, and safe OS integration.
- The Node web host supplies the implemented browser-mode operations over same-origin HTTP on `127.0.0.1`; it is a local control plane, not a remote service or a relaxation of the browser sandbox.
- The Python worker owns the version-specific `heartlib` adapter and all model execution. A worker failure or CUDA out-of-memory condition cannot take down the UI or corrupt the scheduler.
- The Gallery stores ordinary audio and portable provenance sidecars. SQLite is the fast index and operational database, not the only copy of track metadata.

The frontend never receives a general shell or unrestricted filesystem capability. It calls a small typed application API. Commands are built by the selected host as an executable plus an argument array.

### 1.1 Implemented local web mode

- `npm run web` starts Vite and the Node host for development; the UI uses Vite's same-origin `/api` proxy.
- `npm run web:build` followed by `npm run web:start` serves the production SPA and API from `http://127.0.0.1:4174`.
- Mutating endpoints validate method, content type, body size, host, origin, operation name, provider, and paths. There is no arbitrary command or arbitrary file-read endpoint.
- Generated audio uses host-issued signed URLs. Static SPA delivery is traversal-safe, and the API takes priority over history fallback.
- Tauri remains supported through the same frontend contract. Runtime health detection selects Tauri, local web, or offline preview without presenting unavailable actions as enabled.

## 2. Drivers and constraints

### 2.1 Architecture drivers

1. A browser alone cannot clone a repository, create Python environments, install packages, manage arbitrary folders, or supervise GPU child processes.
2. HeartMuLa is a Python/PyTorch library whose model process may consume most GPU memory, run for minutes, print unstructured progress, or exit abruptly.
3. Users can select repositories and paths, so build installation is a code-execution trust boundary.
4. Upstream has no semantic releases and currently exports a narrow public surface. Compatibility must be commit-aware and capability-driven.
5. Outputs must remain playable and portable even if the app database is deleted.
6. The UI must remain smooth and recoverable during long-running setup and inference.
7. Windows is the first supported production target, but path, process, environment, and data designs must remain cross-platform.

### 2.2 Upstream facts that shape the design

The audited package exports `HeartMuLaGenPipeline` and `HeartTranscriptorPipeline`. Music generation accepts lyrics and tags plus duration, top-k, temperature, CFG scale, version, separate model/codec devices, separate dtypes, and lazy loading. HeartCodec decodes generated tokens to 48 kHz audio inside the generation pipeline. The public transcription example uses a Whisper-based pipeline.

The audited generation implementation explicitly rejects reference audio. HeartCLAP has no code or pipeline in the repository. Streaming/acceleration, fine-grained control, hot-song generation, and the 7B release remain upstream TODOs. The architecture therefore uses feature capabilities, not hard-coded visible controls.

### 2.3 Quality attributes

| Attribute | Architectural response |
| --- | --- |
| Safety | Least-privilege frontend, typed IPC, command argument arrays, canonical paths, explicit repo trust, scoped deletion |
| Recoverability | SQLite transaction log, durable operations/jobs, staging files, attempt history, startup reconciliation |
| Compatibility | Versioned upstream adapters, commit registry, signature probes, capability flags, contract tests |
| Responsiveness | All blocking work outside the WebView/UI thread; paged/virtualized library; dedicated audio path |
| Reproducibility | Immutable job snapshots, environment/checkpoint identity, sidecars, attempt logs |
| Portability | Normal audio files, JSON sidecars, cross-platform path abstraction, manager adapters |
| Extensibility | Environment/provider/upstream/theme interfaces; schema versions and migrations |
| Privacy | Local data by default, no telemetry by default, secrets in OS credential storage, redacted support bundles |

## 3. Technology decisions

| Layer | Choice | Rationale |
| --- | --- | --- |
| Desktop shell | Tauri v2 | Web UI with native dialogs/process/storage support and an explicit frontend/core trust boundary |
| Local web host | Node.js loopback HTTP service | Runs the complete implemented workflow in a normal browser without building or launching Tauri |
| Frontend | React + TypeScript + Vite | Mature component model, strong typing, fast local development, easy test tooling |
| UI primitives | Accessible headless primitives plus project-owned components | Full theme control without reimplementing keyboard/focus behavior |
| Styling | CSS custom properties generated from semantic theme tokens; utility CSS may be used internally | Runtime theme switching, safe custom themes, consistent state styling |
| Motion | Motion library for state/layout transitions; CSS for simple transitions | Fluid interaction with a central reduced-motion policy |
| Client data | TanStack Query for server state; a small local store for ephemeral UI/player state | Clear separation of durable backend truth and view state |
| Control plane | Rust in Tauri commands/services | Safe process APIs, low overhead, strong typed boundary, native supervision |
| Operational store | SQLite in WAL mode with migrations | Durable local jobs and relational Gallery/playlist queries |
| Python worker | Versioned `heartmula_webui_worker` package in each selected environment | Runs beside the exact `heartlib` and Torch installation it adapts |
| Worker transport | Authenticated HTTP on a random loopback port, proxied by Rust | Cross-platform, inspectable, supports streaming events, no bearer token exposed to WebView |
| Audio metadata | SQLite index plus `.heartmula.json` sidecars | Fast queries and database reconstruction/portability |
| Package manager | pnpm workspace for frontend; Cargo workspace for Rust; locked Python worker build | Reproducible multi-language monorepo |

Library versions should be pinned in lockfiles at implementation time rather than copied into this document. Major upgrades require contract, accessibility, and packaging tests.

## 4. System context

```mermaid
flowchart LR
    U["Local user"] --> UI["React Web UI in Tauri WebView"]
    UI -->|"typed Tauri IPC"| CP["Rust control plane"]
    CP --> DB["SQLite"]
    CP --> FS["Authorized local folders"]
    CP --> PROC["Git / Conda / uv / Python / provider CLIs"]
    CP -->|"loopback + ephemeral bearer"| PY["Python model worker"]
    PY --> HL["Selected heartlib checkout + checkpoints"]
    PY --> GPU["Torch / CUDA devices"]
    CP --> OS["Dialogs / keychain / notifications / media integration"]
    PROC --> NET["GitHub / Hugging Face / ModelScope"]
    UI --> AUDIO["Web Audio player"]
    AUDIO -->|"scoped asset URL"| FS
```

### 4.1 Trust boundaries

1. **WebView to Rust:** all frontend input is untrusted and schema-validated. No generic `run(command)` API exists.
2. **Rust to selected repository:** installing a Python project can execute its build backend. The exact path, remote, commit, and plan require trust confirmation.
3. **Rust to worker:** the worker inherits model-level filesystem/GPU privileges but receives only resolved paths and requests. It binds to loopback with a per-launch secret.
4. **Application to model providers:** public download is preferred. Optional credentials are retrieved just-in-time from OS storage and never sent to the frontend/logs.
5. **Managed to external files:** Gallery-managed files may be moved/trashed; externally referenced files are read-only unless the user explicitly exports or permanently deletes them.

Tauri's security model explicitly separates WebView code from privileged core code and constrains frontend access with capabilities. The implementation must use that boundary rather than exposing the shell plugin broadly. See [Tauri security](https://v2.tauri.app/security/) and [capabilities](https://v2.tauri.app/security/capabilities/).

## 5. Runtime components

### 5.1 React frontend

Responsibilities:

- Routes, workspace layouts, responsive panes, keyboard commands, dialogs, toasts, and accessibility.
- Studio lyrics editor, tag editor, generation controls, draft autosave, and job enqueue intent.
- Setup wizard and operation log presentation.
- Jobs, Models, Gallery, playlists, track detail, theme/font Settings, and diagnostics.
- Persistent local audio player and media-session state.
- Rendering sanitized data returned by the Rust API; no direct process, database, or arbitrary filesystem access.

The frontend treats Rust as the source of truth for profiles, operations, jobs, tracks, playlists, settings, and capability status. Optimistic updates are limited to reversible presentation changes. Job enqueue, deletion, moves, setup, and model operations require confirmed backend results.

### 5.2 Rust control plane

Suggested internal crates/modules:

| Module | Responsibility |
| --- | --- |
| `app_api` | Tauri command DTOs, validation, error mapping, event publication |
| `profiles` | Repository/environment/model/compute configuration and readiness evaluation |
| `repo` | Git discovery, clone/attach/inspect/update plan, trust fingerprint |
| `env` | Environment-provider interface and Conda/uv/venv implementations |
| `installer` | Step plan, trusted execution, log capture, snapshots, verification |
| `models` | Provider strategies, downloads, resume, layout/hash verification |
| `scheduler` | Durable operations and job queue, resource locks, retries, cancellation |
| `workers` | Python worker launch, handshake, proxy, health, lifecycle, process-tree termination |
| `gallery` | Paths, atomic artifact commit, scan/reconcile, trash/restore, waveform tasks |
| `library` | Track/transcript/playlist query and mutation services |
| `settings` | Validated settings and platform integration |
| `themes` | Token schema, import/export, contrast checks, fallback |
| `security` | Canonical path grants, secrets, redaction, trust receipts, audit events |
| `diagnostics` | System probe, support-bundle manifest, local logs |

Long-running Tauri commands return an operation/job ID immediately. Progress is delivered through named application events. The database is updated before events are emitted so reconnecting clients can always re-query durable truth.

### 5.3 Python worker

The worker is installed as a versioned local wheel into the same environment as `heartlib`. It must not import `heartlib` in its bootstrap module before responding to a lightweight health check; this allows useful diagnostics even when the upstream import is broken.

Responsibilities:

- Report Python, worker, `heartlib`, Torch, CUDA, and device capability information.
- Load the matching upstream adapter selected by the compatibility handshake.
- Validate resolved generation/transcription requests again.
- Execute upstream model pipelines under `torch.no_grad()`/inference-safe contexts.
- Capture upstream stdout/stderr as structured redacted log events.
- Return stage events and artifact metadata; never write directly into the final Gallery filename.
- Release model resources on idle policy, profile switch, cancellation, or shutdown.

The worker process is supervised and disposable. One worker is active per profile at most in MVP. A worker may be reused across jobs to avoid repeated model load, but cancellation or health failure terminates and recreates it. The bearer token and port are passed through inherited handles/environment at launch, retained only in Rust memory, and redacted from the child environment dump.

### 5.4 Upstream adapter

The adapter is the only code allowed to import upstream pipeline classes. A stable internal protocol protects product code from upstream changes.

```python
class HeartlibAdapter(Protocol):
    adapter_id: str

    def probe(self) -> CapabilityReport: ...
    def validate_models(self, model_root: Path) -> ModelReport: ...
    def generate(self, request: GenerationRequest, sink: EventSink) -> ArtifactReport: ...
    def transcribe(self, request: TranscriptionRequest, sink: EventSink) -> TranscriptReport: ...
    def release(self) -> None: ...
```

For the audited commit, the adapter maps:

- `GenerationRequest.lyrics` and serialized `tags` to `HeartMuLaGenPipeline` inputs.
- `max_audio_length_ms`, `topk`, `temperature`, `cfg_scale`, version, device map, dtype map, and `lazy_load` without changing meaning.
- `TranscriptionRequest` to `HeartTranscriptorPipeline` with explicit example defaults.
- The resolved staging file to upstream `save_path`.

The public upstream `__call__` does not expose structured phase callbacks. For a verified commit adapter may call the known `preprocess`, `_forward`, and `postprocess` phases behind contract tests to distinguish generation from codec decoding. On an unknown compatible commit, it falls back to one honest `running` stage rather than relying on unverified private behavior. Progress inside token generation remains estimated unless a tested callback is available.

No seed parameter exists in the audited public pipeline. Provenance makes a run repeatable in configuration, but does not promise bit-identical output.

## 6. Proposed repository layout

```text
HeartMuLaWebUI/
├─ apps/
│  └─ desktop/
│     ├─ src/                       # React application
│     ├─ public/
│     └─ src-tauri/                 # Tauri entrypoint and capabilities
├─ packages/
│  ├─ ui/                           # accessible project-owned components
│  ├─ contracts/                    # TypeScript DTOs and JSON schemas
│  ├─ theme-engine/
│  └─ test-fixtures/
├─ crates/
│  ├─ core/                         # services/domain logic
│  ├─ command-runner/
│  ├─ gallery/
│  └─ compatibility/
├─ python/
│  └─ heartmula_webui_worker/
│     ├─ src/heartmula_webui_worker/
│     │  ├─ adapters/
│     │  ├─ api/
│     │  └─ diagnostics/
│     └─ tests/
├─ compatibility/
│  ├─ heartlib.json                 # known commits, probes, adapter IDs, capabilities
│  └─ model-layouts.json
├─ assets/
│  ├─ fonts/firacode-nerd-font/
│  ├─ themes/
│  └─ licenses/
├─ migrations/
├─ docs/
├─ tests/
│  ├─ e2e/
│  ├─ gpu/
│  └─ chaos/
├─ PRD.md
└─ ARCHITECT.md
```

The packaged font directory must include the font binaries actually referenced by `@font-face` and all applicable Nerd Fonts/FiraCode/glyph licenses.

## 7. Domain model

### 7.1 Core aggregates

- **Profile:** named repository + environment + model set + compute defaults + compatibility/readiness.
- **Operation:** long-running infrastructure work such as clone, environment create, install, model download, scan, move, or verify.
- **Draft:** mutable creative input owned by the UI/domain service.
- **Job:** immutable generation/transcription request and its queue lifecycle.
- **Attempt:** one execution of a job; retries add attempts rather than rewriting history.
- **Artifact/Track:** an audio output and its portable provenance.
- **Transcript:** editable transcription result and raw inference metadata.
- **Playlist:** ordered references to tracks, manual or later smart.
- **Theme:** built-in or user-owned semantic token document.
- **PathGrant:** canonical user-approved filesystem scope and purpose.

### 7.2 Profile readiness

```mermaid
stateDiagram-v2
    [*] --> SourceMissing
    SourceMissing --> SourceValid: clone or attach validated
    SourceValid --> EnvironmentReady: environment created or attached
    EnvironmentReady --> PackageReady: install and import verified
    PackageReady --> ModelsReady: required checkpoint layouts verified
    ModelsReady --> Ready: device and write smoke checks pass
    Ready --> Degraded: source/env/model/path/device drift detected
    Degraded --> Ready: repair and verify
    SourceValid --> Unsupported: compatibility probe fails
    Unsupported --> SourceValid: select compatible revision/adapter
```

Readiness is derived from component status and timestamps. It is not a manually stored boolean. A successful job snapshot stores the actual component identities so a later profile change does not rewrite history.

### 7.3 Job lifecycle

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> preflight
    preflight --> starting
    starting --> loading
    loading --> running
    running --> decoding: generation only
    running --> finalizing: transcription
    decoding --> finalizing
    finalizing --> succeeded
    queued --> cancelled
    preflight --> failed
    starting --> failed
    loading --> failed
    running --> failed
    decoding --> failed
    finalizing --> failed
    loading --> cancelled
    running --> cancelled
    decoding --> cancelled
    queued --> interrupted: process/app crash reconciliation
    preflight --> interrupted
    starting --> interrupted
    loading --> interrupted
    running --> interrupted
    decoding --> interrupted
    finalizing --> interrupted
    failed --> queued: retry creates new attempt
    cancelled --> queued: retry creates new attempt
    interrupted --> queued: retry creates new attempt
```

The top-level job retains the immutable request; attempt rows contain terminal status, timings, worker/process identity, error, and logs. State transitions use compare-and-swap semantics inside a transaction so duplicate scheduler ticks cannot start the same attempt twice.

## 8. Setup and command execution architecture

### 8.1 System probe

The probe collects only necessary, non-secret facts:

- OS/version/architecture and application-data path writability.
- Logical/physical memory and free disk for selected roots.
- GPU name, driver, CUDA visibility, VRAM where supported.
- Executable path/version for Git, Conda variants, uv, and candidate Python 3.10 interpreters.
- WebView/audio availability.

Each probe has `available`, `unavailable`, `unknown`, or `error`, evidence, timestamp, and remediation URL/action. Probe failures do not crash onboarding.

### 8.2 Repository adapter

The repository service permits known operations only:

| Intent | Typed execution concept |
| --- | --- |
| Clone official | `git clone` with separate URL and destination arguments, optional depth/ref |
| Inspect | `git -C <repo> rev-parse`, remote lookup, status in machine-readable form |
| Check update | Fetch/remote comparison without checkout mutation |
| Update | Explicit fetch + safe fast-forward/checkout plan after clean-state confirmation |

Attach validation reads `pyproject.toml` and confirms the package name, expected source structure, Git identity when present, and adapter probe. A non-Git source tree may be allowed in P1 as an unversioned trusted source, but receives reduced reproducibility.

The control plane never automatically resets, cleans, checks out over, or stashes user changes. Clone cleanup acts only on an operation-owned incomplete destination after path revalidation and explicit confirmation.

### 8.3 Environment-provider interface

```rust
trait EnvironmentProvider {
    fn probe(&self) -> ProviderProbe;
    fn plan_create(&self, spec: EnvironmentSpec) -> ExecutionPlan;
    fn resolve_python(&self, env: &CanonicalPath) -> Result<CanonicalPath>;
    fn plan_install(&self, env: &CanonicalPath, source: &CanonicalPath) -> ExecutionPlan;
    fn snapshot(&self, env: &CanonicalPath) -> Result<EnvironmentSnapshot>;
}
```

Provider plans are approximately:

| Provider | Create | Install without activation |
| --- | --- | --- |
| Conda | `conda create --yes --prefix <env> python=3.10 pip` | `<env-python> -m pip install --editable <repo>` then local worker wheel |
| uv | `uv venv --python 3.10 <env>` | `uv pip install --python <env-python> --editable <repo>` then local worker wheel |
| Python venv | `<base-python> -m venv <env>` | `<env-python> -m pip install --editable <repo>` then local worker wheel |

Actual commands are generated per platform and verified tool version. The process always invokes the environment's interpreter directly; it never depends on `activate`. This follows the isolation model documented by [Conda](https://docs.conda.io/en/latest/user-guide/tasks/manage-environments.html), [uv](https://docs.astral.sh/uv/pip/environments/), and Python [`venv`](https://docs.python.org/3/library/venv.html).

### 8.4 Installation plan

An installation plan is a durable sequence:

1. Re-probe executable and canonical targets.
2. Record repo trust fingerprint: canonical path, remote, commit/tree state, and adapter target.
3. Create or validate environment.
4. Ensure packaging tools according to provider policy.
5. Resolve the compute profile and package indexes.
6. Install editable `heartlib` from the selected checkout.
7. Install the locally bundled, pinned WebUI worker wheel.
8. Verify `heartlib` exports and package path.
9. Verify Torch/backend/devices/dtypes.
10. Start worker and run its health/capability handshake.
11. Record redacted package/environment snapshot.

Each step declares whether it is safe to retry. The database stores arguments in redacted structured form, exit code, timestamps, and log reference. There is no automatic rollback that could delete a user-supplied environment; **Repair** either reruns verified steps or proposes a new environment.

### 8.5 Compute profiles

Do not bake one CUDA wheel command into product code. Maintain signed/versioned compute-profile metadata that describes supported OS/architecture, Torch constraint, package index strategy, minimum driver evidence, allowed dtypes, and verification probes. The upstream package's Torch range remains an additional constraint.

MVP profiles:

- Auto/NVIDIA CUDA.
- Low VRAM: same device, lazy loading on, conservative dtype validation.
- Balanced single GPU: same device, lazy loading based on measured VRAM threshold.
- Multi-GPU: explicit `mula` and `codec` device keys; lazy loading forced off to match upstream behavior.

CPU or other backends remain diagnostic/experimental until real end-to-end generation passes the release matrix.

## 9. Model manager

### 9.1 Provider strategy

```rust
trait ModelProvider {
    fn probe(&self, env_python: &Path) -> ProviderProbe;
    fn plan(&self, artifact: &ModelArtifact, destination: &Path) -> DownloadPlan;
    fn resume(&self, operation: &Operation) -> DownloadPlan;
    fn redact(&self, event: ProcessEvent) -> ProcessEvent;
}
```

Hugging Face and ModelScope strategies invoke provider libraries/CLIs through the selected environment. Credentials are optional. The app passes credentials via a protected child-process mechanism where possible, never on the command line, and scrubs provider output.

### 9.2 Artifact registry

The app ships a versioned manifest with logical artifacts, official provider IDs, target subfolder, expected structural files, known revision metadata, and optional hashes/sizes. At the audited baseline:

- Generator shared files at model root: `gen_config.json`, `tokenizer.json`.
- `HeartMuLa-oss-3B/` generator checkpoint.
- `HeartCodec-oss/` codec checkpoint.
- `HeartTranscriptor-oss/` transcription checkpoint.

Downloads land under `.partial/<operation-id>` or provider-native resumable temporary storage. Validation completes before an atomic directory promotion where possible. Cross-volume promotion uses copy + verify + rename in the destination volume. Incomplete directories are never selectable as Ready.

### 9.3 Capability report

```json
{
  "schemaVersion": 1,
  "adapterId": "heartlib-2026-04",
  "upstreamCommit": "3783bdb8441f2c298b1e64c8651173aac200361c",
  "capabilities": {
    "generation.lyricsTags": true,
    "generation.referenceAudio": false,
    "generation.streaming": false,
    "generation.fineGrainedControl": false,
    "generation.hotSong": false,
    "generation.models.3B": true,
    "generation.models.7B": false,
    "transcription.lyrics": true,
    "retrieval.heartCLAP": false
  },
  "reasons": {
    "generation.referenceAudio": "upstream_not_implemented",
    "generation.models.7B": "checkpoint_not_installed_or_released"
  }
}
```

The frontend renders controls from this report. It may show unavailable roadmap items only in Models/Diagnostics with reasons; request schemas also reject disabled capabilities.

## 10. Application API

### 10.1 Command design

Commands use generated TypeScript and Rust types from shared JSON Schema where practical. Every response is an envelope with request ID and either typed data or a stable error.

```ts
type ApiResult<T> =
  | { ok: true; requestId: string; data: T }
  | { ok: false; requestId: string; error: AppError };

type AppError = {
  code: string;
  message: string;
  detail?: string;
  remediation?: Array<{ id: string; label: string }>;
  retryable: boolean;
  operationId?: string;
  jobId?: string;
};
```

Representative commands:

| Namespace | Commands |
| --- | --- |
| System | `system_probe`, `system_open_path`, `system_pick_directory`, `system_pick_files` |
| Profiles | `profiles_list`, `profile_get`, `profile_activate`, `profile_verify`, `profile_remove_reference` |
| Repository | `repo_plan_clone`, `repo_start_clone`, `repo_inspect`, `repo_check_update`, `repo_plan_update` |
| Environment | `env_providers`, `env_plan_create`, `env_start_create`, `install_plan`, `install_start`, `install_verify` |
| Models | `models_catalog`, `models_locate`, `models_start_download`, `models_verify`, `models_plan_remove` |
| Drafts | `draft_get`, `draft_save`, `draft_duplicate`, `draft_from_track` |
| Jobs | `job_enqueue_generation`, `job_enqueue_transcription`, `jobs_query`, `job_cancel`, `job_retry` |
| Gallery | `tracks_query`, `track_get`, `track_update`, `track_plan_delete`, `track_trash`, `track_restore`, `gallery_reconcile` |
| Playlists | `playlists_query`, `playlist_create`, `playlist_update`, `playlist_set_tracks`, `playlist_delete` |
| Settings | `settings_get`, `settings_patch`, `theme_validate`, `theme_save`, `theme_import`, `theme_export`, `font_import` |
| Diagnostics | `health_get`, `support_bundle_preview`, `support_bundle_export` |

There is deliberately no `shell_execute`, `read_any_file`, `write_any_file`, or raw SQL command.

### 10.2 Events

Events contain a monotonically increasing per-entity sequence, database revision, timestamp, and sanitized payload:

- `operation.updated`
- `job.updated`
- `job.log_appended`
- `profile.readiness_changed`
- `models.changed`
- `gallery.changed`
- `settings.changed`
- `worker.health_changed`

The UI detects sequence gaps and re-fetches. Events are hints; SQLite-backed query results are authoritative.

### 10.3 Worker API

The Rust proxy is the only caller. Suggested endpoints:

- `GET /v1/health` — cheap process health without eager model load.
- `GET /v1/capabilities` — imports/probes adapter and runtime.
- `POST /v1/generate` — one accepted request at a time.
- `POST /v1/transcribe`.
- `POST /v1/cancel` — cooperative cancellation where possible.
- `POST /v1/release` — unload models/empty caches.
- `GET /v1/events` — server-sent event stream to Rust.

All endpoints require a constant-time bearer-token check except an internal startup ping bound to an inherited connection. Host header and remote address must resolve to loopback. The worker rejects arbitrary output paths; Rust issues a canonical operation-owned staging path under an authorized root.

### 10.4 Generation request

```json
{
  "schemaVersion": 1,
  "jobId": "uuid",
  "attemptId": "uuid",
  "adapterId": "heartlib-2026-04",
  "profile": {
    "upstreamCommit": "3783bdb8441f2c298b1e64c8651173aac200361c",
    "modelRoot": "<canonical resolved path>",
    "modelVersion": "3B"
  },
  "inputs": {
    "lyrics": "[Verse]\n...",
    "tags": "piano,happy,wedding"
  },
  "parameters": {
    "maxAudioLengthMs": 240000,
    "topK": 50,
    "temperature": 1.0,
    "cfgScale": 1.5,
    "mulaDevice": "cuda:0",
    "codecDevice": "cuda:0",
    "mulaDtype": "bfloat16",
    "codecDtype": "float32",
    "lazyLoad": true
  },
  "stagingAudioPath": "<operation-owned path>"
}
```

Lyrics and tags are inline snapshots. The worker does not follow a user-supplied lyrics/tags path. Transcription input is a canonical file selected and granted by the Rust layer; the request contains a file fingerprint to detect replacement between preflight and open.

## 11. Persistence architecture

### 11.1 SQLite location and mode

Database: `<app-data>/heartmula-webui.sqlite3`.

- WAL mode, foreign keys on, busy timeout set.
- Numbered forward migrations with pre-migration backup for destructive schema changes.
- One Rust repository layer owns database access in production.
- User-authored lyrics and tags are stored locally but excluded from routine logs and support bundles.

### 11.2 Conceptual tables

| Table | Key data |
| --- | --- |
| `schema_migrations` | version, applied time, checksum |
| `profiles` | name, active, compatibility state, compute defaults, timestamps |
| `repositories` | canonical path, remote, commit, dirty fingerprint, trust fingerprint, adapter ID |
| `environments` | provider, canonical path, interpreter, Python version, snapshot hash, verification |
| `model_installations` | artifact ID, path, provider/revision, state, size/hash, validation |
| `operations` | kind, state, step, progress, target, plan, timestamps, error/log refs |
| `drafts` | title, lyrics, display tags, controls, revision, autosave timestamp |
| `jobs` | kind, immutable request JSON, profile snapshot, state, priority, lineage, timestamps |
| `job_attempts` | attempt number, worker ID, state/stage, timings, error, staging path |
| `tracks` | canonical path, managed flag, hash, title, duration, format, favorite, rating, availability |
| `generation_metadata` | track ID, inputs, parameters, app/adapter/upstream/env/model provenance |
| `transcripts` | track/external source, editable text, raw result, segments, provenance |
| `playlists` | name, description, kind, rule JSON, art/accent, timestamps |
| `playlist_tracks` | playlist ID, track ID, position, added time |
| `themes` | ID, ownership, schema version, token JSON, validation, timestamps |
| `fonts` | ID, family, source, managed path, fingerprint, license metadata |
| `path_grants` | canonical root, purpose, source, last validation |
| `settings` | versioned settings document or typed key/value sections |

Mutable user edits use revision columns for optimistic concurrency. Deleting a playlist cascades membership only. Track deletion is a service workflow, not a database cascade.

### 11.3 Gallery filesystem

```text
Gallery/
├─ 2026/
│  └─ 07/
│     ├─ ordinary-magic--20260713-231045--a1b2c3.mp3
│     └─ ordinary-magic--20260713-231045--a1b2c3.heartmula.json
└─ .heartmula/
   ├─ staging/
   ├─ trash/
   └─ recovery/
```

The year/month layout is recommended for scale but should be an internal policy, not assumed by the library UI. Users can select a flat layout before first output if desired; changing layout later is a guided migration.

Audio commit protocol:

1. Rust allocates an operation-owned file under `.heartmula/staging/<attempt-id>/`.
2. Worker writes only to that staging path.
3. Rust checks existence, nonzero length, readable audio metadata, and expected format.
4. Rust computes a file hash and writes the complete sidecar to a temporary file.
5. In one logical commit, Rust chooses a collision-safe final basename, renames audio and sidecar, then commits DB rows.
6. If DB commit fails after file promotion, startup reconciliation imports the valid sidecar; if file promotion fails, no successful track row is committed.

### 11.4 Sidecar schema

```json
{
  "$schema": "https://example.invalid/heartmula/track-sidecar-v1.schema.json",
  "schemaVersion": 1,
  "trackId": "uuid",
  "title": "Ordinary Magic",
  "audio": {
    "fileName": "ordinary-magic--20260713-231045--a1b2c3.mp3",
    "sha256": "...",
    "durationMs": 182340,
    "sampleRate": 48000,
    "format": "mp3"
  },
  "createdAt": "2026-07-13T15:10:45Z",
  "generator": {
    "appVersion": "0.1.0",
    "adapterId": "heartlib-2026-04",
    "upstreamRemote": "https://github.com/HeartMuLa/heartlib.git",
    "upstreamCommit": "3783bdb8441f2c298b1e64c8651173aac200361c",
    "sourceDirty": false,
    "environmentSnapshotHash": "...",
    "models": [
      { "id": "HeartMuLa-oss-3B-happy-new-year", "revision": "..." },
      { "id": "HeartCodec-oss-20260123", "revision": "..." }
    ]
  },
  "inputs": {
    "lyricsOriginal": "[Verse]\n...",
    "lyricsNormalized": "[verse]\n...",
    "tagsDisplay": ["Piano", "Happy", "Wedding"],
    "tagsSerialized": "piano,happy,wedding"
  },
  "parameters": {
    "maxAudioLengthMs": 240000,
    "topK": 50,
    "temperature": 1.0,
    "cfgScale": 1.5,
    "modelVersion": "3B",
    "mulaDevice": "cuda:0",
    "codecDevice": "cuda:0",
    "mulaDtype": "bfloat16",
    "codecDtype": "float32",
    "lazyLoad": true
  },
  "lineage": { "parentTrackId": null, "jobId": "uuid", "attemptId": "uuid" }
}
```

The schema URL is illustrative until the project owns a stable public namespace. Sidecars may contain lyrics; this is intentional for portability and must be explained in privacy settings. Users may choose a reduced sidecar export policy later, but the database still retains provenance locally.

## 12. Gallery and audio architecture

### 12.1 Index and reconciliation

- Use an initial bounded scan followed by incremental background batches.
- Watch filesystem changes where reliable, but treat watchers as hints and run periodic/user-triggered reconciliation.
- Read sidecars before probing full audio. Cache duration/format/hash; do not recompute hashes during every scan.
- Mark missing paths as `unavailable`; preserve playlist membership and history.
- Imported external files have `managed=false`. The app indexes metadata but does not move or delete them by default.
- A database rebuild creates records from sidecars and reports orphans/conflicts without overwriting user files.

### 12.2 Query strategy

Use cursor pagination over stable `(sort_key, id)` pairs. Apply normalized search across title, tags, transcript text where enabled, and provenance fields. SQLite FTS5 may be introduced after validating its availability in packaged builds; otherwise maintain normalized indexed columns for MVP.

Track grids/lists are virtualized. Waveform summaries are compact binary/JSON cache artifacts keyed by audio hash, generated in a low-priority worker.

### 12.3 Player

The player is a frontend service using Web Audio/HTMLMediaElement and a scoped custom asset URL issued by Rust. The URL maps only to an authorized track and is not a general `file://` bridge.

Player state is split:

- Ephemeral: current playback time, buffer, seeking, transient volume.
- Durable: queue track IDs, current track, repeat/shuffle, saved volume, playlist context.

The queue skips unavailable tracks with a nonblocking notice. Media Session/native media keys are enabled where the runtime supports them. Decode errors never modify the track record automatically.

## 13. Theme and font architecture

### 13.1 Appearance resolution

Settings store:

```ts
type AppearanceSettings = {
  mode: "light" | "dark" | "system";
  lightThemeId: string;
  darkThemeId: string;
  fontFamilyId: string;
  fontSizePx: number; // validated 12..22
  motion: "on" | "off" | "system";
};
```

Resolution order:

1. Resolve effective appearance from mode and OS preference.
2. Select `lightThemeId` or `darkThemeId`.
3. Validate schema and contrast-critical tokens.
4. If invalid/missing, use last-known-good theme; otherwise built-in Catppuccin Latte or Mocha.
5. Generate CSS custom properties on the document root before first paint to avoid theme flash.

### 13.2 Semantic theme schema

Themes specify meaning, not selectors:

```json
{
  "schemaVersion": 1,
  "id": "user.sunset-studio",
  "name": "Sunset Studio",
  "appearance": "dark",
  "tokens": {
    "color": {
      "canvas": "#15121a",
      "surface": "#1f1a26",
      "surfaceElevated": "#292131",
      "text": "#f4edf7",
      "textMuted": "#b9aebf",
      "accent": "#e58b6b",
      "accentText": "#1a1010",
      "border": "#3a3042",
      "focus": "#f2b58f",
      "success": "#8fca9a",
      "warning": "#e6c174",
      "danger": "#ed7b84"
    },
    "waveform": {
      "base": "#5f4b6b",
      "played": "#e58b6b",
      "cursor": "#fff4e8"
    },
    "radius": { "sm": 6, "md": 10, "lg": 16 },
    "elevation": { "panel": "0 12px 40px rgba(0,0,0,.22)" },
    "motion": { "fastMs": 120, "normalMs": 200 }
  }
}
```

The validator rejects unknown executable content, malformed colors, missing required tokens, unsafe numeric ranges, and prototype-pollution keys. Contrast checks cover canvas/text, surface/text, accent/accentText, focus/background, and semantic states. Low contrast may be saved as a draft but cannot be activated until fixed, unless a future expert override is designed with persistent warnings.

Built-ins are immutable signed assets:

- Catppuccin Latte (light).
- Catppuccin Frappé, Macchiato, Mocha (dark).
- Absolutely Light and Absolutely Dark: original product token sets inspired by a warm editorial palette, without third-party logos or affiliation claims.

### 13.3 Fonts

Bundle web-optimized FiraCode Nerd Font files with explicit weights used by the UI and a local `@font-face`; no remote font request is allowed. The default stack ends with platform monospace fallbacks.

Imported font flow:

1. User selects `.woff2`, `.ttf`, or `.otf` through a dialog.
2. Rust verifies size, extension, magic/container, parsable name table, and rejects collections/unsupported types unless explicitly supported.
3. Copy to `<app-data>/fonts/<fingerprint>/` with a sanitized generated filename.
4. Record family/style/weight/fingerprint/license fields where discoverable.
5. Expose through the narrowly scoped asset protocol and a generated `@font-face` rule.
6. If loading fails, retain the prior family and mark the import invalid.

System-font enumeration is platform-dependent and may return only safe family metadata. Do not embed/copy system font files automatically.

## 14. Scheduling and resource management

### 14.1 Resource locks

Every operation/job declares resources:

- `repo:<profile>` for mutations.
- `env:<profile>` for environment install/repair.
- `model-root:<path>` for download/promotion/removal.
- `worker:<profile>` for worker lifecycle.
- `gpu:<device>` for model work.
- `gallery-root:<path>` for migration; normal artifact commits use narrower locks.

The scheduler acquires locks in a fixed sorted order to prevent deadlock. Model generation locks the selected model and codec devices exclusively by default. Downloads and library queries may continue. Waveform analysis yields to active inference and setup.

### 14.2 Cancellation

1. Mark attempt `cancellation_requested` and notify UI.
2. Ask worker to stop between safe adapter phases.
3. Wait a short configured grace period.
4. Terminate the tracked worker process tree if the model loop cannot cooperate.
5. Move staging files to recovery/quarantine or delete only operation-owned files according to policy.
6. Mark attempt `cancelled`; restart worker before the next job.

On Windows use Job Objects or equivalent tracked-tree supervision; on Unix use a process group. Never terminate by executable name or broad process search.

### 14.3 Memory lifecycle

- Reuse a healthy loaded worker for sequential jobs on the same profile when `lazy_load=false`.
- Ask the adapter to release models on profile switch, idle timeout, Settings action, or before incompatible work.
- With `lazy_load=true`, preserve upstream load/unload semantics and do not claim a warm-worker speed benefit.
- Surface measured GPU memory if available, but preflight estimates remain advisory.
- A CUDA OOM marks the worker unhealthy; terminate it to ensure memory release before retry.

## 15. Error model, logging, and diagnostics

### 15.1 Stable error taxonomy

Top-level codes include:

- `CAPABILITY_NOT_AVAILABLE`
- `PROFILE_NOT_READY`
- `REPO_INVALID`, `REPO_DIRTY`, `REPO_UNTRUSTED`, `UPSTREAM_UNSUPPORTED`
- `TOOL_NOT_FOUND`, `PYTHON_INCOMPATIBLE`, `ENV_CREATE_FAILED`, `INSTALL_FAILED`
- `MODEL_INCOMPLETE`, `MODEL_INCOMPATIBLE`, `DOWNLOAD_FAILED`, `DISK_SPACE_LOW`
- `DEVICE_UNAVAILABLE`, `DTYPE_UNSUPPORTED`, `CUDA_OUT_OF_MEMORY`
- `WORKER_START_FAILED`, `WORKER_UNHEALTHY`, `WORKER_PROTOCOL_MISMATCH`
- `JOB_CANCELLED`, `JOB_INTERRUPTED`, `INFERENCE_FAILED`, `TRANSCRIPTION_FAILED`
- `PATH_OUTSIDE_GRANT`, `PATH_CHANGED`, `FILE_COLLISION`, `GALLERY_UNAVAILABLE`
- `THEME_INVALID`, `FONT_INVALID`, `DATABASE_ERROR`

Errors have a safe user message, optional redacted detail, retryability, and remediation actions. Raw Python tracebacks are stored in local logs but shown only in an expandable technical panel.

### 15.2 Structured logs

Each event includes timestamp, severity, component, request/operation/job/attempt ID, event name, and fields. Never log raw lyrics, tags, transcript text, bearer tokens, provider tokens, full credential-bearing URLs, or the whole environment.

Paths are shown normally in the user's live local log when useful, but support-bundle export replaces home and configured roots with placeholders unless the user opts in. Log files rotate by size and age.

### 15.3 Diagnostics bundle

Bundle preview lists every file and category. Default contents:

- App, OS, WebView, database schema, and package versions.
- Redacted system probe.
- Profile component statuses and hashes, not lyrics/audio.
- Known compatibility and capability report.
- Selected operation/job logs with content redaction.
- Recent stable error records.

Explicitly excluded by default: audio, sidecars, drafts, lyrics, prompts/tags, transcripts, secrets, full home paths, unrelated environment variables, and model weights.

## 16. Security architecture

### 16.1 Threats and controls

| Threat | Controls |
| --- | --- |
| Malicious/compromised repository executes during install | Official default; origin/commit/path plan; explicit trust receipt; isolated environment; no elevated privileges; signed compatibility metadata |
| Frontend injection reaches shell/files | Strict CSP; no remote scripts; React escaping; typed narrow Tauri commands; no general shell capability |
| Command injection through path/URL/tag | `std::process::Command` executable + argument arrays; no shell; type/range validation; tags never enter command arguments where avoidable |
| Path traversal or symlink/reparse escape | Canonicalize nearest existing ancestor and target; revalidate before mutation; retain user path grant; platform-specific reparse tests |
| Loopback worker hijack/CSRF | Random port; high-entropy bearer in Rust only; loopback peer/Host checks; no CORS; short lifetime; protocol version handshake |
| Credential leak | OS keychain/Stronghold; inherited protected channel; redaction before persistence/UI; never command-line args |
| Destructive cleanup targets user data | Operation ownership markers; plan/preview; resolved target count; trash by default; no recursive action on unverified computed paths |
| Theme/font payload attack | JSON schema only, no CSS/JS; prototype-key rejection; font parser limits; copy to non-executable app storage; strict asset scope |
| Model/provider artifact tampering | Official IDs, revisions/checksums when available, structural validation, no remote-code execution, source displayed |
| Malicious audio/parser exploit | Up-to-date decoders, worker isolation for analysis where feasible, size limits, no automatic external metadata HTML rendering |

### 16.2 Frontend hardening

- CSP defaults to local assets only; narrowly allow loopback/protocol sources actually needed.
- Disable arbitrary navigation and popups. External links open through an allowlisted OS opener after showing destination where appropriate.
- Tauri capability files explicitly list only the main window and required commands. Do not auto-enable every generated capability.
- Production builds disable devtools unless a documented support mode is enabled.
- Sanitize SVG/theme assets and never render upstream HTML.

### 16.3 Filesystem policy

- User dialog selections create purpose-specific path grants.
- The app-data root, selected repository, environment, model root, Gallery, imports, exports, and trash have separate permissions.
- Read access does not imply delete/move access.
- Every recursive operation recalculates canonical targets immediately before execution.
- The database stores canonical paths plus display paths; comparisons use platform-correct case rules.

## 17. Compatibility strategy

### 17.1 Registry

`compatibility/heartlib.json` maps exact known commits or verified commit ranges to:

- Adapter ID and worker protocol range.
- Required package exports and callable signatures.
- Required checkpoint layout/version.
- Supported capabilities and parameter ranges.
- Known warnings/workarounds.
- Verified OS/Python/Torch/compute profiles.

The registry is bundled and may later receive signed updates. Unsigned remote compatibility data is never trusted to construct commands or execute code.

### 17.2 Attach/update algorithm

1. Inspect repository identity and commit without import.
2. Look up exact known compatibility.
3. If unknown, perform static structure/signature probes.
4. If promising, create/validate isolated environment and run worker handshake.
5. Classify as `verified`, `compatible-unknown`, or `unsupported` with evidence.
6. Feature UI reads the runtime capability report, not only the classification.

Updating a repository never silently reuses the old verification. It changes the source fingerprint, marks the profile Needs verification, and preserves historical snapshots. An optional new environment is recommended for materially changed dependencies.

### 17.3 Future HeartMuLa features

New upstream capabilities follow this sequence:

1. Upstream publishes stable code/checkpoint/example.
2. Add a new adapter or extend a known adapter behind a capability.
3. Add request/response schema version without breaking v1.
4. Add checkpoint/layout registry and download plan.
5. Pass contract and real hardware tests.
6. Add product controls with honest fallback when the capability is absent.

This applies to HeartCLAP, reference audio, 7B, streaming, acceleration, fine-grained control, and hot-song generation.

## 18. Testing strategy

### 18.1 Test pyramid

| Layer | Coverage |
| --- | --- |
| Type/schema | DTO generation, JSON schema compatibility, stable error contracts |
| Frontend unit | Editors, parameter validation, themes, reduced motion, player state, query logic |
| Component/accessibility | Keyboard/focus, screen-reader names, contrast tokens, 200% zoom, empty/error/loading states |
| Rust unit | Path normalization, command plans, redaction, state machines, resource locks, sidecar commit logic |
| Python unit | Request validation, adapter mapping, capability probes, error translation, log capture |
| Contract | Real audited source fixture verifies imports, signatures, defaults, and request-to-upstream mapping without full weights |
| Integration | Fake Git/Conda/uv/Python/provider executables produce deterministic progress/failure/cancel behaviors |
| End-to-end | Onboarding through Gallery with fake worker, plus packaged desktop smoke |
| GPU | Real 3B generation/transcription matrix, lazy load, split device, dtype validation, OOM recovery |
| Chaos/recovery | Kill app/worker during each state, disconnect model/Gallery paths, fill disk, corrupt sidecar/DB copy |
| Security | IPC fuzz/schema rejection, traversal/symlink/reparse cases, CSP, secret redaction, hostile theme/font/repo metadata |

### 18.2 Upstream contract fixtures

CI should keep a read-only fixture of the exact audited source or fetch it by commit with integrity verification. Tests assert:

- Exported pipelines exist.
- All public generation parameters map unchanged.
- Reference audio is reported unsupported.
- Required checkpoint paths resolve as expected.
- Transcription defaults match the selected adapter policy.
- Unknown commits cannot silently claim verified status.

Large model weights are not required in ordinary CI. A scheduled/manual GPU pipeline uses cached official artifacts with license-aware access.

### 18.3 Theme matrix

Run visual and accessibility snapshots for:

- Catppuccin Latte, Frappé, Macchiato, Mocha.
- Absolutely Light/Dark.
- A custom minimal valid theme and invalid-theme fallback.
- 12, 14, 18, and 22 px sizes.
- Normal and reduced motion.
- Key pages at desktop and compact width.

## 19. Build, packaging, and release

### 19.1 Build outputs

- Signed Tauri installers per supported platform.
- Frontend assets embedded locally; no CDN/runtime remote script dependency.
- Rust migrations, compatibility registry, built-in theme assets, font files/licenses.
- Versioned local Python worker wheel plus checksum.
- Third-party notices and source/license links.

The HeartMuLa repository, Python runtime, dependencies, and model weights are not silently bundled. They are cloned/selected/installed/downloaded with user-visible sources and licenses unless a future distribution review explicitly changes this.

### 19.2 CI gates

- pnpm, Cargo, and Python lock/checksum validation.
- Formatting, lint, type, unit, schema, migration, and contract tests.
- Dependency and license audit across npm/Cargo/Python/font assets.
- Tauri capability/CSP regression check.
- Packaged app smoke on Windows for MVP; Linux/macOS when supported.
- Reproducible source metadata and signed artifacts.
- No release if audited built-in theme contrast or core accessibility checks fail.

### 19.3 Application updates

App updates and upstream repository updates are separate operations. The app updater changes only app-owned binaries/assets/migrations. It does not pull HeartMuLa, mutate environments, or download new models automatically. Compatibility changes are shown before the user elects to update a profile.

Database migrations run after a backup and before the new UI accepts mutation commands. If migration fails, the app starts in read-only recovery mode with export/restore guidance.

## 20. Local browser mode

A pure hosted web page cannot perform the required privileged local operations. The implemented browser application is therefore served with a local Node host and uses the same typed operation contract as Tauri.

Requirements:

- Listen on loopback only by default.
- Serve the production frontend and API on one origin; development reaches the host through Vite's same-origin proxy.
- Validate exact loopback Host and Origin values and reject cross-origin mutation requests.
- No widened command set versus the desktop frontend.
- File dialogs originate from the local host and typed paths remain editable for accessibility and portability.
- Serve only host-authorized audio through stable signed URLs with Range support.
- Remote LAN access is a separate future feature requiring TLS, explicit bind address, authentication, and a new threat model; it is not implied by browser mode.

## 21. Architectural decision records

### ADR-001: Local privileged host instead of browser-only

**Decision:** Use either Tauri IPC or a loopback-only Node host behind the same frontend contract.

**Why:** Required local filesystem, process, environment, GPU, keychain, media, and installer behavior cannot be delivered safely by a normal browser sandbox.

**Consequence:** A static deployment remains preview-only. Full browser operation requires the local Node process to remain running, while desktop distribution can continue to use Tauri.

### ADR-002: Rust control plane and Python model plane

**Decision:** Keep privileged orchestration out of the WebView and model execution out of the desktop process.

**Why:** Strong trust boundary, crash isolation, precise process control, and compatibility with the selected Python environment.

**Consequence:** A versioned worker protocol and installation step are required.

### ADR-003: Authenticated loopback worker transport

**Decision:** Rust proxies to a random-port loopback HTTP worker; the WebView never gets the token.

**Why:** Cross-platform event-capable transport with straightforward supervision and debugging.

**Consequence:** Host/origin/token hardening and protocol compatibility tests are mandatory.

### ADR-004: SQLite plus portable sidecars

**Decision:** SQLite is the operational/index store; `.heartmula.json` is the portable track provenance.

**Why:** Relational performance without making the library unrecoverable or opaque.

**Consequence:** Reconciliation and conflict rules must be implemented and tested.

### ADR-005: Versioned capability adapter

**Decision:** All `heartlib` imports live behind commit-aware Python adapters.

**Why:** Upstream has a small changing surface, no stable release contract, and several announced but unavailable features.

**Consequence:** New upstream revisions require probe/contract work before receiving Verified status.

### ADR-006: Semantic theme tokens only

**Decision:** Custom themes are versioned data, not arbitrary CSS/JavaScript.

**Why:** Safe extension, reliable fallback, complete component coverage, contrast validation, and migration.

**Consequence:** Theme schema must be rich enough for expressive designs and maintained as a public contract.

### ADR-007: No environment activation

**Decision:** Resolve and invoke each environment's interpreter directly.

**Why:** Activation is shell-specific, stateful, difficult to supervise, and unnecessary.

**Consequence:** Provider adapters must correctly resolve interpreter paths on every platform.

### ADR-008: Durable scheduler owns all long work

**Decision:** Clone, environment, install, download, inference, transcription, scans, and moves are persisted operations/jobs.

**Why:** Restart recovery, progress continuity, cancellation, auditability, and a responsive UI.

**Consequence:** State-machine and idempotency rigor is required before feature breadth.

## 22. Implementation sequence

1. Establish monorepo, generated contracts, Tauri permissions/CSP, migrations, settings, structured logging, and fake services.
2. Implement domain state machines, durable operations/jobs, resource locks, process supervision, path grants, and recovery tests.
3. Implement repository/environment/install services and the plan/trust UI using fake then real executables.
4. Build Python worker bootstrap, loopback authentication, audited adapter, and compatibility contract tests.
5. Add Model Manager, checkpoint registry, provider adapters, and structural validation.
6. Add Studio, generation request mapping, artifact staging/commit, sidecars, and job UI.
7. Add Gallery index/reconciliation, player, track detail, playlists, trash, and waveform cache.
8. Add transcription and transcript editor/export.
9. Finish all built-in themes, Theme Studio, font import, animation/reduced motion, and accessibility matrix.
10. Run real hardware, recovery, security, license, packaging, and release gates.

The critical path is orchestration safety and compatibility, not visual polish. Visual work can proceed in parallel against fake services, but release readiness depends on durable state, worker isolation, path safety, and real GPU verification.

## 23. References

- [HeartMuLa repository at the architecture baseline](https://github.com/HeartMuLa/heartlib/tree/3783bdb8441f2c298b1e64c8651173aac200361c)
- [HeartMuLa generation pipeline source](https://github.com/HeartMuLa/heartlib/blob/3783bdb8441f2c298b1e64c8651173aac200361c/src/heartlib/pipelines/music_generation.py)
- [HeartMuLa transcription pipeline source](https://github.com/HeartMuLa/heartlib/blob/3783bdb8441f2c298b1e64c8651173aac200361c/src/heartlib/pipelines/lyrics_transcription.py)
- [HeartMuLa package metadata](https://github.com/HeartMuLa/heartlib/blob/3783bdb8441f2c298b1e64c8651173aac200361c/pyproject.toml)
- [Tauri security](https://v2.tauri.app/security/)
- [Tauri capabilities](https://v2.tauri.app/security/capabilities/)
- [Tauri shell plugin security/scoping](https://v2.tauri.app/plugin/shell/)
- [Conda environment management](https://docs.conda.io/en/latest/user-guide/tasks/manage-environments.html)
- [uv environment management](https://docs.astral.sh/uv/pip/environments/)
- [Python `venv`](https://docs.python.org/3/library/venv.html)
- [Nerd Fonts](https://github.com/ryanoasis/nerd-fonts)
