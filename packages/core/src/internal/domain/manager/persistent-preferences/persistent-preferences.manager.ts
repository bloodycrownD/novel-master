/**
 * Persistent preferences manager backed by internal KKV.
 *
 * api/service/persistent-preferences 门面的实现宿主（原样下沉，只换宿主）：
 * 布尔偏好与原始偏好读写都落在 `nm-preferences` KKV 模块上，依赖仅 model 层
 * KkvService 端口，下沉零新边。
 *
 * @module domain/manager/persistent-preferences/persistent-preferences.manager
 */

import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Kkv } from "@/api/model/kkv/kkv.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { PREF_KEY_CHAT_LLM_STREAM, PREF_KEY_CHAT_SUBAGENT_STREAM, PREF_KEY_CHAT_THINKING_CONTEXT, PREF_KEY_VFS_USER_VFS_UNIFIED_TOOL_TURN, PREFERENCES_MODULE } from "@/api/model/persistent-preferences/preference-keys.js";

/** 布尔偏好配置：新增开关只加一行，公开三元组方法名保持不变（调用方零改动）。 */
const BOOLEAN_PREFS = {
    llmStream: { key: PREF_KEY_CHAT_LLM_STREAM, defaultValue: true },
    subagentStream: { key: PREF_KEY_CHAT_SUBAGENT_STREAM, defaultValue: true },
    thinkingContext: { key: PREF_KEY_CHAT_THINKING_CONTEXT, defaultValue: false },
    userVfsUnifiedToolTurn: { key: PREF_KEY_VFS_USER_VFS_UNIFIED_TOOL_TURN, defaultValue: true },
} as const;

type BooleanPrefName = keyof typeof BOOLEAN_PREFS;

/**
 * Desktop UI 偏好键面（KKV module `nm-desktop-ui`）——自 desktop
 * storage/app-ui-prefs.ts 逐字迁移（service-rules §4.1 裸 KKV 行），
 * 键字面量与默认值不变（红线：迁移前后逐字）。
 */
const DESKTOP_UI_KKV_MODULE = "nm-desktop-ui";
const DESKTOP_UI_KEY_THEME = "theme";
const DESKTOP_UI_KEY_CHAT_RICH_TEXT = "chatRichText";
const DESKTOP_UI_KEY_UPDATES_AUTO_CHECK = "updates.autoCheck";
// 第四键 "updates.snoozeUntil"（ISO-8601，无默认值）是纯穿透键：调用方传字面量、
// 本管理器不落默认值表，键名常量留消费端（desktop shared/desktop-ui-keys）。
const DESKTOP_UI_DEFAULTS: Record<string, string> = {
    [DESKTOP_UI_KEY_THEME]: "light",
    [DESKTOP_UI_KEY_CHAT_RICH_TEXT]: "false",
    [DESKTOP_UI_KEY_UPDATES_AUTO_CHECK]: "true",
};

export class PersistentPreferencesManager {
    /** 依赖构造参数改取值属性（对象装配拍板②）：kkv 行间取。 */
    private get kkvManager() { return CoreContainer.get("kkvManager"); }

    async getLlmStreamEnabled(): Promise<Result<boolean, AppError>> {
        return this.getBooleanPref("llmStream");
    }

    setLlmStreamEnabled(enabled: boolean): Promise<Result<void, AppError>> {
        return this.setBooleanPref("llmStream", enabled);
    }

    async getSubagentStreamEnabled(): Promise<Result<boolean, AppError>> {
        return this.getBooleanPref("subagentStream");
    }

    setSubagentStreamEnabled(enabled: boolean): Promise<Result<void, AppError>> {
        return this.setBooleanPref("subagentStream", enabled);
    }

    async getThinkingContextEnabled(): Promise<Result<boolean, AppError>> {
        return this.getBooleanPref("thinkingContext");
    }

    setThinkingContextEnabled(enabled: boolean): Promise<Result<void, AppError>> {
        return this.setBooleanPref("thinkingContext", enabled);
    }

    async getUserVfsUnifiedToolTurn(): Promise<Result<boolean, AppError>> {
        return this.getBooleanPref("userVfsUnifiedToolTurn");
    }

