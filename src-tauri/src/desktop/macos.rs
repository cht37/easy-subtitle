//! Native menu shortcuts and Finder "Open With" requests.
use std::{path::PathBuf, sync::Mutex};
use tauri::{
    menu::{AboutMetadata, Menu, MenuItem, SubmenuBuilder, HELP_SUBMENU_ID, WINDOW_SUBMENU_ID},
    AppHandle, Emitter, Manager, State,
};

pub(super) fn menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let action = |id: &str, label: &str, key: &str| {
        MenuItem::with_id(app, format!("studio-{id}"), label, true, Some(key))
    };
    let application = SubmenuBuilder::new(app, "EZ Subtitle")
        .about_with_text(
            "关于 EZ Subtitle",
            Some(AboutMetadata {
                name: Some("EZ Subtitle".into()),
                version: Some(app.package_info().version.to_string()),
                ..Default::default()
            }),
        )
        .separator()
        .item(&action("models", "本机识别模型…", "Cmd+,")?)
        .separator()
        .services_with_text("服务")
        .separator()
        .hide_with_text("隐藏 EZ Subtitle")
        .hide_others_with_text("隐藏其他")
        .show_all_with_text("全部显示")
        .separator()
        .quit_with_text("退出 EZ Subtitle")
        .build()?;
    let file = SubmenuBuilder::new(app, "文件")
        .item(&action("new", "新建文稿…", "Cmd+N")?)
        .item(&action("open", "导入素材…", "Cmd+O")?)
        .item(&action("batch", "批量识别…", "Cmd+Shift+O")?)
        .text("studio-projects", "全部项目…")
        .separator()
        .item(&action("export", "导出字幕…", "Cmd+E")?)
        .separator()
        .close_window_with_text("关闭窗口")
        .build()?;
    let edit = SubmenuBuilder::new(app, "编辑")
        .item(&action("undo", "撤销", "Cmd+Z")?)
        .item(&action("redo", "重做", "Cmd+Shift+Z")?)
        .separator()
        .cut_with_text("剪切")
        .copy_with_text("复制")
        .paste_with_text("粘贴")
        .select_all_with_text("全选")
        .separator()
        .item(&action("find", "查找和替换…", "Cmd+F")?)
        .build()?;
    let view = SubmenuBuilder::new(app, "显示")
        .item(&action("search", "查命令或跳转时间…", "Cmd+K")?)
        .item(&action("sidebar", "切换文稿栏", "Cmd+B")?)
        .separator()
        .fullscreen_with_text("切换全屏")
        .build()?;
    let window = SubmenuBuilder::with_id(app, WINDOW_SUBMENU_ID, "窗口")
        .minimize_with_text("最小化")
        .maximize_with_text("缩放")
        .build()?;
    let help = SubmenuBuilder::with_id(app, HELP_SUBMENU_ID, "帮助")
        .text("studio-shortcuts", "键盘快捷键")
        .build()?;
    Menu::with_items(app, &[&application, &file, &edit, &view, &window, &help])
}

// A cold launch can receive the file URLs before React installs its listener.
// The event is only a wake-up. Each selection is consumed exactly once.
#[derive(Default)]
pub(super) struct FinderRequests(Mutex<Vec<Vec<PathBuf>>>);

impl FinderRequests {
    fn enqueue(&self, urls: &[tauri::Url]) -> bool {
        let paths: Vec<_> = urls
            .iter()
            .filter(|url| url.scheme() == "file")
            .filter_map(|url| url.to_file_path().ok())
            .collect();
        if paths.is_empty() {
            return false;
        }
        self.0.lock().unwrap().push(paths);
        true
    }

    fn take(&self) -> Vec<Vec<PathBuf>> {
        std::mem::take(&mut *self.0.lock().unwrap())
    }
}

#[tauri::command]
pub(super) fn take_finder_requests(requests: State<'_, FinderRequests>) -> Vec<Vec<PathBuf>> {
    requests.take()
}

pub(super) fn opened(app: &AppHandle, urls: &[tauri::Url]) {
    if !app.state::<FinderRequests>().enqueue(urls) {
        return;
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.emit("finder-open", ());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_finder_selections_together_until_the_editor_is_ready() {
        let requests = FinderRequests::default();
        let paths = ["/tmp/第一幕 #1.mp4", "/tmp/第一幕 #1.srt"].map(PathBuf::from);
        let urls = paths
            .each_ref()
            .map(|p| tauri::Url::from_file_path(p).unwrap());
        assert!(requests.enqueue(&urls));
        assert!(!requests.enqueue(&[tauri::Url::parse("https://example.org/clip.mp4").unwrap()]));
        assert!(requests.enqueue(&urls[1..]));
        assert_eq!(requests.take(), vec![paths.to_vec(), paths[1..].to_vec()]);
        assert!(requests.take().is_empty());
    }
}
