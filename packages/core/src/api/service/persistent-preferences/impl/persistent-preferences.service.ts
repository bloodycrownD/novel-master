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
import { Result } from "@/api/common/errors/either.js";
import { PersistentPreferencesManager } from "@/internal/domain/manager/persistent-preferences/persistent-preferences.manager.js";
import type { DesktopUiPreferences, PersistentPreferences } from "../port/persistent-preferences.port.js";

export class DefaultPersistentPreferences implements PersistentPreferences {
    /** desktop UI 偏好段：键面/默认值住管理器，这里只组装稳定段对象逐成员一行转调（与原 AppUiPrefs.create 的单实例语义一致）。 */
    private readonly desktopUiSection: DesktopUiPreferences = {
        get: (key: string) => this.manager.getDesktopUiPreference(key),
        set: (key: string, value: string) => this.manager.setDesktopUiPreference(key, value),
    };

    /** 依赖构造参数改取值属性：管理器类内自取（kkv 行间取），构造零参（管理器无状态，行为不变）。 */
    private get manager() { return new PersistentPreferencesManager(); }

    get desktopUi(): DesktopUiPreferences {
        return this.desktopUiSection;
    }

    async getLlmStreamEnabled(): Promise<Result<boolean, AppError>> {
        return this.manager.getLlmStreamEnabled();
    }

    async setLlmStreamEnabled(enabled: boolean): Promise<void> {
        await this.manager.setLlmStreamEnabled(enabled);
    }

    async getSubagentStreamEnabled(): Promise<Result<boolean, AppError>> {
        return this.manager.getSubagentStreamEnabled();
    }

    async setSubagentStreamEnabled(enabled: boolean): Promise<void> {
        await this.manager.setSubagentStreamEnabled(enabled);
    }

    async getThinkingContextEnabled(): Promise<Result<boolean, AppError>> {
        return this.manager.getThinkingContextEnabled();
    }

    async setThinkingContextEnabled(enabled: boolean): Promise<void> {
        await this.manager.setThinkingContextEnabled(enabled);
    }

    async getUserVfsUnifiedToolTurn(): Promise<Result<boolean, AppError>> {
        return this.manager.getUserVfsUnifiedToolTurn();
    }

    /** nm-style: keep-public — PersistentPreferences 端口方法；CLI preferences-cmd 与桌面 IPC preferences 表两处写入消费。 */
    async setUserVfsUnifiedToolTurn(enabled: boolean): Promise<void> {
        await this.manager.setUserVfsUnifiedToolTurn(enabled);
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
    async setPreference(key: string, value: string): Promise<void> {
        await this.manager.setPreference(key, value);
    }
}
