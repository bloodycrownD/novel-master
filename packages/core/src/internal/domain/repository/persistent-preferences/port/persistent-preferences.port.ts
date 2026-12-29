/**
 * 行为偏好契约（KKV 模块 `nm-preferences`，另含 `nm-desktop-ui` 段的 {@link DesktopUiPreferences}）。
 * 端口本体住仓储层（model 不声明返回 Promise 的成员）；两端经登记表行 `persistentPreferences` 取件。
 *
 * @module domain/repo/persistent-preferences/persistent-preferences.port
 */
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/** Desktop UI 偏好段（KKV 模块 `nm-desktop-ui`）：键面 theme / chatRichText / updates.autoCheck 与默认值（light / false / true）住仓储，未设置时回落默认值、无默认键回落 `undefined`。 */
export interface DesktopUiPreferences {
    get(key: string): Promise<Result<string | undefined, AppError>>;
    set(key: string, value: string): Promise<Result<void, AppError>>;
}

/** 读路径的已知失败走 `Result.err(AppError)`（键不存在已归一为默认值 / `undefined`）；未知异常仍走 throw。 */
export interface PersistentPreferences {
    /** LLM 聊天 SSE 流式输出（未设置时默认 true）。 */
    getLlmStreamEnabled(): Promise<Result<boolean, AppError>>;
    setLlmStreamEnabled(enabled: boolean): Promise<Result<void, AppError>>;
    /** 子代理回合 SSE 流式输出（未设置时默认 true）。 */
    getSubagentStreamEnabled(): Promise<Result<boolean, AppError>>;
    setSubagentStreamEnabled(enabled: boolean): Promise<Result<void, AppError>>;
    /** 思考内容进入上下文（未设置时默认 false）。 */
    getThinkingContextEnabled(): Promise<Result<boolean, AppError>>;
    setThinkingContextEnabled(enabled: boolean): Promise<Result<void, AppError>>;
    /** 用户界面的 VFS 统一工具回合（未设置时默认 true）。 */
    getUserVfsUnifiedToolTurn(): Promise<Result<boolean, AppError>>;
    setUserVfsUnifiedToolTurn(enabled: boolean): Promise<Result<void, AppError>>;
    /** 原始偏好值（未设置时 `undefined`）。 */
    getPreference(key: string): Promise<Result<string | undefined, AppError>>;
    setPreference(key: string, value: string): Promise<Result<void, AppError>>;
    readonly desktopUi: DesktopUiPreferences;
}
