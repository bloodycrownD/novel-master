/**
 * 持久状态服务端口（工作区指针持久化，KKV module `nm-workspace-state`）。
 *
 * service-rules §4.1/§5.1 伪出口转真：原出口只转出 repo 端口类型
 * （internal/domain/repository/persistent-state），本文件是服务接口真源——方法面
 * 与 repo 端口 `PersistentState` 逐字一致，实现类
 * `PersistentStateServiceImpl` 包 repo 逐方法转调，工厂只返回本接口。
 *
 * @module api/service/persistent-state/port/persistent-state.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";

/**
 * v1 frozen workspace pointers: current project, session, provider, and model.
 *
 * @remarks Missing keys are represented as `undefined`; not read from legacy `global-config`.
     * Mobile/desktop apps treat {@link PersistentStateService.getCurrentModelId} as the product authority
     * for LLM selection.
 * 读指针与全部 set 的已知失败走 `Result.err(AppError)`（`KKV_NOT_FOUND` 已在 impl 归一为
 * `undefined` / 成功）；未知异常仍走 throw。同一族 setter 统一 Result 通道——无需失效
 * 缓存的指针也返回 `ok(undefined)`，调用方不必按指针种类分叉。
 */
export interface PersistentStateService {
    getCurrentProjectId(): Promise<Result<string | undefined, AppError>>;
    setCurrentProjectId(id: string): Promise<Result<void, AppError>>;
    resetCurrentProjectId(): Promise<Result<void, AppError>>;

    getCurrentSessionId(): Promise<Result<string | undefined, AppError>>;
    setCurrentSessionId(id: string): Promise<Result<void, AppError>>;
    resetCurrentSessionId(): Promise<Result<void, AppError>>;

    /** CLI-scoped workspace pointer (`nm provider use`); apps may read/reset but do not set. */
    getCurrentProviderId(): Promise<Result<string | undefined, AppError>>;
    resetCurrentProviderId(): Promise<Result<void, AppError>>;

    getCurrentModelId(): Promise<Result<string | undefined, AppError>>;
    setCurrentModelId(id: string): Promise<Result<void, AppError>>;
    resetCurrentModelId(): Promise<Result<void, AppError>>;

    /**
   * 当前 Agent 指针；实体删除由 {@link import("@/api/service/agent/port/agent-registry.port.js").AgentRegistryService} 维护。
   */
    getCurrentAgentId(): Promise<Result<string | undefined, AppError>>;
    setCurrentAgentId(id: string): Promise<Result<void, AppError>>;
    resetCurrentAgentId(): Promise<Result<void, AppError>>;
}