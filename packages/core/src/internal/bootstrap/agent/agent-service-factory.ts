/**
 * service/agent 的工厂命名空间：runner / registry / abort / stream 四个装配入口
 * （bootstrap 是核心层组装根，装配落 bootstrap）。
 *
 * @module bootstrap/agent/agent-service-factory
 */

import type { AgentSession } from "@/internal/domain/manager/agent/chat-agent-session.manager.js";
import type { ToolRegistry } from "@/internal/domain/component/tool/tool-registry.js";
import type { BuiltinToolContext } from "@/internal/domain/manager/tool/builtin-tool-context.manager.js";
import type { ChatMessageData } from "@/internal/domain/model/chat/message.js";

import type { ProviderRepository } from "@/internal/domain/repo/provider/port/provider.port.js";
import type { SavedModelRepository } from "@/internal/domain/repo/provider/port/saved-model.port.js";
import type { DefaultModelRequestService } from "@/internal/domain/manager/provider/model-request.manager.js";
import type { DefaultMessageCheckpointService } from "@/internal/domain/manager/message-checkpoint/message-checkpoint.manager.js";
import type { SimpleEventBus } from "@/internal/common/events.js";
import type { SessionKkvService } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";
import type { WorkplaceService } from "@/internal/domain/model/workplace/workplace.js";
import type { CompactionConditionEvaluator } from "@/internal/bootstrap/compaction-conditions/compaction-factory.js";

