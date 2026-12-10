/**
 * Desktop UI KKV 键名（renderer 与 main 共享，避免跨进程目录相对导入）。
 * 键面真源住核心 `PersistentPreferences.desktopUi` 段（KKV module
 * `nm-desktop-ui`，service-rules §4.1 裸 KKV 行）；这里只是两端 IPC 通道的
 * 字面量共享（renderer 不 import core，X1 门禁）。
 */
export const DESKTOP_UI_KEY_THEME = "theme";
export const DESKTOP_UI_KEY_UPDATES_SNOOZE_UNTIL = "updates.snoozeUntil";
