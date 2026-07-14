use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    env,
    ffi::OsString,
    fs::{self, OpenOptions},
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
    process::{Command, Output},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{Manager, State};

const OFFICIAL_REPOSITORY: &str = "https://github.com/HeartMuLa/heartlib.git";

struct HostState {
    app_data: PathBuf,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct SetupSnapshot {
    source: String,
    environment: String,
    #[serde(default = "default_environment_mode")]
    environment_mode: String,
    #[serde(default)]
    environment_name: String,
    #[serde(default)]
    environment_path: String,
    #[serde(default)]
    python_path: String,
    repository_path: String,
    repo_ready: bool,
    env_ready: bool,
    install_ready: bool,
    model_ready: bool,
}

fn default_environment_mode() -> String {
    "create".into()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RepositoryProbeRequest {
    repository_path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RepositoryProbeResponse {
    exists: bool,
    repository_ready: bool,
    model_ready: bool,
    canonical_path: String,
    generator_checkpoint_ready: bool,
    language_model_ready: bool,
    codec_checkpoint_ready: bool,
    detail: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EnvironmentProbeRequest {
    setup: SetupSnapshot,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct EnvironmentCandidate {
    id: String,
    name: String,
    provider: String,
    path: String,
    python_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    python_version: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EnvironmentProbeResponse {
    ready: bool,
    provider: String,
    mode: String,
    environment_path: String,
    python_path: String,
    python_version: String,
    heartlib_available: bool,
    hugging_face_available: bool,
    detail: String,
}

struct ResolvedEnvironment {
    root: PathBuf,
    python: PathBuf,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetupRequest {
    step: String,
    setup: SetupSnapshot,
    gallery_path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SetupResponse {
    setup: SetupSnapshot,
    repository_path: String,
    gallery_path: String,
    detail: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GenerationRequest {
    lyrics: String,
    tags: Vec<String>,
    duration_seconds: u32,
    top_k: u32,
    temperature: f64,
    cfg_scale: f64,
    runtime: String,
    gallery_path: String,
    setup: SetupSnapshot,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GenerationResponse {
    output_path: String,
    title: String,
    duration_seconds: u32,
}

#[derive(Serialize)]
struct TrackSidecar<'a> {
    title: &'a str,
    lyrics: &'a str,
    tags: &'a [String],
    model: &'a str,
    max_audio_length_ms: u32,
    top_k: u32,
    temperature: f64,
    cfg_scale: f64,
    runtime: &'a str,
}

struct StagingInputs {
    directory: PathBuf,
    lyrics: PathBuf,
    tags: PathBuf,
}

impl Drop for StagingInputs {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.lyrics);
        let _ = fs::remove_file(&self.tags);
        // `remove_dir` succeeds only when this job directory is empty. Any
        // unrelated file is therefore preserved, and the shared staging root
        // is never removed here.
        let _ = fs::remove_dir(&self.directory);
    }
}

struct ReservedOutput {
    path: PathBuf,
    keep: bool,
}

impl ReservedOutput {
    fn commit(mut self) -> PathBuf {
        self.keep = true;
        self.path.clone()
    }
}

impl Drop for ReservedOutput {
    fn drop(&mut self) {
        if !self.keep {
            let _ = fs::remove_file(&self.path);
        }
    }
}

fn fail(message: impl Into<String>) -> String {
    message.into()
}

fn default_repository(state: &HostState) -> PathBuf {
    state.app_data.join("heartlib")
}

fn resolve_repository(state: &HostState, setup: &SetupSnapshot) -> Result<PathBuf, String> {
    let requested = setup.repository_path.trim();
    let path = if requested.is_empty() {
        default_repository(state)
    } else {
        PathBuf::from(requested)
    };
    if !path.is_absolute() {
        return Err(fail("Select an absolute HeartMuLa repository directory."));
    }
    Ok(path)
}

fn verify_repository(path: &Path) -> Result<(), String> {
    if !path.join("pyproject.toml").is_file()
        || !path
            .join("examples")
            .join("run_music_generation.py")
            .is_file()
    {
        return Err(fail(
            "The selected directory is not a compatible HeartMuLa heartlib checkout.",
        ));
    }
    Ok(())
}

fn checkpoint_status(repository: &Path) -> (bool, bool, bool) {
    let checkpoint_root = repository.join("ckpt");
    let generator = checkpoint_root.join("gen_config.json").is_file()
        && checkpoint_root.join("tokenizer.json").is_file();
    let language_model = checkpoint_root.join("HeartMuLa-oss-3B").is_dir();
    let codec = checkpoint_root.join("HeartCodec-oss").is_dir();
    (generator, language_model, codec)
}

#[tauri::command]
fn probe_repository(
    state: State<'_, HostState>,
    request: RepositoryProbeRequest,
) -> RepositoryProbeResponse {
    let requested = if request.repository_path.trim().is_empty() {
        default_repository(&state)
    } else {
        PathBuf::from(request.repository_path.trim())
    };
    if !requested.is_absolute() {
        return RepositoryProbeResponse {
            exists: false,
            repository_ready: false,
            model_ready: false,
            canonical_path: String::new(),
            generator_checkpoint_ready: false,
            language_model_ready: false,
            codec_checkpoint_ready: false,
            detail: "Choose an absolute HeartMuLa repository directory.".into(),
        };
    }
    if !requested.exists() {
        return RepositoryProbeResponse {
            exists: false,
            repository_ready: false,
            model_ready: false,
            canonical_path: requested.to_string_lossy().to_string(),
            generator_checkpoint_ready: false,
            language_model_ready: false,
            codec_checkpoint_ready: false,
            detail: "The configured HeartMuLa repository does not exist yet.".into(),
        };
    }
    let canonical = match requested.canonicalize() {
        Ok(path) => path,
        Err(error) => {
            return RepositoryProbeResponse {
                exists: true,
                repository_ready: false,
                model_ready: false,
                canonical_path: requested.to_string_lossy().to_string(),
                generator_checkpoint_ready: false,
                language_model_ready: false,
                codec_checkpoint_ready: false,
                detail: format!("Could not resolve repository directory: {error}"),
            }
        }
    };
    let repository_ready = verify_repository(&canonical).is_ok();
    let (generator, language_model, codec) = checkpoint_status(&canonical);
    let model_ready = generator && language_model && codec;
    RepositoryProbeResponse {
        exists: true,
        repository_ready,
        model_ready,
        canonical_path: canonical.to_string_lossy().to_string(),
        generator_checkpoint_ready: generator,
        language_model_ready: language_model,
        codec_checkpoint_ready: codec,
        detail: if repository_ready {
            if model_ready {
                "Compatible heartlib checkout and all required checkpoints detected.".into()
            } else {
                "Compatible heartlib checkout detected; one or more checkpoints are missing.".into()
            }
        } else {
            "The directory is not a compatible HeartMuLa heartlib checkout.".into()
        },
    }
}

fn managed_environment_root(repository: &Path, provider: &str) -> Result<PathBuf, String> {
    match provider {
        "uv" | "venv" => Ok(repository.join(".venv")),
        "conda" => Ok(repository.join(".env")),
        _ => Err(fail(
            "Choose uv, Conda, or .venv before configuring the environment.",
        )),
    }
}

fn python_in_environment(environment: &Path, provider: &str) -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if provider == "conda" {
            environment.join("python.exe")
        } else {
            environment.join("Scripts").join("python.exe")
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        environment.join("bin").join("python")
    }
}

fn environment_root_from_python(python: &Path) -> Result<PathBuf, String> {
    let parent = python
        .parent()
        .ok_or_else(|| fail("The selected Python executable has no parent directory."))?;
    let parent_name = parent
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or_default();
    if parent_name.eq_ignore_ascii_case("scripts") || parent_name.eq_ignore_ascii_case("bin") {
        parent
            .parent()
            .map(Path::to_path_buf)
            .ok_or_else(|| fail("Could not resolve the selected environment root."))
    } else {
        Ok(parent.to_path_buf())
    }
}

fn validate_environment_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if name.is_empty()
        || name.len() > 128
        || !name
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || "._-".contains(character))
    {
        return Err(fail("Enter a valid existing Conda environment name."));
    }
    Ok(name)
}

fn validate_python_executable(path: &Path) -> Result<(), String> {
    let filename = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if filename.starts_with("python") {
        Ok(())
    } else {
        Err(fail(
            "Select a Python interpreter executable, such as python.exe or bin/python.",
        ))
    }
}

fn named_conda_environment(name: &str, repository: &Path) -> Result<ResolvedEnvironment, String> {
    let name = validate_environment_name(name)?;
    let script = "import sys; print(sys.executable)";
    let output = run_process(
        "conda",
        vec![
            OsString::from("run"),
            OsString::from("--name"),
            OsString::from(name),
            OsString::from("--no-capture-output"),
            OsString::from("python"),
            OsString::from("-c"),
            OsString::from(script),
        ],
        repository,
    )?;
    let python = output
        .lines()
        .rev()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(PathBuf::from)
        .find(|candidate| candidate.is_file())
        .ok_or_else(|| fail("Conda did not report a usable Python executable for that name."))?
        .canonicalize()
        .map_err(|error| fail(format!("Could not resolve Conda Python: {error}")))?;
    let root = environment_root_from_python(&python)?;
    Ok(ResolvedEnvironment { root, python })
}

fn environment_from_path(path: &str, provider: &str) -> Result<ResolvedEnvironment, String> {
    let requested = PathBuf::from(path.trim());
    if path.trim().is_empty() || !requested.is_absolute() {
        return Err(fail("Select an absolute existing environment path."));
    }
    let requested = requested.canonicalize().map_err(|error| {
        fail(format!(
            "Could not resolve the existing environment: {error}"
        ))
    })?;
    let (root, python) = if requested.is_file() {
        validate_python_executable(&requested)?;
        let root = environment_root_from_python(&requested)?;
        (root, requested)
    } else if requested.is_dir() {
        let preferred = python_in_environment(&requested, provider);
        let alternatives = [
            preferred,
            requested.join("python.exe"),
            requested.join("Scripts").join("python.exe"),
            requested.join("bin").join("python"),
        ];
        let python = alternatives
            .into_iter()
            .find(|candidate| candidate.is_file())
            .ok_or_else(|| {
                fail("The selected environment does not contain a recognizable Python executable.")
            })?
            .canonicalize()
            .map_err(|error| fail(format!("Could not resolve environment Python: {error}")))?;
        (requested, python)
    } else {
        return Err(fail(
            "The selected environment path is not a file or directory.",
        ));
    };
    Ok(ResolvedEnvironment { root, python })
}

fn resolve_environment(
    repository: &Path,
    setup: &SetupSnapshot,
) -> Result<ResolvedEnvironment, String> {
    match setup.environment_mode.as_str() {
        "create" | "" => {
            let root = managed_environment_root(repository, &setup.environment)?;
            let python = python_in_environment(&root, &setup.environment);
            Ok(ResolvedEnvironment { root, python })
        }
        "existing" => {
            if !setup.python_path.trim().is_empty() {
                environment_from_path(&setup.python_path, &setup.environment)
            } else if !setup.environment_path.trim().is_empty() {
                environment_from_path(&setup.environment_path, &setup.environment)
            } else if setup.environment == "conda" {
                named_conda_environment(&setup.environment_name, repository)
            } else {
                Err(fail(
                    "Choose an existing environment directory or its Python executable.",
                ))
            }
        }
        _ => Err(fail("Unknown environment selection mode.")),
    }
}

fn environment_hf(environment: &ResolvedEnvironment) -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        environment.root.join("Scripts").join("hf.exe")
    }
    #[cfg(not(target_os = "windows"))]
    {
        environment.root.join("bin").join("hf")
    }
}

fn record_resolved_environment(setup: &mut SetupSnapshot, environment: &ResolvedEnvironment) {
    setup.environment_path = environment.root.to_string_lossy().to_string();
    setup.python_path = environment.python.to_string_lossy().to_string();
}

fn python_version(python: &Path, current_dir: &Path) -> Option<String> {
    let output = command_output(python, &os(&["--version"]), current_dir).ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = tail(&output.stdout);
    let stderr = tail(&output.stderr);
    let value = if stdout.is_empty() { stderr } else { stdout };
    (!value.is_empty()).then_some(value)
}

fn parsed_python_version(version: &str) -> Option<(u32, u32)> {
    let numeric = version
        .trim()
        .strip_prefix("Python ")
        .unwrap_or(version.trim())
        .split_whitespace()
        .next()?;
    let mut components = numeric.split('.');
    let major = components.next()?.parse().ok()?;
    let minor = components.next()?.parse().ok()?;
    Some((major, minor))
}

fn is_supported_python(version: &str) -> bool {
    parsed_python_version(version) == Some((3, 10))
}

fn require_supported_python(python: &Path, current_dir: &Path) -> Result<String, String> {
    let version = python_version(python, current_dir).ok_or_else(|| {
        fail(format!(
            "Could not read the Python version from {}.",
            python.display()
        ))
    })?;
    if !is_supported_python(&version) {
        return Err(fail(format!(
            "HeartMuLa requires Python 3.10; the selected interpreter reports {version}."
        )));
    }
    Ok(version)
}

fn python_distribution_healthy(
    python: &Path,
    distribution: &str,
    module: &str,
    current_dir: &Path,
) -> bool {
    const SCRIPT: &str = "import importlib, importlib.metadata, sys\ntry:\n importlib.metadata.version(sys.argv[1]); importlib.import_module(sys.argv[2])\nexcept BaseException:\n print('no')\nelse:\n print('yes')";
    run_process(
        python,
        vec![
            OsString::from("-c"),
            OsString::from(SCRIPT),
            OsString::from(distribution),
            OsString::from(module),
        ],
        current_dir,
    )
    .map(|output| output.lines().any(|line| line.trim() == "yes"))
    .unwrap_or(false)
}

fn probe_python_interpreter(
    program: &str,
    mut arguments: Vec<OsString>,
    current_dir: &Path,
) -> Option<PathBuf> {
    arguments.extend(os(&["-c", "import sys; print(sys.executable)"]));
    let output = run_process(program, arguments, current_dir).ok()?;
    let python = output
        .lines()
        .rev()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(PathBuf::from)
        .find(|candidate| candidate.is_file())?
        .canonicalize()
        .ok()?;
    validate_python_executable(&python).ok()?;
    require_supported_python(&python, current_dir).ok()?;
    Some(python)
}

fn locate_python_310(current_dir: &Path) -> Result<PathBuf, String> {
    #[cfg(target_os = "windows")]
    if let Some(python) = probe_python_interpreter("py", vec![OsString::from("-3.10")], current_dir)
    {
        return Ok(python);
    }
    if let Some(python) = probe_python_interpreter("python3.10", Vec::new(), current_dir) {
        return Ok(python);
    }
    Err(fail(
        "A Python 3.10 interpreter is required to create a standard .venv. Install Python 3.10 or select an existing compatible environment.",
    ))
}

#[tauri::command]
fn probe_environment(
    state: State<'_, HostState>,
    request: EnvironmentProbeRequest,
) -> EnvironmentProbeResponse {
    let setup = request.setup;
    let requested_repository = resolve_repository(&state, &setup).ok();
    let environment_base = requested_repository
        .as_deref()
        .filter(|path| path.is_dir())
        .unwrap_or(&state.app_data);
    let environment = match resolve_environment(environment_base, &setup) {
        Ok(environment) => environment,
        Err(detail) => {
            return EnvironmentProbeResponse {
                ready: false,
                provider: setup.environment,
                mode: setup.environment_mode,
                environment_path: setup.environment_path,
                python_path: setup.python_path,
                python_version: String::new(),
                heartlib_available: false,
                hugging_face_available: false,
                detail,
            }
        }
    };
    let neutral_directory = &state.app_data;
    if !environment.python.is_file() {
        return EnvironmentProbeResponse {
            ready: false,
            provider: setup.environment,
            mode: setup.environment_mode,
            environment_path: environment.root.to_string_lossy().to_string(),
            python_path: environment.python.to_string_lossy().to_string(),
            python_version: String::new(),
            heartlib_available: false,
            hugging_face_available: false,
            detail: "The configured environment does not contain its expected Python executable."
                .into(),
        };
    }
    let version = python_version(&environment.python, neutral_directory).unwrap_or_default();
    let supported_python = is_supported_python(&version);
    let heartlib_available = python_distribution_healthy(
        &environment.python,
        "heartlib",
        "heartlib",
        neutral_directory,
    );
    let hugging_face_available = python_distribution_healthy(
        &environment.python,
        "huggingface-hub",
        "huggingface_hub",
        neutral_directory,
    );
    let detail = if version.is_empty() {
        "The interpreter exists, but its Python version could not be read.".into()
    } else if !supported_python {
        format!("{version} detected; HeartMuLa requires Python 3.10.")
    } else if !heartlib_available {
        format!("{version} is compatible; heartlib is not installed or does not import cleanly.")
    } else {
        format!("{version} and the installed heartlib distribution are healthy.")
    };
    EnvironmentProbeResponse {
        ready: supported_python,
        provider: setup.environment,
        mode: setup.environment_mode,
        environment_path: environment.root.to_string_lossy().to_string(),
        python_path: environment.python.to_string_lossy().to_string(),
        python_version: version,
        heartlib_available,
        hugging_face_available,
        detail,
    }
}

fn candidate_from_environment(
    provider: &str,
    name: String,
    root: PathBuf,
    python: PathBuf,
    current_dir: &Path,
) -> Option<EnvironmentCandidate> {
    if !python.is_file() {
        return None;
    }
    let root = root.canonicalize().ok()?;
    let python = python.canonicalize().ok()?;
    let path = root.to_string_lossy().to_string();
    Some(EnvironmentCandidate {
        id: format!("{provider}:{path}"),
        name,
        provider: provider.into(),
        path,
        python_path: python.to_string_lossy().to_string(),
        python_version: python_version(&python, current_dir),
    })
}

#[tauri::command]
fn probe_environments(state: State<'_, HostState>) -> Vec<EnvironmentCandidate> {
    let mut candidates = Vec::new();
    let mut seen = HashSet::new();

    let conda_output = command_output("conda", &os(&["env", "list", "--json"]), &state.app_data);
    if let Ok(output) = conda_output {
        if output.status.success() {
            if let Ok(value) = serde_json::from_slice::<serde_json::Value>(&output.stdout) {
                if let Some(environments) = value.get("envs").and_then(|value| value.as_array()) {
                    for value in environments {
                        let Some(path) = value.as_str().map(PathBuf::from) else {
                            continue;
                        };
                        let name = path
                            .file_name()
                            .and_then(|value| value.to_str())
                            .unwrap_or("Conda base")
                            .to_string();
                        let python = python_in_environment(&path, "conda");
                        if let Some(candidate) =
                            candidate_from_environment("conda", name, path, python, &state.app_data)
                        {
                            if seen.insert(candidate.python_path.clone()) {
                                candidates.push(candidate);
                            }
                        }
                    }
                }
            }
        }
    }

    for (variable, provider) in [("VIRTUAL_ENV", "venv"), ("CONDA_PREFIX", "conda")] {
        let Some(path) = env::var_os(variable).map(PathBuf::from) else {
            continue;
        };
        let name = path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("Active environment")
            .to_string();
        let python = python_in_environment(&path, provider);
        if let Some(candidate) =
            candidate_from_environment(provider, name, path, python, &state.app_data)
        {
            if seen.insert(candidate.python_path.clone()) {
                candidates.push(candidate);
            }
        }
    }

    let system_output = run_process(
        "python",
        os(&["-c", "import sys; print(sys.executable)"]),
        &state.app_data,
    );
    if let Ok(output) = system_output {
        if let Some(python) = output
            .lines()
            .rev()
            .map(str::trim)
            .map(PathBuf::from)
            .find(|candidate| candidate.is_file())
        {
            if let Ok(root) = environment_root_from_python(&python) {
                if let Some(candidate) = candidate_from_environment(
                    "python",
                    "System Python".into(),
                    root,
                    python,
                    &state.app_data,
                ) {
                    if seen.insert(candidate.python_path.clone()) {
                        candidates.push(candidate);
                    }
                }
            }
        }
    }

    candidates.sort_by(|left, right| {
        left.provider
            .cmp(&right.provider)
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
    });
    candidates
}

fn command_output(
    program: impl AsRef<Path>,
    args: &[OsString],
    current_dir: &Path,
) -> Result<Output, String> {
    Command::new(program.as_ref())
        .args(args)
        .current_dir(current_dir)
        .output()
        .map_err(|error| {
            fail(format!(
                "Could not start {}: {error}",
                program.as_ref().display()
            ))
        })
}

fn tail(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    const LIMIT: usize = 1600;
    if text.len() <= LIMIT {
        text.trim().to_string()
    } else {
        text[text.len() - LIMIT..].trim().to_string()
    }
}

fn run_process(
    program: impl AsRef<Path>,
    args: Vec<OsString>,
    current_dir: &Path,
) -> Result<String, String> {
    let program = program.as_ref().to_path_buf();
    let output = command_output(&program, &args, current_dir)?;
    if output.status.success() {
        Ok(tail(&output.stdout))
    } else {
        let stderr = tail(&output.stderr);
        let stdout = tail(&output.stdout);
        Err(fail(format!(
            "{} exited with {}. {}{}",
            program.display(),
            output.status,
            stderr,
            if stdout.is_empty() {
                String::new()
            } else {
                format!("\n{stdout}")
            }
        )))
    }
}

fn os(values: &[&str]) -> Vec<OsString> {
    values.iter().map(OsString::from).collect()
}

fn validate_setup_step(step: &str) -> Result<(), String> {
    if ["repoReady", "envReady", "installReady", "modelReady"].contains(&step) {
        Ok(())
    } else {
        Err(fail("Unknown setup operation."))
    }
}

fn gallery_directory(repository: &Path, gallery_path: &str) -> Result<PathBuf, String> {
    let requested = gallery_path.trim();
    let path = if requested.is_empty() || requested == "Gallery" {
        repository.join("Gallery")
    } else {
        let candidate = PathBuf::from(requested);
        if candidate.is_absolute() {
            candidate
        } else {
            repository.join(candidate)
        }
    };
    fs::create_dir_all(&path)
        .map_err(|error| fail(format!("Could not create Gallery directory: {error}")))?;
    if !path.is_dir() {
        return Err(fail("The configured Gallery location is not a directory."));
    }
    path.canonicalize()
        .map_err(|error| fail(format!("Could not resolve Gallery directory: {error}")))
}

fn clone_or_attach(
    state: &HostState,
    setup: &mut SetupSnapshot,
) -> Result<(PathBuf, String), String> {
    let repository = resolve_repository(state, setup)?;
    match setup.source.as_str() {
        "clone" => {
            if repository.exists() {
                verify_repository(&repository)?;
                setup.repository_path = repository.to_string_lossy().to_string();
                setup.repo_ready = true;
                let (generator, language_model, codec) = checkpoint_status(&repository);
                setup.model_ready = generator && language_model && codec;
                return Ok((
                    repository,
                    "Official HeartMuLa repository is already validated.".into(),
                ));
            }
            if let Some(parent) = repository.parent() {
                fs::create_dir_all(parent).map_err(|error| {
                    fail(format!("Could not create repository parent: {error}"))
                })?;
            }
            let destination = repository.clone().into_os_string();
            run_process(
                "git",
                vec![
                    OsString::from("clone"),
                    OsString::from(OFFICIAL_REPOSITORY),
                    destination,
                ],
                repository.parent().unwrap_or(Path::new(".")),
            )?;
        }
        "attach" => verify_repository(&repository)?,
        _ => {
            return Err(fail(
                "Choose an official clone or a local HeartMuLa checkout.",
            ))
        }
    }
    let repository = repository
        .canonicalize()
        .map_err(|error| fail(format!("Could not resolve repository: {error}")))?;
    verify_repository(&repository)?;
    setup.repository_path = repository.to_string_lossy().to_string();
    setup.repo_ready = true;
    let (generator, language_model, codec) = checkpoint_status(&repository);
    setup.model_ready = generator && language_model && codec;
    Ok((repository, "HeartMuLa repository validated.".into()))
}

fn create_environment(repository: &Path, setup: &mut SetupSnapshot) -> Result<String, String> {
    verify_repository(repository)?;
    setup.repo_ready = true;
    let environment = resolve_environment(repository, setup)?;
    if environment.python.is_file() {
        let version = require_supported_python(&environment.python, &environment.root)?;
        record_resolved_environment(setup, &environment);
        setup.env_ready = true;
        return Ok(if setup.environment_mode == "existing" {
            format!("Existing {version} environment resolved and verified.")
        } else {
            format!("Managed {version} environment is already available.")
        });
    }
    if setup.environment_mode == "existing" {
        return Err(fail(
            "The selected existing environment does not contain a usable Python executable.",
        ));
    }
    if environment.root.exists() {
        return Err(fail("The environment path exists but does not contain the expected Python. Choose a different provider or repair it manually; the host will not delete it."));
    }
    match setup.environment.as_str() {
        "uv" => {
            run_process(
                "uv",
                vec![
                    OsString::from("venv"),
                    OsString::from("--python"),
                    OsString::from("3.10"),
                    environment.root.clone().into_os_string(),
                ],
                repository,
            )?;
        }
        "conda" => {
            run_process(
                "conda",
                vec![
                    OsString::from("create"),
                    OsString::from("--yes"),
                    OsString::from("--prefix"),
                    environment.root.clone().into_os_string(),
                    OsString::from("python=3.10"),
                    OsString::from("pip"),
                ],
                repository,
            )?;
        }
        "venv" => {
            let base_python = locate_python_310(repository)?;
            run_process(
                &base_python,
                vec![
                    OsString::from("-m"),
                    OsString::from("venv"),
                    environment.root.clone().into_os_string(),
                ],
                repository,
            )?;
        }
        _ => return Err(fail("Unknown environment provider.")),
    }
    if !environment.python.is_file() {
        return Err(fail(
            "The environment command completed without creating its expected Python executable.",
        ));
    }
    let version = require_supported_python(&environment.python, &environment.root)?;
    record_resolved_environment(setup, &environment);
    setup.env_ready = true;
    Ok(format!("Isolated {version} environment created."))
}

fn install_dependencies(repository: &Path, setup: &mut SetupSnapshot) -> Result<String, String> {
    verify_repository(repository)?;
    setup.repo_ready = true;
    let environment = resolve_environment(repository, setup)?;
    if !environment.python.is_file() {
        return Err(fail(
            "Create the selected environment before installing dependencies.",
        ));
    }
    require_supported_python(&environment.python, &environment.root)?;
    record_resolved_environment(setup, &environment);
    setup.env_ready = true;
    run_process(
        &environment.python,
        os(&["-m", "pip", "install", "--upgrade", "pip"]),
        repository,
    )?;
    run_process(
        &environment.python,
        vec![
            OsString::from("-m"),
            OsString::from("pip"),
            OsString::from("install"),
            OsString::from("--editable"),
            repository.to_path_buf().into_os_string(),
        ],
        repository,
    )?;
    run_process(
        &environment.python,
        os(&["-m", "pip", "install", "--upgrade", "huggingface_hub"]),
        repository,
    )?;
    if !python_distribution_healthy(
        &environment.python,
        "heartlib",
        "heartlib",
        &environment.root,
    ) {
        return Err(fail(
            "heartlib installation completed, but its distribution metadata or import health check failed.",
        ));
    }
    if !python_distribution_healthy(
        &environment.python,
        "huggingface-hub",
        "huggingface_hub",
        &environment.root,
    ) {
        return Err(fail(
            "Hugging Face installation completed, but its distribution metadata or import health check failed.",
        ));
    }
    setup.install_ready = true;
    Ok("heartlib and the Hugging Face downloader installed and import-checked.".into())
}

fn download_models(repository: &Path, setup: &mut SetupSnapshot) -> Result<String, String> {
    let environment = resolve_environment(repository, setup)?;
    require_supported_python(&environment.python, &environment.root)?;
    let hf = environment_hf(&environment);
    if !hf.is_file() {
        return Err(fail("Install dependencies before downloading checkpoints."));
    }
    setup.repo_ready = true;
    setup.env_ready = true;
    setup.install_ready = true;
    record_resolved_environment(setup, &environment);
    let checkpoint_root = repository.join("ckpt");
    fs::create_dir_all(&checkpoint_root)
        .map_err(|error| fail(format!("Could not create checkpoint directory: {error}")))?;
    run_process(
        &hf,
        vec![
            OsString::from("download"),
            OsString::from("--local-dir"),
            checkpoint_root.clone().into_os_string(),
            OsString::from("HeartMuLa/HeartMuLaGen"),
        ],
        repository,
    )?;
    run_process(
        &hf,
        vec![
            OsString::from("download"),
            OsString::from("--local-dir"),
            checkpoint_root.join("HeartMuLa-oss-3B").into_os_string(),
            OsString::from("HeartMuLa/HeartMuLa-oss-3B-happy-new-year"),
        ],
        repository,
    )?;
    run_process(
        &hf,
        vec![
            OsString::from("download"),
            OsString::from("--local-dir"),
            checkpoint_root.join("HeartCodec-oss").into_os_string(),
            OsString::from("HeartMuLa/HeartCodec-oss-20260123"),
        ],
        repository,
    )?;
    if !checkpoint_root.join("gen_config.json").is_file()
        || !checkpoint_root.join("tokenizer.json").is_file()
        || !checkpoint_root.join("HeartMuLa-oss-3B").is_dir()
        || !checkpoint_root.join("HeartCodec-oss").is_dir()
    {
        return Err(fail(
            "The downloaded checkpoint layout is incomplete. Open Jobs for command output.",
        ));
    }
    setup.model_ready = true;
    Ok("Official HeartMuLa generator and codec checkpoints downloaded and verified.".into())
}

#[tauri::command]
fn run_setup_step(
    state: State<'_, HostState>,
    request: SetupRequest,
) -> Result<SetupResponse, String> {
    validate_setup_step(&request.step)?;
    let mut setup = request.setup;
    let (repository, detail) = match request.step.as_str() {
        "repoReady" => clone_or_attach(&state, &mut setup)?,
        "envReady" => {
            let repository = resolve_repository(&state, &setup)?
                .canonicalize()
                .map_err(|error| fail(format!("Could not resolve repository: {error}")))?;
            let detail = create_environment(&repository, &mut setup)?;
            (repository, detail)
        }
        "installReady" => {
            let repository = resolve_repository(&state, &setup)?
                .canonicalize()
                .map_err(|error| fail(format!("Could not resolve repository: {error}")))?;
            let detail = install_dependencies(&repository, &mut setup)?;
            (repository, detail)
        }
        "modelReady" => {
            let repository = resolve_repository(&state, &setup)?
                .canonicalize()
                .map_err(|error| fail(format!("Could not resolve repository: {error}")))?;
            let detail = download_models(&repository, &mut setup)?;
            (repository, detail)
        }
        _ => unreachable!(),
    };
    let gallery = gallery_directory(&repository, &request.gallery_path)?;
    Ok(SetupResponse {
        setup,
        repository_path: repository.to_string_lossy().to_string(),
        gallery_path: gallery.to_string_lossy().to_string(),
        detail,
    })
}

fn torch_cuda_available(python: &Path, current_dir: &Path) -> Result<bool, String> {
    let output = run_process(
        python,
        os(&[
            "-c",
            "import torch; print('yes' if torch.cuda.is_available() and torch.cuda.device_count() > 0 else 'no')",
        ]),
        current_dir,
    )
    .map_err(|error| fail(format!("Could not probe PyTorch CUDA availability: {error}")))?;
    Ok(output.lines().any(|line| line.trim() == "yes"))
}

fn device_for(runtime: &str, python: &Path, current_dir: &Path) -> Result<&'static str, String> {
    match runtime {
        "auto" => Ok(if torch_cuda_available(python, current_dir).unwrap_or(false) {
            "cuda"
        } else {
            "cpu"
        }),
        "cuda-0" => match torch_cuda_available(python, current_dir) {
            Ok(true) => Ok("cuda:0"),
            Ok(false) => Err(fail(
                "CUDA:0 was selected, but PyTorch cannot access a CUDA device in the configured environment.",
            )),
            Err(error) => Err(fail(format!(
                "CUDA:0 was selected, but its availability could not be verified. {error}"
            ))),
        },
        "cpu" => Ok("cpu"),
        _ => Err(fail("Unknown runtime target.")),
    }
}

fn clean_title(tags: &[String]) -> String {
    let raw = tags.first().map(String::as_str).unwrap_or("HeartMuLa");
    let title: String = raw
        .chars()
        .filter(|character| {
            character.is_alphanumeric()
                || *character == ' '
                || *character == '-'
                || *character == '_'
        })
        .take(48)
        .collect();
    if title.trim().is_empty() {
        "HeartMuLa".into()
    } else {
        title.trim().to_string()
    }
}

fn provenance_path(output: &Path) -> PathBuf {
    output.with_extension("heartmula.json")
}

fn create_staging_inputs(gallery: &Path, request_id: u128) -> Result<StagingInputs, String> {
    let staging_root = gallery.join(".heartmula-staging");
    fs::create_dir_all(&staging_root)
        .map_err(|error| fail(format!("Could not create generation staging root: {error}")))?;
    for sequence in 0..10_000_u32 {
        let name = if sequence == 0 {
            request_id.to_string()
        } else {
            format!("{request_id}-{sequence}")
        };
        let directory = staging_root.join(name);
        match fs::create_dir(&directory) {
            Ok(()) => {
                return Ok(StagingInputs {
                    lyrics: directory.join("lyrics.txt"),
                    tags: directory.join("tags.txt"),
                    directory,
                })
            }
            Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
            Err(error) => {
                return Err(fail(format!(
                    "Could not create per-job staging directory: {error}"
                )))
            }
        }
    }
    Err(fail(
        "Could not allocate a unique per-job staging directory.",
    ))
}

fn reserve_output(gallery: &Path, request_id: u128, title: &str) -> Result<ReservedOutput, String> {
    let title = title.replace(' ', "-");
    for sequence in 0..10_000_u32 {
        let filename = if sequence == 0 {
            format!("{request_id}-{title}.mp3")
        } else {
            format!("{request_id}-{title}-{sequence}.mp3")
        };
        let path = gallery.join(filename);
        if provenance_path(&path).exists() {
            continue;
        }
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => {
                drop(file);
                if provenance_path(&path).exists() {
                    let _ = fs::remove_file(&path);
                    continue;
                }
                return Ok(ReservedOutput { path, keep: false });
            }
            Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
            Err(error) => {
                return Err(fail(format!(
                    "Could not reserve a unique Gallery output: {error}"
                )))
            }
        }
    }
    Err(fail("Could not reserve a unique Gallery filename."))
}

