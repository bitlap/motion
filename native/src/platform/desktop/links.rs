use std::process::Command;

// 只允许打开项目和维护者链接，避免 IPC 被用于启动任意 URL 或本机程序。
#[tauri::command]
pub fn open_project_url(url: String) -> Result<(), String> {
    if url != "https://github.com/bitlap" && !url.starts_with("https://github.com/bitlap/") {
        return Err("Only Motion project links are allowed".into());
    }
    open_url(url)
}

pub(super) fn open_url(url: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let program = "/usr/bin/open";
    #[cfg(target_os = "windows")]
    let program = "explorer.exe";
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let program = "xdg-open";
    Command::new(program)
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}
