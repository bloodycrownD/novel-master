/**
 * {@link PersistentPreferences} facade.
 *
 * 实现已下沉 manager/persistent-preferences/persistent-preferences.manager.ts
 * （依赖 model 层 KkvService，零新边），本文件保留端口全部 10 个方法并转调管理器。
 *
 * @module service/persistent-preferences/impl/persistent-preferences.service
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { PersistentPreferencesManager } from "@/internal/domain/manager/persistent-preferences/persistent-preferences.manager.js";
import type { PersistentPreferences } from "../port/persistent-preferences.port.js";

export class DefaultPersistentPreferences implements PersistentPreferences {
    constructor(private readonly manager: PersistentPreferencesManager) {}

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