fn write_provenance_atomic(
    output: &Path,
    request_id: u128,
    data: &[u8],
) -> Result<PathBuf, String> {
    let sidecar = provenance_path(output);
    if sidecar.exists() {
        return Err(fail(
            "The provenance destination already exists; no existing file was overwritten.",
        ));
    }
    let filename = sidecar
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| fail("Could not construct a provenance filename."))?;
    let parent = sidecar
        .parent()
        .ok_or_else(|| fail("Could not resolve the provenance directory."))?;
    let mut temporary_path = None;
    for sequence in 0..10_000_u32 {
        let candidate = parent.join(format!(".{filename}.{request_id}-{sequence}.tmp"));
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&candidate)
        {
            Ok(mut file) => {
                if let Err(error) = file.write_all(data).and_then(|()| file.sync_all()) {
                    drop(file);
                    let _ = fs::remove_file(&candidate);
                    return Err(fail(format!(
                        "Could not write the provenance temporary file: {error}"
                    )));
                }
                drop(file);
                temporary_path = Some(candidate);
                break;
            }
            Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
            Err(error) => {
                return Err(fail(format!(
                    "Could not create the provenance temporary file: {error}"
                )))
            }
        }
    }
    let temporary = temporary_path
        .ok_or_else(|| fail("Could not allocate a unique provenance temporary file."))?;
    if sidecar.exists() {
        let _ = fs::remove_file(&temporary);
        return Err(fail(
            "The provenance destination appeared during generation; no existing file was overwritten.",
        ));
    }
    if let Err(error) = fs::rename(&temporary, &sidecar) {
        let _ = fs::remove_file(&temporary);
        return Err(fail(format!(
            "Could not atomically publish track provenance: {error}"
        )));
    }
    Ok(sidecar)
}