import type { AgentStreamRegistry } from "@/internal/domain/manager/agent/agent-stream-registry.manager.js";
import { createAgentStreamRegistry } from "@/internal/domain/manager/agent/agent-stream-registry.manager.js";
import { DefaultAgentRunner, type AgentRunnerMessages, type AgentRunnerPreferences, type AgentRunnerSkills, type AgentRunnerPromptTokenUsage, type AgentRunnerLastPromptUsage, type AgentRunnerCompaction } from "@/internal/domain/manager/agent/agent-runner.manager.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { FileAgentDefinitionRepository } from "@/internal/domain/repo/agent/impl/file-based-agent-definition.repository.js";
import { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import { RevisionAwareVfsService } from "@/internal/domain/manager/vfs/revision-aware.manager.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import type { PersistentState } from "@/internal/domain/repo/persistent-state/port/persistent-state.port.js";
import { AgentRegistryManager } from "@/internal/domain/manager/agent/agent-registry.manager.js";
import type { AgentRegistryService } from "@/api/service/agent/port/agent-registry.port.js";
import { AbortScopeFactory } from "@/internal/domain/component/abort/create-abort-scope.js";
import type { AbortScope } from "@/internal/domain/component/abort/abort-scope.js";
import type { AgentAbortRegistry } from "@/internal/infra/abort/agent-abort-registry.js";
import { PromptTokenUsage } from "@/api/service/tokenizer/impl/prompt-usage.service.js";
import { LastPromptUsage } from "@/api/service/tokenizer/impl/last-prompt-usage.service.js";
import { Compaction } from "@/api/service/compaction-conditions/impl/run-compaction.service.js";

export interface CreateAgentRunnerDeps {
    readonly session: AgentSession;
    readonly modelRequests: Pick<DefaultModelRequestService, "request">;
    readonly savedModels: SavedModelRepository;
    readonly providers?: Pick<ProviderRepository, "findById">;
    readonly registry: ToolRegistry<BuiltinToolContext>;
    readonly toolCtx: BuiltinToolContext;
    /**
   * skillAttach hydrate（`$技能` 首次引用附全文）的技能服务工厂；不随 D4
   * （skill deny）置空——显式引用不受工具禁用影响。
   */
    readonly skills?: () => AgentRunnerSkills;
    readonly eventBus: SimpleEventBus;
    /** 常驻工作区前缀经 {@link assembleWorkplaceDisplay} 读写。 */
    readonly sessionKkv: SessionKkvService;
    readonly workplace: (rootPath: string) => WorkplaceService;
    /**
   * mutating 工具并行 settled 后同步 checkpoint；失败会中断当前 agent run。
   * @remarks 在 append tool_results 之前 await，避免对话继续但无 checkpoint。
   */
    readonly messageCheckpoint?: Pick<DefaultMessageCheckpointService, "capture" | "backfillMissingBaselines" | "release">;
    readonly compactionConditions?: CompactionConditionEvaluator;
    /** 压缩执行所需的消息服务（hide + 截断入口）；对话轨由 assembleAgentRunnerDeps 注入。 */
    readonly messages?: AgentRunnerMessages;
    /** prompt token 用量写口；缺省由 createRunner 以 PromptTokenUsage 单例默认填充。 */
    readonly promptTokenUsage?: AgentRunnerPromptTokenUsage;
    /** 每 run 终值用量回锚读口；缺省由 createRunner 以 LastPromptUsage 单例默认填充。 */
    readonly lastPromptUsage?: AgentRunnerLastPromptUsage;
    /** 压缩执行器；缺省由 createRunner 以 Compaction 单例默认填充。 */
    readonly compaction?: AgentRunnerCompaction;
    /**
   * 每步模型请求的 tool_use 查找源（Gemini `functionResponse.name` 解析 +
   * hidden tool_use 的合成 model turn）。**可见-only**：出站历史先经
   * `normalizeOrphanToolResultsForLlm`（按可见历史配对，hidden 的 tool_use
   * 不算配对），残留 tool_result 的 tool_use 必在可见集内——所以可见集
   * 解析力等价于全量，却省掉 hidden 行的逐条解压（全量读 212ms → 14ms）。
   * 懒求值：本 step 的可见窗口落定后再取（含本 step 压缩产物）。
   */
    readonly listVisibleSessionMessages?: () => Promise<readonly ChatMessageData[]>;
    /** 按 sessionId 累积 in-flight 流式 partial，供子会话首次进入查询。 */
    readonly streamRegistry?: AgentStreamRegistry;
    /** 思考上下文偏好窄切片（每 run 一次快照；未注入时等同默认开）。 */
    readonly preferences?: AgentRunnerPreferences;
}

export const AgentServiceFactory = {
    /** Creates an agent runner with injected dependencies.（原 createAgentRunner） */
    createRunner(deps: CreateAgentRunnerDeps): DefaultAgentRunner {
        return new DefaultAgentRunner({ ...deps, promptTokenUsage: deps.promptTokenUsage ?? PromptTokenUsage, lastPromptUsage: deps.lastPromptUsage ?? LastPromptUsage, compaction: deps.compaction ?? Compaction });
    },

    /**
   * 组装文件后端的 Agent 定义仓储（变更点 3：VFS 能力改构造注入后，RevisionAware
   * 包装的装配编排从 repository 上移到本装配点；写侧 source='user' 口径不变）。
   */
    createFileAgentDefinitionRepository(conn: TdbcConnection): FileAgentDefinitionRepository {
        return new FileAgentDefinitionRepository(new RevisionAwareVfsService(conn, new VfsManager(new SqliteVfsEntryRepository(conn)), { source: "user" }));
    },

    /**
   * 创建文件后端的 Agent 注册表管理器（裁定五下沉：实现宿主；结构满足
   * {@link AgentRegistryService} 端口，应用侧 runtime 字段类型不变）。
   *
   * @param conn - NovelMasterBootstrap.bootstrap 之后已打开的连接
   * @param state - 可选；注入时 {@link AgentRegistryManager.delete} 会重置当前指针
   */
    createRegistry(conn: TdbcConnection, state?: PersistentState): AgentRegistryService {
        return new AgentRegistryManager({ repository: AgentServiceFactory.createFileAgentDefinitionRepository(conn), state });
    },

    /**
   * 创建一个进程内的 AgentAbortRegistry（scope 薄包装）。（原 createAgentAbortRegistry）
   *
   * register/tryRegister 内部走 `AbortScopeFactory.fromController(controller)`，与 run 根 scope
   * 共用同一 WeakMap memoize 实例（spec §二：**不另建缓存 Map**）——因此
   * `abort(sessionId)` 命中的 scope 就是 run-agent-turn 里的根 scope，
   * `reason` 会如实记为 `"user-stop"`（T-S24）。
   */
    createAbortRegistry(): AgentAbortRegistry {
        const scopes = new Map<string, AbortScope>();

        return {
            register(sessionId, controller) {
                scopes.set(sessionId, AbortScopeFactory.fromController(controller));
            },
            tryRegister(sessionId, controller) {
                // 判重与写入同同步段完成：已占用则一个字节都不动（不覆盖既有 scope）。
                if (scopes.has(sessionId)) {
                    return false;
                }
                scopes.set(sessionId, AbortScopeFactory.fromController(controller));
                return true;
            },
            abort(sessionId) {
                // 不删——删除由 finally 的 unregister 完成，避免 abort 与反注册的时序竞态。
                // scope.abort 内部会 controller.abort()，并把 reason 记为 user-stop。
                scopes.get(sessionId)?.abort("user-stop");
            },
            unregister(sessionId, controller) {
                // 所有权比对：只有同一 controller 对应的 memoize 实例才删，防误删新 run。
                if (scopes.get(sessionId) === AbortScopeFactory.fromController(controller)) {
                    scopes.delete(sessionId);
                }
            },
            has(sessionId) {
                return scopes.has(sessionId);
            },
        };
    },

    /** 创建进程内的 AgentStreamRegistry（Map 薄封装）；实现本体见 {@link createAgentStreamRegistry}。 */
    createStreamRegistry(): AgentStreamRegistry {
        return createAgentStreamRegistry();
    },
} as const;
