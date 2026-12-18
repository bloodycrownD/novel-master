/**
 * Workspace pointer persistence port 契约本体（KKV module `nm-workspace-state`）。
 *
 * 接口真源住本文件（自 api/model/persistent-state/persistent-state.ts 归位：
 * 纯逻辑层类型上不许有返回 Promise 的函数成员；api/service/persistent-state 的
 * 服务端口 PersistentStateService 与本端口方法面逐字一致）。
 *
 * @module domain/repo/persistent-state/persistent-state.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/**
 * v1 frozen workspace pointers: current project, session, provider, and model.
 *
 * @remarks Missing keys are represented as `undefined`; not read from legacy `global-config`.
     * Mobile/desktop apps treat {@link PersistentState.getCurrentModelId} as the product authority
     * for LLM selection.
 * 读指针、全部 set 与 reset 的已知失败走 `Result.err(AppError)`（`KKV_NOT_FOUND` 已在 impl 归一为
 * `undefined` / 成功）；未知异常仍走 throw。同一族 setter/reset 统一 Result 通道——无需失效
 * 缓存的指针也返回 `ok(undefined)`，调用方不必按指针种类分叉。
 */
export interface PersistentState {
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
