/**
 * 持久状态服务（service-rules §4.1/§5.1 伪出口转真：原 `api/service/persistent-state`
 * 只转出 repo 端口类型、工厂直接返回 repo 实例；本类包 repo
 * {@link PersistentStateRepository}，方法面 getCurrent…/setCurrent…/reset… 十二成员逐字转调。
 * 装配经 `api/factory/persistent-state/create-persistent-state.ts`（工厂只返回
 * {@link PersistentStateService} 接口）。
 *
 * @module service/persistent-state/impl/persistent-state.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { PersistentStateService } from "../port/persistent-state.port.js";

/** 工作区指针持久化服务：逐方法转调内部行 `persistentState`（服务层不碰存储守卫：api/service 零仓储触碰；行体 `new PersistentStateRepository(kkv, sessionKkv)` 的装配语义不变）。 */
export class PersistentStateServiceImpl implements PersistentStateService {
    /** 内部行 persistentState（行缓存一代一份；仓储无内存状态，行为与原每次现造一致）。 */
    private get state() { return CoreContainer.get("persistentStateRepository"); }

    getCurrentProjectId(): Promise<Result<string | undefined, AppError>> {
        return this.state.getCurrentProjectId();
    }

    setCurrentProjectId(id: string): Promise<Result<void, AppError>> {
        return this.state.setCurrentProjectId(id);
    }

    resetCurrentProjectId(): Promise<Result<void, AppError>> {
        return this.state.resetCurrentProjectId();
    }

    getCurrentSessionId(): Promise<Result<string | undefined, AppError>> {
        return this.state.getCurrentSessionId();
    }

    setCurrentSessionId(id: string): Promise<Result<void, AppError>> {
        return this.state.setCurrentSessionId(id);
    }

    resetCurrentSessionId(): Promise<Result<void, AppError>> {
        return this.state.resetCurrentSessionId();
    }

    getCurrentProviderId(): Promise<Result<string | undefined, AppError>> {
        return this.state.getCurrentProviderId();
    }

    resetCurrentProviderId(): Promise<Result<void, AppError>> {
        return this.state.resetCurrentProviderId();
    }

    getCurrentModelId(): Promise<Result<string | undefined, AppError>> {
        return this.state.getCurrentModelId();
    }

    setCurrentModelId(id: string): Promise<Result<void, AppError>> {
        return this.state.setCurrentModelId(id);
    }

    resetCurrentModelId(): Promise<Result<void, AppError>> {
        return this.state.resetCurrentModelId();
    }

    getCurrentAgentId(): Promise<Result<string | undefined, AppError>> {
        return this.state.getCurrentAgentId();
    }

    setCurrentAgentId(id: string): Promise<Result<void, AppError>> {
        return this.state.setCurrentAgentId(id);
    }

    resetCurrentAgentId(): Promise<Result<void, AppError>> {
        return this.state.resetCurrentAgentId();
    }
}