#[tauri::command]
fn generate_music(
    app: tauri::AppHandle,
    state: State<'_, HostState>,
    request: GenerationRequest,
) -> Result<GenerationResponse, String> {
    if request.lyrics.trim().is_empty() {
        return Err(fail("Add lyrics before starting a generation."));
    }
    if !(60..=240).contains(&request.duration_seconds)
        || !(10..=100).contains(&request.top_k)
        || !(0.2..=1.6).contains(&request.temperature)
        || !(1.0..=4.0).contains(&request.cfg_scale)
    {
        return Err(fail(
            "Generation parameters are outside the supported Studio range.",
        ));
    }
    let repository = resolve_repository(&state, &request.setup)?
        .canonicalize()
        .map_err(|error| fail(format!("Could not resolve repository: {error}")))?;
    verify_repository(&repository)?;
    let environment = resolve_environment(&repository, &request.setup)?;
    if !environment.python.is_file() || !request.setup.install_ready || !request.setup.model_ready {
        return Err(fail(
            "Complete environment, dependency, and checkpoint setup before generating.",
        ));
    }
    require_supported_python(&environment.python, &environment.root)?;
    let checkpoint_root = repository.join("ckpt");
    if !checkpoint_root.is_dir() {
        return Err(fail("The configured checkpoint directory is missing."));
    }
    let gallery = gallery_directory(&repository, &request.gallery_path)?;
    let request_id = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| fail(format!("System clock error: {error}")))?
        .as_millis();
    let staging_inputs = create_staging_inputs(&gallery, request_id)?;
    fs::write(&staging_inputs.lyrics, &request.lyrics)
        .map_err(|error| fail(format!("Could not write lyrics snapshot: {error}")))?;
    fs::write(&staging_inputs.tags, request.tags.join(","))
        .map_err(|error| fail(format!("Could not write tags snapshot: {error}")))?;
    let title = clean_title(&request.tags);
    let reserved_output = reserve_output(&gallery, request_id, &title)?;
    let device = device_for(&request.runtime, &environment.python, &repository)?;
    let length_ms = request.duration_seconds.saturating_mul(1000);
    let args = vec![
        OsString::from("examples/run_music_generation.py"),
        OsString::from("--model_path"),
        checkpoint_root.into_os_string(),
        OsString::from("--version"),
        OsString::from("3B"),
        OsString::from("--lyrics"),
        staging_inputs.lyrics.clone().into_os_string(),
        OsString::from("--tags"),
        staging_inputs.tags.clone().into_os_string(),
        OsString::from("--save_path"),
        reserved_output.path.clone().into_os_string(),
        OsString::from("--max_audio_length_ms"),
        OsString::from(length_ms.to_string()),
        OsString::from("--topk"),
        OsString::from(request.top_k.to_string()),
        OsString::from("--temperature"),
        OsString::from(request.temperature.to_string()),
        OsString::from("--cfg_scale"),
        OsString::from(request.cfg_scale.to_string()),
        OsString::from("--mula_device"),
        OsString::from(device),
        OsString::from("--codec_device"),
        OsString::from(device),
        OsString::from("--lazy_load"),
        OsString::from(if device == "cpu" { "true" } else { "false" }),
    ];
    run_process(&environment.python, args, &repository)?;
    if fs::metadata(&reserved_output.path)
        .map(|metadata| !metadata.is_file() || metadata.len() == 0)
        .unwrap_or(true)
    {
        return Err(fail(
            "HeartMuLa completed without creating a non-empty output file.",
        ));
    }
    let sidecar = TrackSidecar {
        title: &title,
        lyrics: &request.lyrics,
        tags: &request.tags,
        model: "HeartMuLa OSS 3B",
        max_audio_length_ms: length_ms,
        top_k: request.top_k,
        temperature: request.temperature,
        cfg_scale: request.cfg_scale,
        runtime: &request.runtime,
    };
    let sidecar_data = serde_json::to_string_pretty(&sidecar)
        .map_err(|error| fail(format!("Could not serialize track provenance: {error}")))?;
    app.asset_protocol_scope()
        .allow_file(&reserved_output.path)
        .map_err(|error| {
            fail(format!(
                "Could not authorize generated audio for playback: {error}"
            ))
        })?;
    write_provenance_atomic(&reserved_output.path, request_id, sidecar_data.as_bytes())?;
    let output = reserved_output.commit();
    Ok(GenerationResponse {
        output_path: output.to_string_lossy().to_string(),
        title,
        duration_seconds: request.duration_seconds,
    })
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let app_data = app.path().app_local_data_dir()?;
            fs::create_dir_all(&app_data)?;
            app.manage(HostState { app_data });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            probe_repository,
            probe_environment,
            probe_environments,
            run_setup_step,
            generate_music
        ])
        .run(tauri::generate_context!())
        .expect("error while running HeartMuLa WebUI");
}
