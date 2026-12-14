use std::{
    env::consts::{ARCH, OS},
    sync::{Arc, Mutex},
    time::Duration,
};

use base64::{engine::general_purpose::STANDARD, Engine};
use semver::Version;
use serde::Serialize;
use tauri::{ipc::Channel, utils::config::BundleType, AppHandle, State};
use tauri_plugin_updater::{Error, Update, UpdaterExt};
use tokio::sync::{oneshot, Mutex as AsyncMutex};

const RELEASES: &str = "https://github.com/fevrax/datamorph/releases/download";

#[derive(Default)]
pub struct DesktopUpdater {
    task: AsyncMutex<UpdateTask>,
    cancel: Mutex<Option<oneshot::Sender<()>>>,
}

#[derive(Default)]
struct UpdateTask {
    update: Option<Update>,
    downloaded: Option<Vec<u8>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateEnvironment {
    version: String,
    os: &'static str,
    arch: &'static str,
    mode: &'static str,
}

fn update_target(app: &AppHandle) -> Option<(String, String)> {
    let (platform, triple, extension) = match (OS, ARCH) {
        ("macos", "x86_64" | "aarch64") => ("darwin", "apple-darwin", "app.tar.gz"),
        ("windows", "x86_64" | "aarch64") => ("windows", "pc-windows-msvc", "exe"),
        ("linux", "x86_64") if is_appimage(app) => ("linux", "unknown-linux-gnu", "AppImage"),
        _ => return None,
    };
    let kind = match extension {
        "exe" => "-nsis",
        "AppImage" => "-appimage",
        _ => "",
    };
    Some((
        format!("{platform}-{ARCH}{kind}"),
        format!("{ARCH}-{triple}.{extension}"),
    ))
}

fn is_appimage(_app: &AppHandle) -> bool {
    #[cfg(target_os = "linux")]
    {
        use tauri::Manager;
        _app.env().appimage.is_some()
            && !matches!(
                tauri::utils::platform::bundle_type(),
                Some(BundleType::Deb | BundleType::Rpm)
            )
    }
    #[cfg(not(target_os = "linux"))]
    false
}

fn environment(app: &AppHandle) -> UpdateEnvironment {
    let version = &app.package_info().version;
    let key_configured = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|config| config["pubkey"].as_str())
        .is_some_and(|key| !key.is_empty());
    let mode = if cfg!(dev) || version.to_string() == "0.0.0" || !stable(version) {
        "development"
    } else if update_target(app).is_some() && key_configured {
        "native"
    } else {
        "manual"
    };
    UpdateEnvironment {
        version: version.to_string(),
        os: OS,
        arch: ARCH,
        mode,
    }
}

#[tauri::command]
pub fn desktop_update_environment(app: AppHandle) -> UpdateEnvironment {
    environment(&app)
}

#[derive(Serialize)]
pub struct CheckResult {
    status: &'static str,
    version: String,
    notes: Option<String>,
}

fn stable(version: &Version) -> bool {
    version.pre.is_empty() && version.build.is_empty()
}

fn signature_binds_filename(encoded: &str, filename: &str) -> bool {
    let Ok(bytes) = STANDARD.decode(encoded) else {
        return false;
    };
    let Ok(document) = std::str::from_utf8(&bytes) else {
        return false;
    };
    let Some(comment) = document
        .lines()
        .nth(2)
        .and_then(|line| line.strip_prefix("trusted comment: "))
    else {
        return false;
    };
    let mut fields = comment
        .split('\t')
        .filter_map(|field| field.strip_prefix("file:"));
    fields.next() == Some(filename) && fields.next().is_none()
}

fn update_error(error: Error) -> &'static str {
    eprintln!("Desktop updater: {error}");
    match error {
        Error::Reqwest(error) if error.is_timeout() => "timeout",
        Error::Reqwest(_) | Error::Network(_) => "network",
        Error::Io(error) if error.raw_os_error() == Some(if cfg!(windows) { 112 } else { 28 }) => {
            "disk"
        }
        Error::Io(error) if error.kind() == std::io::ErrorKind::PermissionDenied => "permission",
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::MissingSignedVersion
        | Error::SignedVersionMismatch { .. } => "signature",
        _ => "invalid",
    }
}

