/**
 * Behavioral preferences port (KKV module `nm-preferences`；另含 `nm-desktop-ui`
 * 段的 {@link DesktopUiPreferences}——service-rules §4.1 裸 KKV 行：desktop
 * storage/app-ui-prefs.ts 的键面逐字迁进本服务，两端不再持有 KKV 直连)。
 *
 * @module api/service/persistent-preferences/port/persistent-preferences.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/**
 * Desktop UI 偏好段（KKV module `nm-desktop-ui`）。成员 `get(key)/set(key, value)`
 * 签名与原 desktop AppUiPrefs 逐字一致；键面 theme / chatRichText /
 * updates.autoCheck / updates.snoozeUntil 与前三键默认值（light / false / true）
 * 住核心 manager，未设置时 get 回落默认值、无默认键回落 `undefined`。
 */
export interface DesktopUiPreferences {
    get(key: string): Promise<Result<string | undefined, AppError>>;
    set(key: string, value: string): Promise<Result<void, AppError>>;
}

/**
 * v1 frozen preferences; v2 extends via explicit typed methods (no raw UI writes).
 *
 * @remarks 读路径的 KKV 已知失败走 `Result.err(AppError)`
 * （`KKV_NOT_FOUND` 已在 impl 归一为默认值/undefined）；未知异常仍走 throw。
 */
export interface PersistentPreferences {
    /**
   * LLM chat SSE streaming (default `true` when unset).
   */
    getLlmStreamEnabled(): Promise<Result<boolean, AppError>>;
    setLlmStreamEnabled(enabled: boolean): Promise<Result<void, AppError>>;

    /**
   * Subagent session SSE streaming (default `true` when unset).
   */
    getSubagentStreamEnabled(): Promise<Result<boolean, AppError>>;
    setSubagentStreamEnabled(enabled: boolean): Promise<Result<void, AppError>>;

    /** 思考内容进入上下文（未设置时默认 false，对齐 impl getBooleanPref 第二参）。 */
    getThinkingContextEnabled(): Promise<Result<boolean, AppError>>;
    setThinkingContextEnabled(enabled: boolean): Promise<Result<void, AppError>>;

    /** User VFS 统一 tool turn（未设置时默认 true）。 */
    getUserVfsUnifiedToolTurn(): Promise<Result<boolean, AppError>>;
    setUserVfsUnifiedToolTurn(enabled: boolean): Promise<Result<void, AppError>>;

    /** Raw preference value (undefined when unset). */
    getPreference(key: string): Promise<Result<string | undefined, AppError>>;
    setPreference(key: string, value: string): Promise<Result<void, AppError>>;

    /**
   * Desktop UI 偏好段（KKV module `nm-desktop-ui`）：键面与默认值全部住核心，
   * 应用不再直连 KKV（service-rules §4.1 裁决②）。
   */
    readonly desktopUi: DesktopUiPreferences;
}
