use std::{collections::HashMap, sync::Mutex};

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    AppHandle, Emitter, Manager, State,
};
use tauri_plugin_opener::OpenerExt;

#[derive(Default)]
pub struct MenuState {
    update: Mutex<Option<MenuItem<tauri::Wry>>>,
    zoom_steps: Mutex<i32>,
}

#[tauri::command]
pub fn desktop_menu_set(
    app: AppHandle,
    state: State<'_, MenuState>,
    labels: HashMap<String, String>,
    update_enabled: bool,
) -> tauri::Result<()> {
    let label = |id: &'static str| labels.get(id).map_or(id, String::as_str);
    let item = |id, shortcut: Option<&str>| MenuItem::with_id(&app, id, label(id), true, shortcut);
    let submenu = |id| Submenu::with_id(&app, id, label(id), true);
    let separator = || PredefinedMenuItem::separator(&app);
    let update = MenuItem::with_id(
        &app,
        "update",
        label("update"),
        update_enabled,
        None::<&str>,
    )?;
    let about = item("about", None)?;
    let settings = item("settings", Some("CmdOrCtrl+Comma"))?;
    let quit = item(
        "quit",
        Some(if cfg!(target_os = "macos") {
            "Cmd+Q"
        } else {
            "Alt+F4"
        }),
    )?;
    let menu = Menu::new(&app)?;

    #[cfg(target_os = "macos")]
    {
        let application = submenu("Datamorph")?;
        application.append_items(&[
            &about,
            &update,
            &separator()?,
            &settings,
            &separator()?,
            &PredefinedMenuItem::hide(&app, Some(label("hide")))?,
            &PredefinedMenuItem::hide_others(&app, Some(label("hide-others")))?,
            &PredefinedMenuItem::show_all(&app, Some(label("show-all")))?,
            &separator()?,
            &quit,
        ])?;
        menu.append(&application)?;
    }

    let file = submenu("file")?;
    file.append_items(&[
        &item("new-tab", Some("CmdOrCtrl+T"))?,
        &item("open", Some("CmdOrCtrl+O"))?,
        &item("save", Some("CmdOrCtrl+S"))?,
        &item("save-as", Some("CmdOrCtrl+Shift+S"))?,
        &item("close-tab", Some("CmdOrCtrl+W"))?,
    ])?;
    #[cfg(not(target_os = "macos"))]
    file.append_items(&[&separator()?, &settings, &quit])?;

    let edit = submenu("edit")?;
    #[cfg(target_os = "macos")]
    edit.append_items(&[
        &PredefinedMenuItem::undo(&app, Some(label("undo")))?,
        &PredefinedMenuItem::redo(&app, Some(label("redo")))?,
        &separator()?,
        &PredefinedMenuItem::cut(&app, Some(label("cut")))?,
        &PredefinedMenuItem::copy(&app, Some(label("copy")))?,
        &PredefinedMenuItem::paste(&app, Some(label("paste")))?,
        &PredefinedMenuItem::select_all(&app, Some(label("select-all")))?,
    ])?;
    // The WebView already handles its own edit accelerators on Windows/Linux.
    // Menu clicks dispatch to the focused editor without intercepting those keys.
    #[cfg(not(target_os = "macos"))]
    edit.append_items(&[
        &item("undo", None)?,
        &item("redo", None)?,
        &separator()?,
        &item("cut", None)?,
        &item("copy", None)?,
        &item("paste", None)?,
        &item("select-all", None)?,
    ])?;

    let view = submenu("view")?;
    view.append_items(&[
        &item("zoom-in", Some("CmdOrCtrl+Equal"))?,
        &item("zoom-out", Some("CmdOrCtrl+Minus"))?,
        &item("zoom-reset", Some("CmdOrCtrl+0"))?,
        &separator()?,
        &item(
            "fullscreen",
            Some(if cfg!(target_os = "macos") {
                "Ctrl+Cmd+F"
            } else {
                "F11"
            }),
        )?,
    ])?;
    let window = submenu("window")?;
    window.append_items(&[
        &item(
            "minimize",
            if cfg!(target_os = "macos") {
                Some("Cmd+M")
            } else {
                None
            },
        )?,
        &item("maximize", None)?,
        &item("switch-window", None)?,
    ])?;
    let help = submenu("help")?;
    help.append_items(&[
        &item("docs", None)?,
        &item("repository", None)?,
        &item("feedback", None)?,
        &item("data-directory", None)?,
    ])?;
    #[cfg(not(target_os = "macos"))]
    help.append_items(&[&separator()?, &about, &update])?;

    menu.append_items(&[&file, &edit, &view, &window, &help])?;
    app.set_menu(menu)?;
    #[cfg(target_os = "macos")]
    {
        window.set_as_windows_menu_for_nsapp()?;
        help.set_as_help_menu_for_nsapp()?;
    }
    *state.update.lock().unwrap() = Some(update);
    Ok(())
}

#[tauri::command]
pub fn desktop_menu_update(
    state: State<'_, MenuState>,
    label: String,
    enabled: bool,
) -> tauri::Result<()> {
    let update = state.update.lock().unwrap().clone();
    if let Some(update) = update {
        update.set_text(label)?;
        update.set_enabled(enabled)?;
    }
    Ok(())
}

pub fn dispatch(app: &AppHandle, id: &str) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let result = match id {
        "quit" => window.close(),
        "fullscreen" => window
            .is_fullscreen()
            .and_then(|current| window.set_fullscreen(!current)),
        "minimize" => window.minimize(),
        "maximize" => window.is_maximized().and_then(|current| {
            if current {
                window.unmaximize()
            } else {
                window.maximize()
            }
        }),
        "switch-window" => window
            .show()
            .and_then(|_| window.unminimize())
            .and_then(|_| window.set_focus()),
        "zoom-in" | "zoom-out" | "zoom-reset" => {
            let state = app.state::<MenuState>();
            let mut steps = state.zoom_steps.lock().unwrap();
            *steps = match id {
                "zoom-in" => (*steps + 1).min(5),
                "zoom-out" => (*steps - 1).max(-4),
                _ => 0,
            };
            window.set_zoom(1.0 + f64::from(*steps) * 0.1)
        }
        "data-directory" => {
            if let Ok(path) = app.path().app_data_dir() {
                if std::fs::create_dir_all(&path).is_ok()
                    && app
                        .opener()
                        .open_path(path.to_string_lossy(), None::<&str>)
                        .is_ok()
                {
                    return;
                }
            }
            window.emit("desktop://menu", "data-directory-error")
        }
        _ => window.emit("desktop://menu", id),
    };
    if let Err(error) = result {
        eprintln!("Desktop menu {id}: {error}");
    }
}