#[tauri::command]
pub async fn desktop_update_check(
    app: AppHandle,
    state: State<'_, DesktopUpdater>,
) -> Result<CheckResult, &'static str> {
    let mut task = state.task.try_lock().map_err(|_| "busy")?;
    if environment(&app).mode != "native" || task.downloaded.is_some() {
        return Err("unavailable");
    }
    let (target, suffix) = update_target(&app).ok_or("unavailable")?;
    let observed = Arc::new(Mutex::new(None));
    let check_version = observed.clone();
    let mut update = app
        .updater_builder()
        .target(target)
        .timeout(Duration::from_secs(12))
        .version_comparator(move |current, release| {
            let valid = stable(&release.version) && release.version > current;
            *check_version.lock().unwrap() = Some(release.version);
            valid
        })
        .build()
        .map_err(update_error)?
        .check()
        .await
        .map_err(update_error)?;
    let observed = observed.lock().unwrap().take().ok_or("invalid")?;
    if !stable(&observed) {
        return Err("invalid");
    }
    let version = observed.to_string();
    if let Some(update) = &mut update {
        let filename = format!("Datamorph_{version}_{suffix}");
        let expected_url = if app.config().identifier == "com.fevrax.datamorph.updatertest" {
            let endpoint = app.config().plugins.0["updater"]["endpoints"][0]
                .as_str()
                .ok_or("invalid")?;
            format!(
                "{}/{filename}",
                endpoint.strip_suffix("/latest.json").ok_or("invalid")?
            )
        } else {
            format!("{RELEASES}/v{version}/{filename}")
        };
        if update.download_url.as_str() != expected_url
            || !signature_binds_filename(&update.signature, &filename)
        {
            return Err("invalid");
        }
        // The filename is part of the trusted Minisign comment, which the updater
        // authenticates along with the package bytes before they become installable.
        update.timeout = Some(Duration::from_secs(30 * 60));
    }
    let notes = update.as_ref().and_then(|update| update.body.clone());
    let status = if update.is_some() {
        "available"
    } else if &observed < &app.package_info().version {
        "ahead"
    } else {
        "current"
    };
    task.update = update;
    Ok(CheckResult {
        status,
        version,
        notes,
    })
}

#[derive(Clone, Serialize)]
pub struct Progress {
    downloaded: u64,
    total: Option<u64>,
}

#[tauri::command]
pub async fn desktop_update_download(
    state: State<'_, DesktopUpdater>,
    progress: Channel<Progress>,
) -> Result<bool, &'static str> {
    let mut task = state.task.try_lock().map_err(|_| "busy")?;
    if task.downloaded.is_some() {
        return Ok(true);
    }
    let update = task.update.as_ref().ok_or("unavailable")?;
    let (cancel, cancelled) = oneshot::channel();
    *state.cancel.lock().unwrap() = Some(cancel);
    let _ = progress.send(Progress {
        downloaded: 0,
        total: None,
    });
    let mut downloaded = 0;
    let mut last_report = std::time::Instant::now() - Duration::from_secs(1);
    let mut total = None;
    let result = tokio::select! {
        biased;
        _ = cancelled => Ok(None),
        result = update.download(|chunk, length| {
            downloaded += chunk as u64;
            total = length;
            if last_report.elapsed() >= Duration::from_millis(200) {
                let _ = progress.send(Progress { downloaded, total: length });
                last_report = std::time::Instant::now();
            }
        }, || {}) => result.map(Some).map_err(update_error),
    };
    state.cancel.lock().unwrap().take();
    task.downloaded = result?;
    if task.downloaded.is_some() {
        let _ = progress.send(Progress { downloaded, total });
    }
    Ok(task.downloaded.is_some())
}

#[tauri::command]
pub fn desktop_update_cancel(state: State<'_, DesktopUpdater>) {
    if let Some(cancel) = state.cancel.lock().unwrap().take() {
        let _ = cancel.send(());
    }
}

#[tauri::command]
pub async fn desktop_update_install(
    app: AppHandle,
    state: State<'_, DesktopUpdater>,
) -> Result<(), &'static str> {
    let task = state.task.try_lock().map_err(|_| "busy")?;
    let update = task.update.as_ref().ok_or("unavailable")?;
    let bytes = task.downloaded.as_ref().ok_or("unavailable")?;
    #[cfg(target_os = "macos")]
    {
        let executable = std::env::current_exe().map_err(|_| "permission")?;
        if executable.starts_with("/Volumes") {
            let directory = executable.ancestors().nth(4).ok_or("permission")?;
            tempfile::tempfile_in(directory).map_err(|error| {
                if error.kind() == std::io::ErrorKind::ReadOnlyFilesystem {
                    "dmg"
                } else {
                    update_error(Error::Io(error))
                }
            })?;
        }
    }
    if matches!(
        tauri::utils::platform::bundle_type(),
        Some(BundleType::Deb | BundleType::Rpm)
    ) {
        return Err("unavailable");
    }
    update.install(bytes).map_err(|error| {
        let kind = update_error(error);
        if kind == "invalid" {
            "install"
        } else {
            kind
        }
    })?;
    app.request_restart();
    Ok(())
}