    /** nm-style: keep-public — PersistentPreferences 端口方法；原 CLI preferences-cmd 与桌面 IPC 两处写入均已删除，仓内现无生产消费（仅测试引用），撤口需连动 port 与测试（待统一退役）。 */
    setUserVfsUnifiedToolTurn(enabled: boolean): Promise<Result<void, AppError>> {
        return this.setBooleanPref("userVfsUnifiedToolTurn", enabled);
    }

    /**
   * 原始偏好值（未设置为 `undefined`）；`KKV_NOT_FOUND` 归一为 `undefined`，其余 KKV 失败经 `Result.err` 原样接力。
   *
   * nm-style: keep-public — PersistentPreferences 端口 raw 读口（public barrel 导出类型）；实现类必须提供，外部暂无调用；撤口需同步端口/barrel（跨分片）。
   */
    async getPreference(key: string): Promise<Result<string | undefined, AppError>> {
        const raw = await this.kkvManager.get(PREFERENCES_MODULE, key);
        if (!raw.ok && !AppErrorOps.is(raw.error, "KKV_NOT_FOUND")) {
            return Result.err(raw.error);
        }
        return Result.ok(raw.ok ? raw.value : undefined);
    }

    /**
   * 写入原始偏好值。
   *
   * nm-style: keep-public — PersistentPreferences 端口 raw 写口（public barrel 导出类型）；实现类必须提供，生产暂无调用，撤口需同步端口/barrel（跨分片）。
   */
    setPreference(key: string, value: string): Promise<Result<void, AppError>> {
        return this.kkvManager.set(PREFERENCES_MODULE, key, value);
    }

    /**
   * Desktop UI 偏好读口（KKV module `nm-desktop-ui`）：`KKV_NOT_FOUND` 回落
   * {@link DESKTOP_UI_DEFAULTS}（无默认键回落 `undefined`），其余 KKV 失败原样接力
   * ——逻辑自 desktop storage/app-ui-prefs.ts 逐字迁移。
   */
    // nm-style: keep-public — 唯一生产消费在 core api 服务（persistent-preferences.service 的 desktopUi 段装配），检测器生产口径不含 packages/core/src/api 层引用故计 0，不可删。
    async getDesktopUiPreference(key: string): Promise<Result<string | undefined, AppError>> {
        const raw = await this.kkvManager.get(DESKTOP_UI_KKV_MODULE, key);
        if (!raw.ok) {
            if (AppErrorOps.is(raw.error, "KKV_NOT_FOUND")) {
                return Result.ok(key in DESKTOP_UI_DEFAULTS ? DESKTOP_UI_DEFAULTS[key] : undefined);
            }
            return raw;
        }
        return raw;
    }

    /** Desktop UI 偏好写口（KKV module `nm-desktop-ui`）。 */
    // nm-style: keep-public — 唯一生产消费在 core api 服务（persistent-preferences.service 的 desktopUi 段装配），检测器生产口径不含 packages/core/src/api 层引用故计 0，不可删。
    setDesktopUiPreference(key: string, value: string): Promise<Result<void, AppError>> {
        return this.kkvManager.set(DESKTOP_UI_KKV_MODULE, key, value);
    }

    private async getBooleanPref(name: BooleanPrefName): Promise<Result<boolean, AppError>> {
        const { key, defaultValue } = BOOLEAN_PREFS[name];
        const raw = await this.getPreference(key);
        if (!raw.ok) {
            return Result.err(raw.error);
        }
        if (raw.value === undefined) {
            return Result.ok(defaultValue);
        }
        const parsed = Kkv.parseBoolean(raw.value);
        if (parsed === null) {
            return Result.err(new AppError("PREFERENCES_INVALID_VALUE", { detail: `Preference key "${key}" expected boolean, got: ${raw.value}`, key, expectedType: "boolean", actualValue: raw.value }));
        }
        return Result.ok(parsed);
    }

    private setBooleanPref(name: BooleanPrefName, enabled: boolean): Promise<Result<void, AppError>> {
        return this.setPreference(BOOLEAN_PREFS[name].key, Kkv.formatBoolean(enabled));
    }
}
