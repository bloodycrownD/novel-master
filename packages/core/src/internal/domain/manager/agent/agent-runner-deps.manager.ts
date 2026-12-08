/**
 * AgentServiceFactory.createRunner 依赖单点装配 + 依赖集合类型。
 *
 * 原 bootstrap/agent/assemble-agent-runner-deps 全文件与 agent-service-factory 的
 * CreateAgentRunnerDeps 接口下沉本落点：manager 不能引 api/factory，装配本体与
 * 其入参/出参类型同居 manager/agent，run-agent-turn（service）改引本落点；对话轨 /
 * 事件轨差异经 includeCompactionOrchestrator 表达。
 *
 * @module domain/manager/agent/agent-runner-deps
 */

import type { BuiltinToolContext } from "@/internal/domain/manager/tool/builtin-tool-context.manager.js";
import type { ToolRegistry } from "@/internal/domain/component/tool/tool-registry.js";
import type { ProviderRepository } from "@/internal/domain/repo/provider/port/provider.port.js";
import type { SavedModelRepository } from "@/internal/domain/repo/provider/port/saved-model.port.js";
import { assert } from "@/internal/common/assert.js";
import type { CompactionConditionEvaluator } from "@/internal/domain/manager/compaction-conditions/compaction-condition-evaluator.manager.js";
import type { AgentSession, ChatAgentSession } from "@/internal/domain/manager/agent/chat-agent-session.manager.js";
import type { DefaultMessageManager } from "@/internal/domain/manager/chat/message.manager.js";
import type { DefaultModelRequestService } from "@/internal/domain/manager/provider/model-request.manager.js";
import type { DefaultMessageCheckpointService } from "@/internal/domain/manager/message-checkpoint/message-checkpoint.manager.js";
import type { SimpleEventBus } from "@/internal/common/events.js";
import type { SessionKkvService } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";
import type { AgentStreamRegistry } from "@/internal/domain/manager/agent/agent-stream-registry.manager.js";
import type { WorkplaceService } from "@/internal/domain/model/workplace/workplace.js";
import type { ChatMessageData } from "@/internal/domain/model/chat/message.js";
import type { AgentRunnerMessages, AgentRunnerPreferences, AgentRunnerSkills, AgentRunnerPromptTokenUsage, AgentRunnerLastPromptUsage, AgentRunnerCompaction } from "@/internal/domain/manager/agent/agent-runner.manager.js";

/** AgentServiceFactory.createRunner 依赖装配集合。 */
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

/** 工厂入参：对话轨 / 事件轨共用；差异经 includeCompactionOrchestrator 显式表达。 */
export interface AssembleAgentRunnerDepsInput {
    readonly session: ChatAgentSession;
    /** AgentTurnRuntimePort 或 EventActionDeps 的 runtime 切片（modelRequests、eventBus 等）；skills / preferences 用本功能既有窄切片（AgentRunnerSkills / AgentRunnerPreferences，签名照抄 port，结构兼容 runtime 端口），避免跨功能直引 manager 类。 */
    readonly runtime: {
        readonly messages: DefaultMessageManager;
        readonly modelRequests: Pick<DefaultModelRequestService, "request">;
        readonly messageCheckpoint: Pick<DefaultMessageCheckpointService, "capture" | "backfillMissingBaselines" | "release">;
        readonly eventBus: SimpleEventBus;
        readonly sessionKkv: SessionKkvService;
        readonly streamRegistry?: AgentStreamRegistry;
        readonly skills?: () => AgentRunnerSkills;
        readonly preferences?: AgentRunnerPreferences;
    } & {
        readonly workplace: (rootPath: string) => WorkplaceService;
        readonly savedModelRepo?: SavedModelRepository;
        /** 事件轨 savedModels 别名。 */
        readonly savedModels?: SavedModelRepository;
        readonly providerRepo?: Pick<ProviderRepository, "findById">;
        readonly providers?: Pick<ProviderRepository, "findById">;
        readonly compactionConditionEvaluator?: CompactionConditionEvaluator;
    };
    readonly registry: ToolRegistry<BuiltinToolContext>;
    readonly toolCtx: BuiltinToolContext;
    /** false → 省略 compactionConditions / eventOrchestrator（事件轨）。 */
    readonly includeCompactionOrchestrator: boolean;
}

/** AgentServiceFactory.createRunner 依赖装配集合。 */
export const AgentRunnerDepsAssembler = {
    /** 装配 AgentServiceFactory.createRunner 依赖；listVisibleSessionMessages 由 toolCtx.sessionId + runtime.messages 推导。 */
    assemble(input: AssembleAgentRunnerDepsInput): CreateAgentRunnerDeps {
        const savedModels = input.runtime.savedModelRepo ?? input.runtime.savedModels;
        const providers = input.runtime.providerRepo ?? input.runtime.providers;

        const base: CreateAgentRunnerDeps = {
            session: input.session,
            modelRequests: input.runtime.modelRequests,
            savedModels: savedModels as SavedModelRepository,
            providers,
            registry: input.registry,
            toolCtx: input.toolCtx,
            // skillAttach hydrate 用的技能服务工厂（透传 runtime.skills）。
            skills: input.runtime.skills,
            messageCheckpoint: input.runtime.messageCheckpoint,
            eventBus: input.runtime.eventBus,
            sessionKkv: input.runtime.sessionKkv,
            streamRegistry: input.runtime.streamRegistry,
            workplace: input.runtime.workplace,
            // tool_use 查找源（Gemini functionResponse 的函数名解析）收窄为可见-only：
            // 出站历史经 normalizeOrphanToolResultsForLlm（按可见历史配对）后，残留
            // tool_result 的 tool_use 必在可见集内——hidden 行给不出任何解析力，却要
            // 逐条解压（全量读 212ms vs 可见读 14ms，每步一发）。详见 agent-runner
            // 该依赖的使用点注释。
            // 读口改 Outcome 后在此转回数组：已知失败抛出交 runner 收口；未注入 hooks，
            // 中断分支不可达，命中即不变量破坏（断言而非取消语义）。
            listVisibleSessionMessages: async () => {
                const read = await input.runtime.messages.listBySession(input.toolCtx.sessionId, { includeHidden: false });
                // nm-throw: keep — Outcome→throw 转码：同 chat-agent-session 口径，交 runner catch 收口。
                if (read.kind === "failed") throw read.error;
                assert(read.kind === "completed", "listVisibleSessionMessages 未注入 hooks，listBySession 不应产生中断");
                return read.value;
            },
            // 思考上下文偏好窄切片透传（可选；未注入时 runner 等同默认开）。
            preferences: input.runtime.preferences,
        };

        if (!input.includeCompactionOrchestrator) {
            return base;
        }

        // 对话轨：注入压缩执行所需的 messages 以及压缩条件评估器。
        // agent-runner 检测到 compactionConditions 命中时直调 runCompaction，
        // 不再经 eventOrchestrator。
        return {
            ...base,
            compactionConditions: input.runtime.compactionConditionEvaluator,
            messages: input.runtime.messages,
        };
    },
} as const;
