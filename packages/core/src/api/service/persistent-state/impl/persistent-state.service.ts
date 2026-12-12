/**
 * 持久状态服务（service-rules §4.1/§5.1 伪出口转真：原 `api/service/persistent-state`
 * 只转出 repo 端口类型、工厂直接返回 repo 实例；本类包 repo
 * {@link DefaultPersistentState}，方法面 getCurrent…/setCurrent…/reset… 十二成员逐字转调。
 * 装配经 `api/factory/persistent-state/create-persistent-state.ts`（工厂只返回
 * {@link PersistentStateService} 接口）。
 *
 * @module service/persistent-state/impl/persistent-state.service
 */

import { CoreInternal } from "@/api/registry/core-internal.js";
import { DefaultPersistentState } from "@/internal/domain/repo/persistent-state/impl/persistent-state.repository.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { PersistentStateService } from "../port/persistent-state.port.js";

/** 工作区指针持久化服务：逐方法转调 {@link DefaultPersistentState}；repo 按依赖参（kkv / sessionKkv 行）每次现造（仓储无状态，行为不变）。 */
export class PersistentStateServiceImpl implements PersistentStateService {
    /** 每次调用现造（DefaultPersistentState 无内存状态，kkv / sessionKkv 是依赖参——仓储类本轮不改、登记表行体只会 new 不带参数，故不登记行；现造频率与原 getter 访问一致）。 */
    private state(): DefaultPersistentState { return new DefaultPersistentState(CoreInternal.get("kkv"), CoreInternal.get("sessionKkv")); }

    getCurrentProjectId(): Promise<Result<string | undefined, AppError>> {
        return this.state().getCurrentProjectId();
    }

    setCurrentProjectId(id: string): Promise<Result<void, AppError>> {
        return this.state().setCurrentProjectId(id);
    }

    resetCurrentProjectId(): Promise<void> {
        return this.state().resetCurrentProjectId();
    }

    getCurrentSessionId(): Promise<Result<string | undefined, AppError>> {
        return this.state().getCurrentSessionId();
    }

    setCurrentSessionId(id: string): Promise<Result<void, AppError>> {
        return this.state().setCurrentSessionId(id);
    }

    resetCurrentSessionId(): Promise<void> {
        return this.state().resetCurrentSessionId();
    }

    getCurrentProviderId(): Promise<Result<string | undefined, AppError>> {
        return this.state().getCurrentProviderId();
    }

    resetCurrentProviderId(): Promise<void> {
        return this.state().resetCurrentProviderId();
    }

    getCurrentModelId(): Promise<Result<string | undefined, AppError>> {
        return this.state().getCurrentModelId();
    }

    setCurrentModelId(id: string): Promise<Result<void, AppError>> {
        return this.state().setCurrentModelId(id);
    }

    resetCurrentModelId(): Promise<void> {
        return this.state().resetCurrentModelId();
    }

    getCurrentAgentId(): Promise<Result<string | undefined, AppError>> {
        return this.state().getCurrentAgentId();
    }

    setCurrentAgentId(id: string): Promise<Result<void, AppError>> {
        return this.state().setCurrentAgentId(id);
    }

    resetCurrentAgentId(): Promise<void> {
        return this.state().resetCurrentAgentId();
    }
}