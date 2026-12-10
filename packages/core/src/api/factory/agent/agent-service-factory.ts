/**
 * service/agent 的工厂命名空间：runner / registry / stream 三个装配入口
 * （bootstrap 是核心层组装根，装配落 bootstrap）。
 *
 * §5.4 工厂只返回服务接口：createRunner 返回 {@link AgentRunnerPort}（实现宿主
 * DefaultAgentRunner 按结构满足）；createStreamRegistry 返回 {@link AgentStreamRegistryPort}；
 * createFileAgentDefinitionRepository 撤出公开面（createRegistry 内部内联构造）。
 * createRegistry 同时从 conn 内联装配 R16 的会话配置与模型读口切片
 * （DefaultSessionManager / saved-model / provider 仓储），管理器不依赖服务。
 *
 * createAbortRegistry 随裁决②撤出公开面（service-rules §5.4）：AbortRegistryFactory
 * 已离公开桶，agent 登记表由 turn 工厂内部统一构建（共享泛化 registry +
 * `ABORT_KEY.agent` 命名空间，internal/domain/component/abort/ 的
 * createAgentAbortRegistry），应用侧经 AgentTurnService.isRunActive/abortRun 消费。
 *
 * @module bootstrap/agent/agent-service-factory
 */

import type { AgentStreamRegistryPort } from "@/api/service/agent/port/agent-stream-registry.port.js";
import { createAgentStreamRegistry } from "@/internal/domain/manager/agent/agent-stream-registry.manager.js";
import { DefaultAgentRunner } from "@/internal/domain/manager/agent/agent-runner.manager.js";
import type { AgentRunnerPort } from "@/api/service/agent/port/agent-runner.port.js";
import type { CreateAgentRunnerDeps } from "@/internal/domain/manager/agent/agent-runner-deps.manager.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { FileAgentDefinitionRepository } from "@/internal/domain/repo/agent/impl/file-based-agent-definition.repository.js";
import { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import { RevisionAwareVfsService } from "@/internal/domain/manager/vfs/revision-aware.manager.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { createSessionRepoDeps } from "@/internal/domain/manager/chat/session-repo-deps.manager.js";
import { DefaultSessionManager } from "@/internal/domain/manager/chat/session.manager.js";
import { SqliteSavedModelRepository } from "@/internal/domain/repo/provider/impl/sqlite-saved-model.repository.js";
import { SqliteProviderRepository } from "@/internal/domain/repo/provider/impl/sqlite-provider.repository.js";
import type { PersistentState } from "@/internal/domain/repo/persistent-state/port/persistent-state.port.js";
import { AgentRegistryManager } from "@/internal/domain/manager/agent/agent-registry.manager.js";
import type { AgentRegistryService } from "@/api/service/agent/port/agent-registry.port.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { PromptTokenUsage } from "@/internal/domain/manager/tokenizer/prompt-usage.manager.js";
import { LastPromptUsage } from "@/api/service/tokenizer/impl/last-prompt-usage.service.js";
import { createTurnService, mapResolveError } from "@/api/service/agent/impl/run-agent-turn.service.js";
import type { AgentTurnDeps, AgentTurnService as AgentTurnServicePort } from "@/api/service/agent/port/agent-turn.port.js";

export const AgentServiceFactory = {
    /** Creates an agent runner with injected dependencies.（原 createAgentRunner）返回标注端口（§5.4）。 */
    createRunner(deps: CreateAgentRunnerDeps): AgentRunnerPort {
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
   * 创建文件后端的 Agent 注册表管理器（裁定五下沉：实现宿主；结构满足
   * {@link AgentRegistryService} 端口，应用侧 runtime 字段类型不变）。
   *
   * R16 配套装配：会话配置读口（DefaultSessionManager 窄切片，与 chat 域同一
   * 管理器实现——业务逻辑单一真源）与模型标签三态读口（saved-model 仓储直读 +
   * provider 悬空 id 的 PROVIDER_NOT_FOUND 归一，与 ProviderManager.get 同款），
   * 全部从 conn 内联装配，管理器不依赖服务（rules §一：管理器永不依赖服务）。
   *
   * @param deps.conn - NovelMasterBootstrap.init 之后已打开的连接
   * @param deps.state - 可选；注入时 {@link AgentRegistryManager.delete} 会重置当前指针
   */
    createRegistry({ conn, state }: { readonly conn: TdbcConnection; readonly state?: PersistentState }): AgentRegistryService {
        const repoDeps = createSessionRepoDeps(conn);
        // 显式类型标注切断两个构造之间的推断循环（注册表切片延后绑定，构造期不触发）。
        const sessions: DefaultSessionManager = new DefaultSessionManager({
            conn,
            projects: repoDeps.projects,
            sessions: repoDeps.sessions,
            messages: repoDeps.messages,
            vfs: repoDeps.vfs,
            // state 是可选装配；本装配只消费 getSessionAgentConfig（不读 workspace
            // 指针），占位读口不可达，仅为满足会话管理器的构造形状（与 chat 工厂同形）。
            state: state ?? { getCurrentAgentId: async () => Result.ok(undefined), getCurrentModelId: async () => Result.ok(undefined) },
            agentRegistry: { listAgentIds: (projectId) => registry.listAgentIds(projectId) },
        });
        const registry: AgentRegistryManager = new AgentRegistryManager({
            repository: new FileAgentDefinitionRepository(new RevisionAwareVfsService(conn, new VfsManager(new SqliteVfsEntryRepository(conn)), { source: "user" })),
            state,
            sessions: { getSessionAgentConfig: (id) => sessions.getSessionAgentConfig(id) },
            modelInfo: {
                // 与 ProviderModelService.getSavedById 同款：saved-model 仓储直读。
                getSavedById: (savedModelId) => new SqliteSavedModelRepository(conn).findById(savedModelId),
                // 与 ProviderManager.get 同款：repo 直读 + 悬空 providerId 归一
                // PROVIDER_NOT_FOUND（get 链路不触密钥库，secretStore 无需注入）。
                getProvider: async (id) => {
                    const found = await new SqliteProviderRepository(conn).findById(id);
                    if (!found.ok) return Result.err(found.error);
                    if (found.value == null) {
                        return Result.err(new AppError("PROVIDER_NOT_FOUND", { detail: `Provider not found: ${id}`, providerId: id }));
                    }
                    return Result.ok(found.value);
                },
            },
        });
        return registry;
    },

    /** 创建进程内的 agent 流式累积登记表（Map 薄封装）；返回标注端口（§5.4），实现本体见 {@link createAgentStreamRegistry}。 */
    createStreamRegistry(): AgentStreamRegistryPort {
        return createAgentStreamRegistry();
    },
} as const;
