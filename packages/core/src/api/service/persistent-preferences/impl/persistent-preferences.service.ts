/**
 * {@link PersistentPreferences} facade.
 *
 * 实现已下沉 manager/persistent-preferences/persistent-preferences.manager.ts
 * （依赖 model 层 KkvService，零新边），本文件保留端口全部方法并转调管理器；
 * 字段如实标注管理器类型（service-rules §5.2 边界④：只改标注，结构不动）。
 * desktopUi 段（KKV module `nm-desktop-ui`）的键面与默认值住管理器，本文件
 * 只组装段对象逐成员转调。
 *
 * @module service/persistent-preferences/impl/persistent-preferences.service
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { DesktopUiPreferences, PersistentPreferences } from "../port/persistent-preferences.port.js";

export class DefaultPersistentPreferences implements PersistentPreferences {
    /** desktop UI 偏好段：键面/默认值住管理器，这里只组装稳定段对象逐成员一行转调（与原 AppUiPrefs.create 的单实例语义一致）。取值属性只许取件守卫：段对象收成公开只读字段（端口 readonly 属性形状不变），manager 仍是每次调用经取值属性现取。 */
    readonly desktopUi: DesktopUiPreferences = {
        get: (key: string) => this.manager.getDesktopUiPreference(key),
        set: (key: string, value: string) => this.manager.setDesktopUiPreference(key, value),
    };

    /** 持久偏好编排管理器（内部行 persistentPreferencesManager；管理器无状态，行间取与原每次现造一致）。 */
    private get manager() { return CoreContainer.get("persistentPreferencesManager"); }

    async getLlmStreamEnabled(): Promise<Result<boolean, AppError>> {
        return this.manager.getLlmStreamEnabled();
    }

    setLlmStreamEnabled(enabled: boolean): Promise<Result<void, AppError>> {
        return this.manager.setLlmStreamEnabled(enabled);
    }

    async getSubagentStreamEnabled(): Promise<Result<boolean, AppError>> {
        return this.manager.getSubagentStreamEnabled();
    }

    setSubagentStreamEnabled(enabled: boolean): Promise<Result<void, AppError>> {
        return this.manager.setSubagentStreamEnabled(enabled);
    }

    async getThinkingContextEnabled(): Promise<Result<boolean, AppError>> {
        return this.manager.getThinkingContextEnabled();
    }

    setThinkingContextEnabled(enabled: boolean): Promise<Result<void, AppError>> {
        return this.manager.setThinkingContextEnabled(enabled);
    }

    async getUserVfsUnifiedToolTurn(): Promise<Result<boolean, AppError>> {
        return this.manager.getUserVfsUnifiedToolTurn();
    }

    /** nm-style: keep-public — PersistentPreferences 端口方法；原 CLI preferences-cmd 与桌面 IPC 两处写入均已删除，仓内现无生产消费（仅测试引用），撤口需连动 port 与测试（待统一退役）。 */
    setUserVfsUnifiedToolTurn(enabled: boolean): Promise<Result<void, AppError>> {
        return this.manager.setUserVfsUnifiedToolTurn(enabled);
    }

    /**
   * 原始偏好值（未设置为 `undefined`）；`KKV_NOT_FOUND` 归一为 `undefined`，其余 KKV 失败经 `Result.err` 原样接力。
   *
   * nm-style: keep-public — PersistentPreferences 端口 raw 读口（public barrel 导出类型）；实现类必须提供，外部暂无调用；撤口需同步端口/barrel（跨分片）。
   */
    async getPreference(key: string): Promise<Result<string | undefined, AppError>> {
        return this.manager.getPreference(key);
    }

    /**
   * 写入原始偏好值。
   *
   * nm-style: keep-public — PersistentPreferences 端口 raw 写口（public barrel 导出类型）；实现类必须提供，生产暂无调用，撤口需同步端口/barrel（跨分片）。
   */
    setPreference(key: string, value: string): Promise<Result<void, AppError>> {
        return this.manager.setPreference(key, value);
    }
}
