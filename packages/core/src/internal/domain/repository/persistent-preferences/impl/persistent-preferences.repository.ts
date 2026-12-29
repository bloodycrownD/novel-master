/**
 * {@link PersistentPreferences} 的 KKV 实现：按模块名与键名读写 KKV，读不到回落默认值。
 * 偏好是「带默认值的键值存取」，没有业务编排，所以整体落在仓储层；底座直接用 KKV 仓储。
 *
 * @module domain/repo/persistent-preferences/persistent-preferences.repository
 */
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { Kkv } from "@/api/model/kkv/kkv.js";
import type { DesktopUiPreferences, PersistentPreferences } from "../port/persistent-preferences.port.js";
import { PREF_KEY_CHAT_LLM_STREAM, PREF_KEY_CHAT_SUBAGENT_STREAM, PREF_KEY_CHAT_THINKING_CONTEXT, PREF_KEY_VFS_USER_VFS_UNIFIED_TOOL_TURN, PREFERENCES_MODULE } from "@/api/model/persistent-preferences/preference-keys.js";

/** 布尔偏好的键名与默认值。 */
const BOOLEAN_PREFS = {
    llmStream: { key: PREF_KEY_CHAT_LLM_STREAM, defaultValue: true },
    subagentStream: { key: PREF_KEY_CHAT_SUBAGENT_STREAM, defaultValue: true },
    thinkingContext: { key: PREF_KEY_CHAT_THINKING_CONTEXT, defaultValue: false },
    userVfsUnifiedToolTurn: { key: PREF_KEY_VFS_USER_VFS_UNIFIED_TOOL_TURN, defaultValue: true },
} as const;
type BooleanPrefName = keyof typeof BOOLEAN_PREFS;

const DESKTOP_UI_KKV_MODULE = "nm-desktop-ui";
/** Desktop UI 偏好默认值；不在此表的键未设置时读回 `undefined`。 */
const DESKTOP_UI_DEFAULTS: Record<string, string> = {
    theme: "light",
    chatRichText: "false",
    "updates.autoCheck": "true",
};

export class PersistentPreferencesRepository implements PersistentPreferences {
    private get kkv() { return CoreContainer.get("kkvRepository"); }

    getLlmStreamEnabled(): Promise<Result<boolean, AppError>> {
        return this.getBooleanPref("llmStream");
    }
    setLlmStreamEnabled(enabled: boolean): Promise<Result<void, AppError>> {
        return this.setBooleanPref("llmStream", enabled);
    }
    getSubagentStreamEnabled(): Promise<Result<boolean, AppError>> {
        return this.getBooleanPref("subagentStream");
    }
    setSubagentStreamEnabled(enabled: boolean): Promise<Result<void, AppError>> {
        return this.setBooleanPref("subagentStream", enabled);
    }
    getThinkingContextEnabled(): Promise<Result<boolean, AppError>> {
        return this.getBooleanPref("thinkingContext");
    }
    setThinkingContextEnabled(enabled: boolean): Promise<Result<void, AppError>> {
        return this.setBooleanPref("thinkingContext", enabled);
    }
    // nm-style: keep-public — PersistentPreferences 契约成员（两端经登记表行按接口调用，检查器看不见）。
    getUserVfsUnifiedToolTurn(): Promise<Result<boolean, AppError>> {
        return this.getBooleanPref("userVfsUnifiedToolTurn");
    }
    // nm-style: keep-public — PersistentPreferences 契约成员（两端经登记表行按接口调用，检查器看不见）。
    setUserVfsUnifiedToolTurn(enabled: boolean): Promise<Result<void, AppError>> {
        return this.setBooleanPref("userVfsUnifiedToolTurn", enabled);
    }

    async getPreference(key: string): Promise<Result<string | undefined, AppError>> {
        const found = await this.kkv.get(PREFERENCES_MODULE, key);
        if (!found.ok) {
            return Result.err(found.error);
        }
        return Result.ok(found.value?.value);
    }

    setPreference(key: string, value: string): Promise<Result<void, AppError>> {
        return this.kkv.set(PREFERENCES_MODULE, key, value);
    }

    /** Desktop UI 偏好段：读不到回落 {@link DESKTOP_UI_DEFAULTS}，无默认值的键回落 `undefined`。 */
    // nm-style: keep-public — PersistentPreferences 契约成员（两端经登记表行按接口调用，检查器看不见）。
    readonly desktopUi: DesktopUiPreferences = {
        get: async (key: string) => {
            const found = await this.kkv.get(DESKTOP_UI_KKV_MODULE, key);
            if (!found.ok) {
                return Result.err(found.error);
            }
            return Result.ok(found.value?.value ?? (key in DESKTOP_UI_DEFAULTS ? DESKTOP_UI_DEFAULTS[key] : undefined));
        },
        set: (key: string, value: string) => this.kkv.set(DESKTOP_UI_KKV_MODULE, key, value),
    };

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
