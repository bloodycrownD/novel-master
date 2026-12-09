/**
 * service/agent 的工厂命名空间：runner / registry / abort / stream 四个装配入口
 * （bootstrap 是核心层组装根，装配落 bootstrap）。
 *
 * @module bootstrap/agent/agent-service-factory
 */

import type { AgentStreamRegistry } from "@/internal/domain/manager/agent/agent-stream-registry.manager.js";
import { createAgentStreamRegistry } from "@/internal/domain/manager/agent/agent-stream-registry.manager.js";
import { DefaultAgentRunner } from "@/internal/domain/manager/agent/agent-runner.manager.js";
import type { CreateAgentRunnerDeps } from "@/internal/domain/manager/agent/agent-runner-deps.manager.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { FileAgentDefinitionRepository } from "@/internal/domain/repo/agent/impl/file-based-agent-definition.repository.js";
import { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import { RevisionAwareVfsService } from "@/internal/domain/manager/vfs/revision-aware.manager.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import type { PersistentState } from "@/internal/domain/repo/persistent-state/port/persistent-state.port.js";
import { AgentRegistryManager } from "@/internal/domain/manager/agent/agent-registry.manager.js";
import type { AgentRegistryService } from "@/api/service/agent/port/agent-registry.port.js";
import { AbortScopeFactory } from "@/internal/domain/component/abort/create-abort-scope.js";
import { AbortRegistryFactory } from "@/internal/domain/component/abort/abort-registry.js";
import type { AgentAbortRegistry } from "@/api/model/abort/agent-abort-registry.js";
import { PromptTokenUsage } from "@/api/service/tokenizer/impl/prompt-usage.service.js";
import { LastPromptUsage } from "@/api/service/tokenizer/impl/last-prompt-usage.service.js";
import { createTurnService, mapResolveError } from "@/api/service/agent/impl/run-agent-turn.service.js";
import type { AgentTurnDeps, AgentTurnService as AgentTurnServicePort } from "@/api/service/agent/port/agent-turn.port.js";

export const AgentServiceFactory = {
    /** Creates an agent runner with injected dependencies.（原 createAgentRunner） */
    createRunner(deps: CreateAgentRunnerDeps): DefaultAgentRunner {
        return new DefaultAgentRunner({ ...deps, promptTokenUsage: deps.promptTokenUsage ?? PromptTokenUsage, lastPromptUsage: deps.lastPromptUsage ?? LastPromptUsage });
    },

    /** Agent turn 服务装配入口（§8.2 C 组工厂化）：依赖一次性注入 `AgentTurnDeps`，`run` 不再收运行时。 */
    createTurnService(deps: AgentTurnDeps): AgentTurnServicePort {
        return createTurnService(deps);
    },

    /**
   * resolve 链失败转码静态转出（impl 独立导出函数的成员转接面）：desktop 的
   * `OrThrow` 包装经本成员消费 throw 契约，应用侧不直接 import impl 文件。
   */
    mapResolveError: mapResolveError,

    /**
   * 组装文件后端的 Agent 定义仓储（变更点 3：VFS 能力改构造注入后，RevisionAware
   * 包装的装配编排从 repository 上移到本装配点；写侧 source='user' 口径不变）。
   */
    createFileAgentDefinitionRepository({ conn }: { readonly conn: TdbcConnection }): FileAgentDefinitionRepository {
        return new FileAgentDefinitionRepository(new RevisionAwareVfsService(conn, new VfsManager(new SqliteVfsEntryRepository(conn)), { source: "user" }));
    },

    /**
   * 创建文件后端的 Agent 注册表管理器（裁定五下沉：实现宿主；结构满足
   * {@link AgentRegistryService} 端口，应用侧 runtime 字段类型不变）。
   *
   * @param deps.conn - NovelMasterBootstrap.init 之后已打开的连接
   * @param deps.state - 可选；注入时 {@link AgentRegistryManager.delete} 会重置当前指针
   */
    createRegistry({ conn, state }: { readonly conn: TdbcConnection; readonly state?: PersistentState }): AgentRegistryService {
        return new AgentRegistryManager({ repository: AgentServiceFactory.createFileAgentDefinitionRepository({ conn }), state });
    },

    /**
   * 创建一个进程内的 AgentAbortRegistry（scope 薄包装）。（原 createAgentAbortRegistry）
   *
   * 五方法以 sessionId 为键、`AbortScopeFactory.fromController(controller)` 归一后
   * 转调 {@link AbortRegistry}（Map 簿记单源在 registry 类）。register/tryRegister/
   * unregister 走的 `fromController` 与 run 根 scope 共用同一 WeakMap memoize 实例
   * （spec §二：**不另建缓存 Map**）——因此 `abort(sessionId)` 命中的 scope 就是
   * run-agent-turn 里的根 scope，`reason` 会如实记为 `"user-stop"`（T-S24）。
   */
    createAbortRegistry(): AgentAbortRegistry {
        const registry = AbortRegistryFactory.create();
        return {
            register(sessionId, controller) {
                registry.register(sessionId, AbortScopeFactory.fromController(controller));
            },
            tryRegister(sessionId, controller) {
                // 判重与写入同同步段完成：已占用则一个字节都不动（不覆盖既有 scope）。
                return registry.tryRegister(sessionId, AbortScopeFactory.fromController(controller));
            },
            abort(sessionId) {
                // 不删——删除由 finally 的 unregister 完成，避免 abort 与反注册的时序竞态。
                // scope.abort 内部会 controller.abort()，并把 reason 记为 user-stop。
                registry.abort(sessionId);
            },
            unregister(sessionId, controller) {
                // 所有权比对：只有同一 controller 对应的 memoize 实例才删，防误删新 run。
                registry.unregister(sessionId, AbortScopeFactory.fromController(controller));
            },
            has(sessionId) {
                return registry.has(sessionId);
            },
        };
    },

    /** 创建进程内的 AgentStreamRegistry（Map 薄封装）；实现本体见 {@link createAgentStreamRegistry}。 */
    createStreamRegistry(): AgentStreamRegistry {
        return createAgentStreamRegistry();
    },
} as const;
