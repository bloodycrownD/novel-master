/**
 * 聊天发送编排（编排 1 步 + runner 内 2 步）。
 *
 * ## 编排（本模块）
 * 1. 外层新 append：直 concat = attach(@扫描)∪annotate → append(user, 原文, attachments)。
 *
 * ## Runner 内（agent-runner 每 step；本模块不调用 wrap/assemble）
 * 2. `assembleWorkplaceDisplay` → layout → normalize → protocol map
 * 3. `prepareUserMessagesForPrompt`（hydrate+wrap；S0）
 *
 * ## 契约
 * - App `attachments` 入参仅 `source===attach` 生效；误传的 `user_ops` 预览一律丢弃；
 *   `@` 扫描仍由 Core 合并；禁止 composer status 原样当 payload。
 * - workplace 不再走附件通道：规则变更靠 `refreshRuleSnapshot` + 常驻前缀 S0 注入。
 * - `hasInput` / `shouldAppendNewUser`：正文 / attach / annotateDrafts。
 * - 有 `annotateDrafts` 时本轮视 `allowResumeWithoutInput` 为 false（禁空续跑 re-append）。
 * - annotate 附件 **concat** 追加，禁止 `mergeAttachmentsByPath` / path 去重。
 * - wrap/assemble **不**在本模块写库（T-SR0）；双渲染只读。
 *
 * @module service/agent/impl/run-agent-turn.service
 */

import {AgentTools} from "@/internal/domain/manager/agent/resolve-agent-tools.manager.js";
import {AgentDefinitionValidator} from "@/internal/domain/component/agent/validate-agent-definition.js";
import type {AgentDefinition} from "@/api/model/agent/agent-definition.js";
import type {AgentRunResult} from "@/api/model/agent/agent-run-result.js";
import {BuiltinTools} from "@/internal/domain/manager/tool/register-builtin-tools.manager.js";
import type {
    BuiltinToolContext,
    BuiltinToolSearchContext,
    BuiltinToolSkillsContext,
    RunChildAgentOptions
} from "@/internal/domain/manager/tool/builtin-tool-context.manager.js";
import type {McpConnectionManager} from "@/internal/domain/repo/mcp/port/mcp-connection.port.js";
import {SKILL_TOOL_NAME} from "@/internal/domain/model/tool/tool.js";
import type {SearchConfigStore} from "@/api/model/search/search-config-store.js";
import {SEARCH_TOOL_NAME} from "@/internal/domain/manager/tool/search/search-tool.manager.js";
import {ToolRegistry} from "@/internal/domain/component/tool/tool-registry.js";
import {AgentAllowedPaths} from "@/internal/domain/component/vfs/agent-allowed-paths.js";
import {VfsRoots} from "@/api/model/vfs/vfs-roots.js";
import {FilteringVfsService} from "@/internal/domain/manager/vfs/filtering-vfs.manager.js";
import type {SimpleEventBus} from "@/api/common/events.js";
import {AppError, AppErrorOps} from "@/api/common/errors/app-error.js";
import {AbortScopeFactory} from "@/internal/domain/component/abort/create-abort-scope.js";
import type {AbortScope} from "@/api/model/abort/abort-scope.js";
import type {CoreMessageKey} from "@/api/common/i18n/keys.js";
import {Result} from "@/api/common/errors/either.js";
import {TextBlocks} from "@/api/model/chat/text-blocks.js";

import {
    EVENT_AGENT_RUN_FAILED,
    EVENT_AGENT_RUN_FINISHED,
    EVENT_SUBAGENT_CHILD_SESSION_CREATED
} from "@/api/model/events/event-types.js";
import type {SendAnnotateDraft} from "@/api/model/chat/annotate-draft.schema.js";
import type {ComposerDraftTokenRange} from "@/api/model/chat/composer-draft.schema.js";
import type {MessageAttachment} from "@/api/model/chat/message-attachment.schema.js";
import {AttachmentXmlCodec} from "@/internal/domain/component/chat/attachment/attachment-xml-codec.js";
import {AttachmentScanner} from "@/internal/domain/component/chat/attachment/attachment-scanner.js";
import type {CompactionConditionEvaluator} from "@/internal/domain/manager/compaction-conditions/compaction-condition-evaluator.manager.js";
import {CoordinatedWrite} from "@/internal/domain/component/common/coordinated-write.js";
import type {DefaultMessageCheckpointService} from "@/internal/domain/manager/message-checkpoint/message-checkpoint.manager.js";
import type {MessageRuntimeService} from "@/api/service/chat/port/runtime-slice.port.js";
import type {DefaultSessionManager} from "@/internal/domain/manager/chat/session.manager.js";
import type {DefaultModelRequestService} from "@/internal/domain/manager/provider/model-request.manager.js";
import type {LlmStreamEvent} from "@/internal/domain/model/llm/llm-protocol-types.js";
import type {ProviderRepository} from "@/internal/domain/repo/provider/port/provider.port.js";
import type {SavedModelRepository} from "@/internal/domain/repo/provider/port/saved-model.port.js";
import type {VfsService} from "@/internal/domain/model/vfs/vfs-service.js";
import type {WorkplaceService} from "@/internal/domain/model/workplace/workplace.js";
import type {SessionKkvService} from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";
import type {AgentRegistryManager} from "@/internal/domain/manager/agent/agent-registry.manager.js";
import type {AgentAbortRegistry} from "@/api/model/abort/agent-abort-registry.js";
import type {AgentStreamRegistry, AgentStreamRegistryHandle} from "@/internal/domain/manager/agent/agent-stream-registry.manager.js";
import type {SkillsManager} from "@/internal/domain/manager/skills/skills.manager.js";
import type {PersistentPreferencesManager} from "@/internal/domain/manager/persistent-preferences/persistent-preferences.manager.js";
import {AgentServiceFactory} from "@/api/factory/agent/agent-service-factory.js";
import {ChatAgentSession} from "@/internal/domain/manager/agent/chat-agent-session.manager.js";
import {DEFAULT_AGENT_MAX_STEPS} from "@/internal/domain/component/agent/agent-run-max-steps.js";
import {AgentRunnerDepsAssembler} from "@/internal/domain/manager/agent/agent-runner-deps.manager.js";
import {type AgentRunRuntimePort, AgentRunShared} from "@/internal/domain/manager/agent/agent-run-shared.manager.js";
import {AgentProjectResolver} from "@/internal/domain/manager/agent/resolve-agent-for-project.manager.js";
import type {AgentTurnScope} from "../port/agent-turn.port.js";
import {LogFactory} from "@/api/common/log/logger.js";

const log = LogFactory.create("agent.turn");
const searchLog = LogFactory.create("tool.search");

/** Runtime surface required to run one agent dialogue turn. */
export interface AgentTurnRuntimePort extends AgentRunRuntimePort {
    /**
     * Agent abort registry：按 sessionId 索引 in-flight run 的 controller，
     * 给 mobile / desktop 停止按钮一个统一中断入口。
     *
     * 字段名固定为 `agentAbortRegistry`（不能与 runtime 上的泛化 `abortRegistry`
     * 同名）：泛化 registry 的 key 是 `ABORT_KEY.agent(sessionId)`，用裸 sessionId
     * 注册会让停止按钮按 `agent:<sessionId>` 派发永远 miss。
     *
     * CLI 不注入也能跑（`agentAbortRegistry?.register(...)` 空安全）。
     */
    readonly agentAbortRegistry?: AgentAbortRegistry;
    /**
     * Agent stream registry：按 sessionId 索引 in-flight run 的流式累积文本，
     * 供子会话页首次进入时查询已生成的 partial（eventBus 无 replay）。
     *
     * CLI 不注入也能跑（`streamRegistry?.register(...)` 空安全）。
     */
    readonly streamRegistry?: AgentStreamRegistry;
    /**
     * 工作区 agent 注册表管理器（裁定五下沉：实现宿主，Pick 三读口与
     * {@link AgentRunRuntimePort} 的窄声明兼容——test 树结构 mock 免私有字段约束）。
     * `runChildAgent` 装配子 agent 时需要 `list()` 拿可选 name、需要
     * `createSubSession` 建子 session（P0-3）。
     */
    readonly agentRegistry: Pick<AgentRegistryManager, "list" | "listAgentIds" | "get">;
    /**
     * 会话管理器。父接口已声明窄类型 `{ getSessionAgentConfig }`，这里重新声明
     * 收窄到 {@link DefaultSessionManager} 的三成员（含 `createSubSession`）。
     */
    readonly sessions: Pick<DefaultSessionManager, "get" | "getSessionAgentConfig" | "createSubSession">;
    /** 消息运行时读口（runtime-slice 公开端口，值由 ChatServiceFactory 产出的管理器实例承担）：两端 runtime 均已按本端口声明。 */
    readonly messages: MessageRuntimeService;
    readonly messageCheckpoint: Pick<DefaultMessageCheckpointService, "capture" | "backfillMissingBaselines" | "release">;
    readonly modelRequests: Pick<DefaultModelRequestService, "request">;
    readonly savedModelRepo: SavedModelRepository;
    readonly providerRepo?: Pick<ProviderRepository, "findById">;
    readonly eventBus: SimpleEventBus;
    readonly compactionConditionEvaluator: CompactionConditionEvaluator;
    /** write 成功后 upsert `file_cache`；须由 runtime 注入。 */
    readonly sessionKkv: SessionKkvService;
    readonly state: AgentRunRuntimePort["state"];

    /** 单树 VFS（统一路径模型唯一服务）：会话/项目/meta 全部走同一棵树。 */
    vfs(): VfsService;

    workplace(rootPath: string): WorkplaceService;

    /**
     * 技能服务惰性工厂（skill 工具用）。三端 runtime 均已暴露；
     * 声明为可选是为了不强制旧测试 mock 补字段——未注入时 skill
     * 的 run 抛 ToolError，且 description 预算跳过（不产生 IO）。
     */
    readonly skills?: () => Pick<SkillsManager, "effectiveSkills" | "readSkillFile" | "listSkills">;
    /**
     * 偏好窄切片。三端 runtime 对象均已携带完整偏好字段，结构化兼容无需 app 端改动；
     * 声明为可选是为了不强制旧测试 mock 补字段——thinkingContext 未注入
     * 时等同默认关，subagentStream 未注入时等同默认开。
     */
    readonly preferences?: Pick<PersistentPreferencesManager, "getThinkingContextEnabled" | "getSubagentStreamEnabled">;
    /**
     * 搜索配置存储（search 工具用）：desktop / mobile runtime 用 core 导出
     * 的 `SearchConfig.createStore(kkv + secretStore)` 工厂装配。
     *
     * 可选声明照 preferences Pick 先例——不强制旧测试 mock 补字段；未注入
     * 时（CLI 无 kkv）search 工具 run 返回可读错误，恒不可用（known
     * limitation，后续迭代 CLI 接入 kkv 后补一行装配即可启用）。
     */
    readonly searchConfig?: SearchConfigStore;
    /**
     * MCP 运行时切片（spec §D / Step 10）：装配期经 `connectionManager.
     * cachedTools()` 读工具缓存（同步、不联网），在名单筛选后把 `mcp` 占位
     * 替换成实际注册的 `mcp__` 复合名工具（子 run 复用同一份缓存，天然不重复
     * tools/list），工具 run 经 `callTool` 调用。可选照 searchConfig /
     * preferences 先例——不强制旧测试 mock 补字段；未注入 = 无 MCP 能力，
     * 筛选后只注销占位（回滚口径：移除装配即回到「无 MCP」状态，core 其余
     * 功能零影响）。
     */
    readonly mcp?: { readonly connectionManager: McpConnectionManager };
}

/** 装配期工具注册表（`BuiltinToolContext` 绑定；主 / 子装配点共用）。 */
type AgentToolRegistry = ToolRegistry<BuiltinToolContext>;

interface RunAgentTurnAfterResolveContext {
    readonly scope: AgentTurnScope;
    readonly definition: AgentDefinition;
    readonly savedModelId: string;
    readonly workspaceModelId: string;
    readonly stream: boolean;
}

export interface RunAgentTurnOptions {
    readonly stream?: boolean;
    /**
     * 空 content 续跑且末条为 user（含 App Composer 空发）。
     * 跳过「content 非空」校验；不 append user。
     * workplace 已不再走附件通道，故无 workplace 差集概念；该能力仅为三端共用的空续跑兼容。
     *
     * 三端共用（mobile/desktop/CLI）的空续跑能力，保留不动。
     */
    readonly allowResumeWithoutInput?: boolean;
    /**
     * 调用方的取消作用域：作为本 run 根 scope 的 parent 级联。
     *
     * 取消不是错误（`checkpoint()` 返回 `Interrupt | null`）；不传视为不可取消。
     */
    readonly scope?: AbortScope;
    /** CLI stdout 流式回调；App 经 eventBus，通常不传。 */
    readonly onStream?: (event: LlmStreamEvent) => void;
    /**
     * Composer 显式附件；**仅** `source===attach` 生效。
     * 误传的 `user_ops` 预览一律丢弃（filter 保留拦截）；`@` 扫描由 Core 合并。
     * workplace 为历史只读兼容，新数据不再产生。
     *
     * **D9**：发送侧按确认胶囊区间预扫出的附件也经这里进入——合并时位于
     * existing 位（`mergeAttachmentsWithScannedAtPaths` 已有优先），优先于
     * {@link excludedScanRanges} 掩码后的全量扫描结果。
     */
    readonly attachments?: readonly MessageAttachment[];
    /**
     * Composer 确认胶囊区间（`[start, end)`，相对正文；D9 发送链区间感知）。
     *
     * chip 模型（D8）插入不产生分隔空格，贴邻 token（`$A$B` / `@path$技能`）
     * 全量扫描认不出：发送侧已按区间逐段扫描并把结果放进 {@link attachments}
     * （`source === 'attach'`），本字段只供**全量扫描掩码**——扫描前把区间替换成
     * 等长空白，避免 `$技能` 被并进 `@path`、避免区间内 token 重复扫描。
     * 缺失或空数组 → 全量扫描不掩码，与历史行为逐字节一致。
     * 越界/重叠区间由本段掩码逻辑夹取与过滤。
     */
    readonly excludedScanRanges?: readonly ComposerDraftTokenRange[];
    /**
     * App 本轮未发送批注草稿（文件形 | 消息形联合）；Core 物化为 `action:annotate` 并 **concat** 进落库。
     * 非空时计入 hasInput / shouldAppendNewUser，且禁止空续跑 re-append。
     * Desktop 可继续只传文件形 `AnnotateDraft[]`（联合向后兼容）。
     */
    readonly annotateDrafts?: readonly SendAnnotateDraft[];
    readonly onUserMessageAppended?: () => void | Promise<void>;
    readonly onAfterResolveModel?: (ctx: RunAgentTurnAfterResolveContext) => void | Promise<void>;
    readonly onRunFailed?: (ctx: {
        readonly stage: string;
        readonly error: unknown;
        readonly scope: AgentTurnScope;
        readonly savedModelId?: string;
        readonly stream: boolean
    }) => void;
}

/** 子代理模型解析结果（与 `BuiltinToolSubagentContext.resolveChildModelId` 的返回形状一致）。 */
type ChildModelIds = {
    readonly savedModelId: string;
    readonly workspaceModelId: string;
};

/**
 * 聊天发送编排 namespace 的类型面（显式注解，`as const` 推断的方法类型
 * 不参与属性访问的调用期收窄，注解后成员签名稳定可查）。
 */
interface AgentTurnServiceHelpers {
    offsetToSourceLineCol(sourceText: string, offset: number): { readonly line: number; readonly col: number };

    assembleSkillsToolContext(runtime: Pick<AgentTurnRuntimePort, "skills">, projectId: string, registry: AgentToolRegistry): Promise<Result<BuiltinToolSkillsContext | undefined, AppError>>;

    assembleSearchToolContext(store: SearchConfigStore): Promise<BuiltinToolSearchContext>;

    /** 没有可用引擎（快照为空）时把 `search` 工具从本轮注册表摘掉。 */
    applySearchToolAvailability(registry: AgentToolRegistry, searchCtx: BuiltinToolSearchContext | undefined): void;

    assembleMcpTools(runtime: Pick<AgentTurnRuntimePort, "mcp">, registry: AgentToolRegistry): void;

    mapResolveError<T>(fn: () => Promise<Result<T, AppError>>): Promise<T>;

    resolveChildModel(def: AgentDefinition, fallbackSavedModelId: string, workspaceModelId: string, missingKey: CoreMessageKey): Result<ChildModelIds, AppError<"AGENT_MODEL_NOT_SET">>;

    run(runtime: AgentTurnRuntimePort, scope: AgentTurnScope, userContent: string, options?: RunAgentTurnOptions): Promise<Result<AgentRunResult, AppError>>;

    safePublish(runtime: AgentTurnRuntimePort, type: string, payload: Record<string, unknown>): void;

    syntheticCancelledResult(): AgentRunResult;

    publishPreludeRunFinished(runtime: AgentTurnRuntimePort, scope: AgentTurnScope): void;

    subscribeQuietly(runtime: AgentTurnRuntimePort, type: string, handler: (payload: unknown) => void): {
        unsubscribe: () => void
    };

    runChildAgent(args: {
        readonly runtime: AgentTurnRuntimePort;
        readonly parentProjectId: string;
        /** 根父会话 id（工作区归属；嵌套时透传，不指向中间子会话）。 */
        readonly parentSessionId: string;
        readonly parentDepth: number;
        /** 父 run 的取消 scope：子 scope 由它派生（父 abort → 子 `"parent"` 级联）。 */
        readonly parentScope: AbortScope;
        readonly def: AgentDefinition;
        readonly childSessionId: string;
        readonly opts: RunChildAgentOptions;
        /** 父会话的可见范围（spec §3.3）：装配点生成后原样透传，子/孙代理不重算。 */
        readonly allowedPaths: readonly string[];
    }): Promise<Result<AgentRunResult, AppError>>;
}

/** 前奏停止检查点：scope 已带 reason（用户停止 / 父级级联已兑现）→ 合成 cancelled 结果，否则 undefined（主 run 与子 run 前奏检查点共用）。 */
const preludeAbortResult = (scope: AbortScope): AgentRunResult | undefined => (scope.reason !== null ? AgentTurnService.syntheticCancelledResult() : undefined);

/**
 * 聊天发送编排 namespace（编排 + runner 装配 + 子代理派生 + 前奏收口）。
 */
export const AgentTurnService: AgentTurnServiceHelpers = {
    /** 0-based 字符偏移 → 1-based 行列；用于批注行号补算。 */
    offsetToSourceLineCol(sourceText: string, offset: number): { readonly line: number; readonly col: number } {
        let line = 1;
        let col = 1;
        for (let i = 0; i < offset; i++) {
            const ch = sourceText[i]!;
            if (ch === "\r") {
                if (sourceText[i + 1] === "\n") {
                    i++;
                }
                line++;
                col = 1;
            } else if (ch === "\n") {
                line++;
                col = 1;
            } else {
                col++;
            }
        }
        return {line, col};
    },

    /**
     * 预算并装配 `skill` 工具上下文（主 / 子两个装配点共用，D2）。
     *
     * 清单按传入 projectId 解析（子代理传父会话 projectId，与「子代理共享
     * 父工作区」语义一致）。resolve 后 registry 不含 skill（policy deny，
     * D4）时跳过 effectiveSkills 预算、返回 `Result.ok(undefined)`——工具仍
     * 注册在 probe，但本 run 的 toolCtx 不带 skills 闭包，LLM 也看不到该工具。
     * effectiveSkills 读取失败沿 `Result.err` 交回，由调用方收口（主装配点交
     * finishTurnFailure、子装配点交 task 工具），不静默降级成「无技能工具」。
     *
     * 注：skillsIndex（提示词技能索引）的 D4 置空联动属 Step 10，不在本函数范围。
     */
    async assembleSkillsToolContext(runtime: Pick<AgentTurnRuntimePort, "skills">, projectId: string, registry: AgentToolRegistry): Promise<Result<BuiltinToolSkillsContext | undefined, AppError>> {
        const service = runtime.skills?.();
        if (service == null) return Result.ok(undefined);
        if (!registry.list().includes(SKILL_TOOL_NAME)) return Result.ok(undefined);
        const effective = await service.effectiveSkills(projectId);
        if (!effective.ok) return Result.err(effective.error);
        // referencedNames：seen 共享（方向 A）的可变集合，runner 每步 prepare 后回填
        return Result.ok({service, projectId, effective: effective.value, referencedNames: new Set<string>()});
    },

    /**
     * 装配 `search` 工具闭包（主 / 子两个装配点共用）：绑定 runtime 的
     * SearchConfigStore，并装配期预读一次 `readConfig()` 拼描述快照
     * （照 `skills.effective` 先例——工具 description 是同步 lambda，逐引擎
     * 参数说明只能在装配期预算）。
     *
     * 快照口径 = 串行链同款：`canRun`（enabled ∩ 配置完整，含 key / baseUrl
     * 就绪）∩ 按 engineOrderV2 序；paramHint 不限长，装配期原样透传（v3 起已
     * 废除「保存拒绝 + 装配期截断 500」双道限长，保存路径只扫密钥不扫长度）。
     *
     * 装配失败降级：`readConfig` 的 Err（四期门⑦沿返回值到达）→ 空快照 +
     * 一条 warn，search 工具照旧装配（引擎链解析在 run 内自会报错），不让
     * 搜索配置读取失败击穿整个 agent turn。
     */
// nm-style: keep-public — 19 处测试直接 import 锁装配期快照口径（本片禁改测试）；生产侧主 / 子两个装配点直接调用。
    async assembleSearchToolContext(store: SearchConfigStore): Promise<BuiltinToolSearchContext> {
        let engineSnapshot: BuiltinToolSearchContext["engineSnapshot"] = [];
        // 已知失败沿 Result 到达（四期门⑦）：读取失败降级空快照 + warn，search
        // 工具照旧装配（引擎链解析在 run 内自会报错），不让配置读取失败击穿 turn。
        const config = await store.readConfig();
        if (!config.ok) {
            searchLog.warn("读取搜索配置失败，search 工具描述快照降级为空", {error: config.error});
        } else {
            const runnable = new Set(config.value.canRun);
            engineSnapshot = config.value.engines
                .filter((engine) => runnable.has(engine.id))
                .map((engine) => ({
                    id: engine.id,
                    name: engine.name,
                    paramHint: engine.paramHint,
                }));
            // 排障插桩（正式包也可观测）：装配期读模型的逐引擎状态 + canRun + 快照。
            searchLog.info("搜索上下文装配", {
                engines: config.value.engines.map((engine) => ({
                    id: engine.id,
                    enabled: engine.enabled,
                    needsKey: engine.needsKey,
                    hasKey: engine.hasKey,
                    needsBaseUrl: engine.needsBaseUrl
                })),
                canRun: config.value.canRun,
                snapshot: engineSnapshot.map((engine) => engine.id),
            });
        }
        return {
            resolveEngineChain: (inputEngine) => store.resolveEngineChain(inputEngine),
            engineSnapshot,
        };
    },

    /**
     * 没有可用引擎时把 `search` 工具从本轮注册表摘掉（主 / 子两个装配点都调）：可用引擎 =
     * 快照里那些「已启用且配置完整」的；全部关闭（或一个都没配好）时快照为空，此时对模型
     * 来说就和没添加搜索工具一样——不出现在工具列表、不占上下文，而不是留一个只会回复
     * 「当前没有可用引擎」的空壳。读取配置失败同样是空快照，一并按不可用处理。
     * 没注入搜索配置的宿主（searchCtx 为空）不在这里判断，工具照旧。
     */
    applySearchToolAvailability(registry: AgentToolRegistry, searchCtx: BuiltinToolSearchContext | undefined): void {
        if (searchCtx != null && searchCtx.engineSnapshot.length === 0) {
            registry.unregister(SEARCH_TOOL_NAME);
        }
    },

    /**
     * MCP 占位替换（spec §D / Step 10）：在名单筛选**之后**调用。筛选结果含
     * 占位 `mcp` 时交给 `BuiltinTools.registerMcpTools` 注销并换上 `mcp__`
     * 复合名工具（读 `cachedTools()` 同步缓存，不联网；工具定义只在「连接」
     * 成功时整体替换，主 / 子 run 读到的是同一份缓存）。mcp 切片未注入（CLI /
     * 旧 mock 兼容，同 skills / searchConfig 口径）时只注销占位——占位不能
     * 因为没有东西可替换就留在注册表里。筛选结果不含占位（deny 含 mcp 或
     * allow 未列）时什么都不做。
     */
    assembleMcpTools(runtime: Pick<AgentTurnRuntimePort, "mcp">, registry: AgentToolRegistry): void {
        if (registry.get("mcp") == null) return;
        if (runtime.mcp == null) {
            registry.unregister("mcp");
            return;
        }
        BuiltinTools.registerMcpTools(registry, runtime.mcp.connectionManager.cachedTools(), runtime.mcp.connectionManager);
    },

    /**
     * resolve 链失败转码（Result 入参，五期门⑦）：本函数是 Result → throw 的转码
     * 边界——失败原样抛 `result.error`（AppError 自带 key/messageKey）。在 turn 内
     * 抛出的由下方 catch 的 `AppError → Result.err` 收口；desktop 的 `OrThrow`
     * 包装（mapResolveError 的直接消费方）保留 rejection 契约。
     */
// nm-style: keep-public — desktop agent-run.service 的 resolve 包装直接消费（三端同一转码口径）。
    async mapResolveError<T>(fn: () => Promise<Result<T, AppError>>): Promise<T> {
        const result = await fn();
        // nm-throw: keep — Result→throw 边界 adapter（三端 resolve 包装同一转码口径，p17 C5 合并产物）。
        if (!result.ok) throw result.error;
        return result.value;
    },

    /**
     * 子代理模型 pin 解析（域校验）：子 pin → 父级 savedModelId → 失败 Result。
     *
     * 不走 workspace fallback；主 / 子两个装配点共用同一条校验，error key 由调用点给。
     * 闭包调用点按边界转 `throw`（`task` 工具的 run 是抛错边界）。
     */
    resolveChildModel(def: AgentDefinition, fallbackSavedModelId: string, workspaceModelId: string, missingKey: CoreMessageKey): Result<ChildModelIds, AppError<"AGENT_MODEL_NOT_SET">> {
        const savedModelId = def.model ?? fallbackSavedModelId;
        if (savedModelId == null || savedModelId === "") {
            // missingKey（subagent/grandchild_model_missing）走 descriptor 通道接管 messageKey，码表文案模板保持既有。
            return Result.err(new AppError("AGENT_MODEL_NOT_SET", {descriptor: {key: missingKey}}));
        }
        return Result.ok({savedModelId, workspaceModelId});
    },

    /**
     * Appends a user message (optional) and runs the agent loop (streaming via event bus).
     *
     * **abort 注册前移（2026-09-30 实锤，用户报「发送期间无法终止」）**：controller
     * 原先直到 runner 起步前才注册，中间隔着 backfill / resolve / append / capture /
     * 技能预算等**整段前奏**（大会话上是秒级）——期间 `agentAbortRegistry.abort(sessionId)`
     * 找不到 controller，`stopRun` 返回 false 把停止意图**整个丢掉**（不是延迟，是丢），
     * 用户体感就是「点了停止没反应，然后它照旧开始生成」。现在从函数入口就注册：
     * run 被受理即视为在途（与 mobile 发送门禁 / 校准探针的「在途」口径一致），
     * 前奏期间的停止照样命中 controller。兑现不再只靠 runner 起步后的第一个检查点
     * （`loop_start`）——前奏内部在 append+capture 之后与 runner.run 之前各有一道
     * 检查点（见 `preludeAbortResult`），命中即跳过剩余前奏、以合成 cancelled 结果
     * 收尾（runner 未起步，不发 RUN_STARTED/RUN_FINISHED；用户消息已在 append 阶段
     * 落库，保留；undo_send 可回收）。
     *
     * 反注册仍由内层 finally 完成（保持原顺序）；这里再挂一道**幂等**兜底，
     * 覆盖「前奏抛错、内层 try 尚未进入」的路径——否则陈旧 controller 会让
     * `agentAbortRegistry.has` 永久为真，卡死该会话后续的发送门禁。
     */
    /** 已知失败沿 `Result.err` 交回（四期门⑦）：前奏期失败由本函数内联补 FAILED(runId:'')（与 catch 同款记账）；未知异常仍抛，调用方 catch 兜底。 */
    async run(runtime: AgentTurnRuntimePort, scope: AgentTurnScope, userContent: string, options?: RunAgentTurnOptions): Promise<Result<AgentRunResult, AppError>> {
        // 主 run 始终自建 internalController 作为注册目标。根 scope 与它绑定在同一个
        // WeakMap memoize 上：`agentAbortRegistry.register(sessionId, internalController)`
        // 内部取到的就是本 run 的根 scope，`registry.abort(sessionId)` → controller.abort()
        // → `rootScope.reason === "user-stop"`，不会出现「signal 停了但 reason 恒 null」。
        //
        // **必须先进根 scope 再注册**（spec §已知限制）：反序会让门面先 memoize 出无
        // parent 的实例，caller 传入的 `options.scope` 级联静默丢失。
        //
        // runner.run 拿根 scope（`AgentRunOptions.scope`）；根 scope 的 signal 同时作为
        // task 工具内子 agent run 的 parentSignal，让 registry.abort(sessionId) 也能级联
        // 到子 run。
        const internalController = new AbortController();
        const rootScope = AbortScopeFactory.create({
            controller: internalController,
            ...(options?.scope !== undefined ? {parent: options.scope} : {}),
        });
        runtime.agentAbortRegistry?.register(scope.sessionId, internalController);
        try {
            let stage = "start";
            /**
             * runner 是否已起步（`await runner.run(...)` 紧前置真）。
             *
             * 用途：区分「前奏期失败」与「runner 期失败」——只有后者才调
             * {@link RunAgentTurnOptions.onRunFailed}（它的语义是 runner 期失败的前奏
             * 快照）。**不**用于判断要不要补发 FAILED，见下面的 `runnerEmittedTerminal`。
             *
             * 声明在收口 try **之外**——catch 与 finally 都要读它。
             */
            let runnerEntered = false;
            /**
             * 本次 run 期间 core 是否已发过**真实 runId** 的终态事件（FINISHED/FAILED）。
             *
             * 这是 catch 里「要不要补发 FAILED(runId:'')」的**唯一**判据，比 spec 的
             * `!runnerEntered` 守卫更强一档：r3-run-2 把 STARTED 下移到 agent-runner 主 try
             * 紧前后，`runnerEntered=true` 与「STARTED 真的发出去了」之间还夹着一小段
             * runner 自身的前置 IO（`savedModels.findById` / preferences 读）。那段抛错时
             * STARTED 与 FAILED 都还没发，若只看 `runnerEntered` 就会一个终态都不发
             * ——正是 r3-run-2 要消灭的 refcount 永久泄漏换个位置复发。
             *
             * 判据用「有没有发过」而不是「有没有发 STARTED」：STARTED 与终态在
             * agent-runner 内部是同生共死的（主 try 的 catch 必发 FAILED），而
             * FINISHED 分支后半段（token 缓存落库）若抛错也属于「已发过 FINISHED，
             * 不该再补 FAILED」。
             *
             * 订阅只在本 run 的 runner 调用窗口内存在，且按 sessionId 过滤（子 run 的
             * 终态带 childSessionId，不会误判为父 run 的）；事件总线同步分发，读到的
             * 永远是本 run 窗口内的事实。
             */
            let runnerEmittedTerminal = false;
            // nm-style: keep-closure — 注册给事件总线的终态观测回调（bus 同步分发时序 + 订阅窗口由 finally 收口）：变异捕获 runnerEmittedTerminal 是 catch「是否补发 FAILED」的唯一哨兵 flag，listener 引用需保持用于退订。
            /**
             * 终态观测回调：命中本 session 的终态事件就把 `runnerEmittedTerminal` 置真。
             *
             * 按 sessionId 过滤是必要的——同一个 bus 上还跑着 task 工具派生的子 run，
             * 它们的终态带 childSessionId，不能算作本 run 已经有终态。
             */
            const markRunnerTerminal = (payload: unknown): void => {
                if ((payload as { sessionId?: string } | null)?.sessionId === scope.sessionId) {
                    runnerEmittedTerminal = true;
                }
            };
            /**
             * streamRegistry 所有权句柄：prelude 内 register、finally 回传。
             * 声明在收口 try 之外（register 在 try 内、unregister 在 try 外）。
             */
            let streamHandle: AgentStreamRegistryHandle | undefined;
            /**
             * 已解析的 savedModelId 镜像（供 catch 的 onRunFailed 入参，见 resolve 处的注释）。
             */
            let failureSavedModelId: string | undefined;
            const stream = options?.stream !== false;
            const trimmed = userContent.trim();
            const annotateDrafts = options?.annotateDrafts ?? [];
            const hasAnnotateDrafts = annotateDrafts.length > 0;
            // 有批注草稿时本轮禁止空续跑 re-append（prepare 不得删末条）
            const allowResumeWithoutInput = options?.allowResumeWithoutInput === true && !hasAnnotateDrafts;

            // 入参清洗：误传的 user_ops 预览一律丢弃，只保留 attach（workplace 为历史只读兼容，新数据不再产生）
            const composerAttachOnly = (options?.attachments ?? []).filter((a) => a.source === "attach");

            /**
             * 已知失败的统一收尾（自收口 catch 提取；主 catch 与 try 内 return 共用，
             * 同步函数无 await）。原文语义逐字保留：
             *
             * 判据一（终态补发，看 `runnerEmittedTerminal`）：core 全程没发过真实 runId
             * 的终态——前奏抛错、或 runner 自身的前置 IO 在 STARTED 之前就炸了
             * （r3-run-2 把 STARTED 下移后新开的那一小段窗口）——都补发 FAILED(runId:'')
             * 让双端走既有收口链路（composer 解锁 / 错误提示 / refcount 收敛）。
             * 反之 agent-runner 主 try 的 catch 已发过一条**真实 runId** 的 FAILED，
             * 此处绝不补发——否则同一次失败出两条 FAILED、双端双弹 toast。
             *
             * 判据二（onRunFailed，看 `runnerEntered`）：只有已经踏进 runner.run 的失败
             * 才回调。前奏失败时 savedModelId 等快照字段尚未解析完毕，语义不成立，
             * 保持既有行为（不调）。注意这一条与判据一是**正交**的——runner 前置 IO
             * 抛错属于「已进 runner 但无终态」，它要补 FAILED('') 且不调 onRunFailed。
             *
             * 终态事件恰好一条：补发 FAILED('') 只在 core 全程没发过真实终态时发生。
             */
            const finishTurnFailure = (error: unknown): Result<AgentRunResult, AppError> => {
                if (!runnerEmittedTerminal) {
                    AgentTurnService.safePublish(runtime, EVENT_AGENT_RUN_FAILED, {
                        sessionId: scope.sessionId,
                        projectId: scope.projectId,
                        runId: "",
                        error: error instanceof Error ? error.message : String(error),
                    });
                }
                if (runnerEntered) {
                    options?.onRunFailed?.({stage, error, scope, savedModelId: failureSavedModelId ?? "", stream});
                }
                // 已知失败沿 Result 交回（四期门⑦）；未知异常保持 throw（转码矩阵「未知 throw」行）。
                if (error instanceof AppError) {
                    return Result.err(error);
                }
                // nm-throw: keep — 主收尾出口的未知异常按转码矩阵保持 reject（Result 的 E 只装业务失败，不谎报），由 IPC 入口壳收口。
                throw error;
            };

            // 前奏停止检查点（2026-09-30 真机实锤，用户连点 15 次停止需等 11s 前奏跑完
            // 才在 loop_start 兑现）：前奏各阶段之间检查根 scope 的 reason，命中即跳过剩余
            // 前奏、返回合成 cancelled 结果。合成结果与 runner loop_start 取消路径同款；runner
            // 从未起步，故不发 RUN_STARTED，但**发一条 FINISHED(runId:'') 收口**
            // （r3-run-1：此前不补这条，desktop 前奏取消会让 refcount 永久泄漏、
            // 转录冻结永久挂起；mobile 靠 .then 手工补丁——双端都在事件系统之外打补丁，
            // 现在统一收敛到事件路线）。
            //
            // 检查点分布（r3-run-3/run-4 补全覆盖）：
            //   ⓪ backfill 之前 —— 这次发送**根本没发生**（用户消息未落库），见下；
            //   ① append+capture 之后 —— 消息已落库，停止不改变「本次发送已发生」；
            //   ② agentRegistry.list() 之后 / skills 装配之后 / runner.run 之前。

            // 收口 try（r3-run-1 步骤 2）：从 backfill 到 `runner.run` 全程包起来。
            //
            // 为什么必须包：这段前半（前奏）在改动前**没有**任何 try，是真实抛错出口。
            // 抛错时双端只看到 reject——desktop main 的 refcount 无人收敛（后续全部
            // AGENT_BUSY）、renderer 的 uiRunning 永久 true（停止按钮卡死、composer
            // 锁住）。补一条 FAILED(runId:'') 后，双端走与真实 FAILED 完全相同的收口
            // 链路，再原样 rethrow 保留错误对象。
            //
            // 为什么是「一个 try」而不是「前奏 try + 主 try」两段：两段各自的 catch 会
            // 重复同一段 publish 逻辑，双发风险反而更高（两处都要写 runnerEntered 守卫，
            // 漏一处就双发）。合到一个 catch 后，`!runnerEntered` 成为**唯一**的补发
            // 判据——不变式「抛错 ⇒ 恰好一条 FAILED」在结构上就只剩一个出口。
            // 行为与 spec 的两段式等价：前奏抛错不发 onRunFailed、runner 期抛错发
            // onRunFailed 且不补发 FAILED('')。子 run 侧（runChildAgent）的同款包装
            // 由 r3-run-3 落。
            try {
                // 检查点⓪（r3-run-4）：backfill **之前**的第一道。
                //
                // 命中它意味着「这次发送根本没发生」——用户消息尚未 append、没有
                // checkpoint、没有任何落库痕迹。这与 ①② 的语义差一档：①② 停在一段已经
                // 追加了用户消息的链上，停止不改变「本次发送已发生」的事实（undo_send 可
                // 回收）；⓪ 命中时连消息都没有，所以面板上什么都不该出现。
                //
                // 与 r3-run-1 的联动（重要，勿改）：⓪ 命中同样要发 FINISHED(runId:'')
                // 收口——双端（desktop refcount / composer 解锁、mobile 单元 settle）拿到的
                // 是同一个「run 已结束」事实。settle 之后 desktop 走 reloadMessages，**它会
                // 拿回旧的消息列表，这是正确行为而不是 bug**：⓪ 的定义就是「没发送过」，
                // 库里本来就没有本轮消息，reload 自然看不到新的。①② 之所以需要
                // 「runId==='' 强制 reload」是因为它们的用户消息已落库而面板未必已拿到；
                // ⓪ 不需要那条规则，也绝不能借它凭空显示一条消息。
                const entryCancelled = preludeAbortResult(rootScope);
                if (entryCancelled != null) {
                    AgentTurnService.publishPreludeRunFinished(runtime, scope);
                    return Result.ok(entryCancelled);
                }

                // S-13 扩展：每轮发送开头都尝试 backfill 一下历史空窗消息。Step 9 之后新消息
                // 在源头就有 baseline 了，但旧会话里可能还留着没有 checkpoint 的历史消息——
                // 这里幂等地补齐，确保 undo_send 始终能找到可回滚点。已有 checkpoint 的消息不动。
                stage = "backfill-baseline-checkpoints";
                // 传根 scope（r3-run-4）：这段扫描是大会话上秒级的第一站，
                // 用户在这段窗口按停止时在扫描循环内提前退出，而不是被逼着等它跑完。
                await runtime.messageCheckpoint.backfillMissingBaselines(scope.sessionId, scope.projectId, rootScope);

                stage = "resolve-agent";
                const definition = (await AgentTurnService.mapResolveError(() => AgentProjectResolver.resolve(runtime, scope.projectId, scope.sessionId))).definition;

                const hasInput = trimmed !== "" || composerAttachOnly.length > 0 || hasAnnotateDrafts;

                if (!hasInput && !allowResumeWithoutInput) {
                    // nm-throw: keep — 喂本函数 catch 的统一收口漏斗（总纲 §五例外 7a，FAILED('') 补发依赖）。
                    throw new AppError("AGENT_MESSAGE_EMPTY");
                }
                if (!hasInput && allowResumeWithoutInput) {
                    stage = "resume-check-last-message";
                    // 只判末条角色：tail(1) 单行读（含 hidden，与全量末条同义）。原先是全量
                    // listBySession——含 hidden 整表解压，压缩会话上秒级（2026-09-30 真机
                    // 实锤 ~4s：续跑/「继续」按钮每轮白付，且这段前奏无停止观察点，用户
                    // 连点停止无响应）。
                    const tailRead = await runtime.messages.listBySessionTail(scope.sessionId, {limit: 1}, {checkpoint: () => rootScope.checkpoint()});
                    // p26 门⑦边界登记（总纲 §五例外 7a）：throw 喂本函数 catch 的统一收口漏斗
                    // （前奏期唯一终态事件出口）——直接改 return Result.err 会跳过 catch 的
                    // FAILED('') 补发，双端 composer 解锁链断；走漏斗才保终态事件语义。
                    // nm-throw: keep — 同上漏斗（p26 门⑦边界登记）。
                    if (tailRead.kind === "failed") throw tailRead.error;
                    if (tailRead.kind !== "completed") {
                        // 读分片间命中取消：与前奏其它检查点同款合成 cancelled 收尾（先发
                        // FINISHED('')，双端 composer 解锁链路不变）。
                        AgentTurnService.publishPreludeRunFinished(runtime, scope);
                        return Result.ok(AgentTurnService.syntheticCancelledResult());
                    }
                    const tail = tailRead.value;
                    // WHY: only resume on trailing user turn to avoid consecutive assistant runs.
                    if (tail[tail.length - 1]?.role !== "user") {
                        // nm-throw: keep — 同上漏斗。
                        throw new AppError("AGENT_MESSAGE_EMPTY");
                    }
                }

                stage = "resolve-agent";
                const {
                    savedModelId,
                    workspaceModelId
                } = await AgentTurnService.mapResolveError(() => AgentRunShared.resolveApplicationModelIdForRun(runtime, definition, scope.sessionId));
                // 镜像到 try 之外的变量：catch 块要把它当 onRunFailed 的入参，而它声明在
                // try 内、与 catch 不同作用域。catch 只在 runnerEntered 为真时才读它，
                // 那时该值必然已赋值（`` ?? "" `` 是纯类型兜底，不可达）。
                failureSavedModelId = savedModelId;

                await options?.onAfterResolveModel?.({
                    scope,
                    definition,
                    savedModelId,
                    workspaceModelId,
                    stream,
                });

                // Scan typed @path / $skill into attach; dedupe with chips; keep tokens in body text.
                // D9：确认胶囊区间先掩码成等长空白再全量扫描——区间内触发符（`$A$B` /
                // `@path$技能`）不再污染/重复扫描；区间结果由发送侧预扫后经 attachments
                // 传入（composerAttachOnly 在合并时位于 existing 位 = 区间结果优先）。
                const excludedScanRanges = options?.excludedScanRanges ?? [];
                const clampedScanRanges: ComposerDraftTokenRange[] = [];
                for (const range of excludedScanRanges) {
                    if (!Number.isInteger(range.start) || !Number.isInteger(range.end)) {
                        continue;
                    }
                    const start = Math.max(0, range.start);
                    const end = Math.min(trimmed.length, range.end);
                    if (start < end) {
                        clampedScanRanges.push({start, end});
                    }
                }
                clampedScanRanges.sort((a, b) => a.start - b.start || a.end - b.end);
                const disjointScanRanges: ComposerDraftTokenRange[] = [];
                let coveredUntil = 0;
                for (const range of clampedScanRanges) {
                    if (range.start >= coveredUntil) {
                        disjointScanRanges.push(range);
                        coveredUntil = range.end;
                    }
                }
                let scanText = trimmed;
                if (disjointScanRanges.length > 0) {
                    let masked = "";
                    let cursor = 0;
                    for (const range of disjointScanRanges) {
                        masked += trimmed.slice(cursor, range.start);
                        masked += " ".repeat(range.end - range.start);
                        cursor = range.end;
                    }
                    scanText = masked + trimmed.slice(cursor);
                }
                const withAtPaths = AttachmentScanner.mergeScannedAtPaths(scanText, composerAttachOnly);
                const scannedComposer = AttachmentScanner.mergeScannedSkills(scanText, withAtPaths);

                let checkpointAnchorMessageId: string | undefined;

                // annotate：concat 追加（禁止 mergeAttachmentsByPath / path 去重，以免同 path 丢条）
                // 上游划词创建草稿时只传了 renderStart/renderEnd，没填 startLine/endLine，
                // 这里在落库前用 VFS 读源文本 + originalText 反查，补上精确行号
                // 给模型读附件时多一个「第 N 行」的位置提示；匹配不到或读盘失败就静默跳过。
                const annotateVfs = runtime.vfs();
                const annotatePending = annotateDrafts.map(async (draft) => {
                    if (draft.startLine != null && draft.endLine != null) {
                        return AttachmentXmlCodec.encodeAnnotateAttachment(draft);
                    }
                    let sourceText: string | undefined;
                    const source = await annotateVfs.read(draft.path);
                    if (source.ok) {
                        sourceText = source.value.content;
                    }
                    // 文件不存在 / 权限 / 伪 path 等：拿不到源文本就跳过行号补算
                    if (typeof sourceText !== "string" || sourceText.length === 0) {
                        return AttachmentXmlCodec.encodeAnnotateAttachment(draft);
                    }
                    const needle = draft.originalText.replace(/\u00a0/g, " ");
                    if (needle.length === 0) {
                        return AttachmentXmlCodec.encodeAnnotateAttachment(draft);
                    }
                    let at = sourceText.indexOf(needle);
                    let matchLen = needle.length;
                    let haystack = sourceText;
                    if (at < 0) {
                        const normSource = sourceText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
                        const normNeedle = needle.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
                        at = normSource.indexOf(normNeedle);
                        if (at < 0) {
                            return AttachmentXmlCodec.encodeAnnotateAttachment(draft);
                        }
                        matchLen = normNeedle.length;
                        haystack = normSource;
                    }
                    const start = AgentTurnService.offsetToSourceLineCol(haystack, at);
                    const end = AgentTurnService.offsetToSourceLineCol(haystack, at + matchLen - 1);
                    const enriched: SendAnnotateDraft = {
                        ...draft,
                        startLine: start.line,
                        endLine: end.line,
                        startCol: start.col,
                        endCol: end.col,
                    };
                    return AttachmentXmlCodec.encodeAnnotateAttachment(enriched);
                });
                const annotateAttachments = await Promise.all(annotatePending);

                // 新 append：scannedComposer ∪ annotate 直 concat（禁 path 去重）
                const mergedAttachments = [...scannedComposer, ...annotateAttachments];

                const shouldAppendNewUser = trimmed !== "" || scannedComposer.length > 0 || hasAnnotateDrafts;

                // S-1：append + capture 这条跨资源写链走 CoordinatedWrite，任一步失败按逆序补偿。
                // append 的补偿是删掉刚写入的消息；capture 的补偿是 release 刚写的 checkpoint。
                const coordinatedWrite = new CoordinatedWrite();
                if (shouldAppendNewUser) {
                    stage = "append-user-message";
                    coordinatedWrite.register({
                        name: "append-user-message",
                        execute: async () => {
                            const appended = await runtime.messages.append(scope.sessionId, "user", TextBlocks.of(trimmed), mergedAttachments.length > 0 ? {attachments: mergedAttachments} : undefined);
                            // S-13 治本：每条新 user 消息都写 baseline checkpoint，确保后续步骤失败时
                            // undo_send 仍有可回滚点。原先仅在 user_ops 附件非空时才 capture，
                            // 导致普通纯文本 chat 路径无 baseline，undo_send 时 targetTree 空 → 删光工作区。
                            // 这里把不变式上提到源头（所有 user append 统一走同一 capture）。
                            // 步骤已知失败沿 Result 回传（四期门⑦），协调器触发逆序补偿。
                            if (!appended.ok) return Result.err(appended.error);
                            checkpointAnchorMessageId = appended.value.id;
                            await options?.onUserMessageAppended?.();
                            return Result.ok(undefined);
                        },
                        rollback: async () => {
                            const appendedId = checkpointAnchorMessageId;
                            if (appendedId != null) {
                                await runtime.messages.delete(appendedId);
                            }
                            return Result.ok(undefined);
                        },
                    });
                }

                // capture 步骤：anchor 来自上面的 append execute（execute 内取值，保证 append 成功后才读到）。
                coordinatedWrite.register({
                    name: "capture-baseline-checkpoint",
                    execute: async () => {
                        const anchorId = checkpointAnchorMessageId;
                        if (anchorId == null) return Result.ok(undefined);
                        stage = "capture-baseline-checkpoint";
                        await runtime.messageCheckpoint.capture(scope.sessionId, scope.projectId, anchorId);
                        return Result.ok(undefined);
                    },
                    rollback: async () => {
                        const anchorId = checkpointAnchorMessageId;
                        if (anchorId != null) {
                            // release 可选：runtime 未提供时按 best-effort no-op 处理。
                            await runtime.messageCheckpoint.release?.(scope.sessionId, anchorId);
                        }
                        return Result.ok(undefined);
                    },
                });

                const coordinatedRun = await coordinatedWrite.run();
                if (!coordinatedRun.ok) {
                    // 前奏期 append/capture 失败沿 Result 到达：终态记账与下方 catch 同款——
                    // 此刻必在 STARTED 之前，补 FAILED(runId:'') 后沿 Result 交回。
                    // 回滚损坏（error-matrix-final R1：INFRA_ROLLBACK_DEGRADED，回滚清单进
                    // details/cause）不再穿异常兜底，从同一分支显式记账并 WARN——补偿机制
                    // 损坏是系统级警报，不能混在普通业务失败里。
                    if (coordinatedRun.error.key === "INFRA_ROLLBACK_DEGRADED") {
                        log.warn("CoordinatedWrite 回滚阶段失败（补偿机制受损）", { cause: coordinatedRun.error.cause, error: coordinatedRun.error });
                    }
                    AgentTurnService.safePublish(runtime, EVENT_AGENT_RUN_FAILED, {
                        sessionId: scope.sessionId,
                        projectId: scope.projectId,
                        runId: "",
                        error: coordinatedRun.error instanceof Error ? coordinatedRun.error.message : String(coordinatedRun.error),
                    });
                    return Result.err(coordinatedRun.error);
                }

                // 检查点①：append+capture 已完成（用户消息已落库）——此后的停止不再需要
                // 跑完剩余前奏（校验 / 子代理名单 / 技能装配）才兑现。
                const afterAppendCancelled = preludeAbortResult(rootScope);
                if (afterAppendCancelled != null) {
                    // 同检查点②：先发 FINISHED('') 再返回合成 cancelled（r3-run-1 步骤 1）。
                    // 此处用户消息已落库，但本次 run 没跑过任何 step，delta 一条都没有——
                    // desktop 侧靠「runId==='' 强制全量 reload」把这条消息捞回面板。
                    AgentTurnService.publishPreludeRunFinished(runtime, scope);
                    return Result.ok(afterAppendCancelled);
                }

                stage = "validate-agent-definition";
                const toolProbe = new ToolRegistry<BuiltinToolContext>();
                // 占位 mcp 随 BuiltinTools.register 进册（共 12 个）：policy 校验
                // 名单必须含 mcp，勾了 MCP 的智能体才保存得下来；实际的占位替换
                // 在下方名单筛选之后做（assembleMcpTools）。
                BuiltinTools.register(toolProbe);
                const validation = await AgentDefinitionValidator.validate(definition, {registeredToolNames: toolProbe.list()});
                if (!validation.ok) {
                    // 前奏期校验已知失败（四期门⑦沿 Result 到达）：终态记账与下方 catch 同款。
                    AgentTurnService.safePublish(runtime, EVENT_AGENT_RUN_FAILED, {
                        sessionId: scope.sessionId,
                        projectId: scope.projectId,
                        runId: "",
                        error: validation.error instanceof Error ? validation.error.message : String(validation.error),
                    });
                    return Result.err(validation.error);
                }

                // 预算候选子代理名单（变更点 31：清单 = 两层文件合并，项目层按展示名
                // 覆盖全局）：valid 条目才参与——invalid 文件不进 task 候选文案（否则
                // 模型调用后才报未找到）。mode !== "primary" 排除主 agent、排除当前
                // agent 自身防自递归。内置 general 永远 mode:"subagent"，排除自身后
                // 至少含 general，task 描述始终有内容。
                // task 是静态内置工具，BuiltinTools.register 已注册（probe 也含 task）；
                // 这里不单独注册 task，只把 callable 塞进下方 toolCtx.subagent.callableAgents 供 description lambda 读。
                const allDefs = (await runtime.agentRegistry.list(scope.projectId)).filter((e) => e.kind === "valid").map((e) => e.def);

                // 检查点③（r3-run-4，:565 之后）：`agentRegistry.list()` 是前奏尾段的
                // 第一件真 IO 活（拉全部 agent 定义），大会话上窗口不小。停在这里比跑完
                // 后续的 registry resolve + 技能预算装配再兑现快一大截。
                // 语义与①相同（用户消息早已 append 落库），终态同款 FINISHED('')。
                const afterListCancelled = preludeAbortResult(rootScope);
                if (afterListCancelled != null) {
                    AgentTurnService.publishPreludeRunFinished(runtime, scope);
                    return Result.ok(afterListCancelled);
                }

                const callable = allDefs.filter((d) => d.mode !== "primary" && d.name !== definition.name).map((d) => ({
                    name: d.name,
                    description: d.description
                }));

                // A-14 path policy（Step 8 接线，spec §3.3）：allowedPaths 按节点位置生成；
                // vfs 换装 FilteringVfsService（主闸），ToolPathPolicy 以同一集合做第二道。
                const allowedPaths = AgentAllowedPaths.build(scope.projectId, scope.sessionId);
                const vfs = new FilteringVfsService(runtime.vfs(), allowedPaths);
                // depth=0（主 agent）：task 可用（如有 subagentCallable=true 的子代理）。
                const registry = AgentTools.resolveRegistry(toolProbe, definition, {
                    depth: 0,
                });
                // 占位替换在筛选之后：筛选结果含 mcp → 换上 mcp__ 工具（读同步缓存）；
                // runtime.mcp 未注入 → 只注销占位；筛选掉 mcp → 什么都不做（§D）。
                AgentTurnService.assembleMcpTools(runtime, registry);
                // skill 工具读取：装配期预算生效技能清单（description lambda 用）。
                // deny 后 registry 不含 skill → 不注入闭包且不产生预算 IO（D4 注册表侧联动）。
                // 装配失败（effectiveSkills Err）交统一失败收尾：原 throw 进主 catch 的
                // FAILED('') 补发 + onRunFailed + Result.err 分流由 finishTurnFailure 逐字覆盖。
                const skillsAssembled = await AgentTurnService.assembleSkillsToolContext(runtime, scope.projectId, registry);
                if (!skillsAssembled.ok) return finishTurnFailure(skillsAssembled.error);
                const skillsCtx = skillsAssembled.value;

                // 检查点④（r3-run-4，:577 之后）：`assembleSkillsToolContext` 里的
                // `effectiveSkills` 是前奏尾段的另一件实打实的 IO（读 KKV + 解析技能目录），
                // 与上面的 list() 之间是真实的秒级窗口——真机上「发送后立刻停止」的停止
                // 意图多半就落在这两步里，必须在这里就被兑现，而不是等 runner 起步后由
                // `loop_start` 拦下。语义与①相同，终态同款 FINISHED('')。
                const afterSkillsCancelled = preludeAbortResult(rootScope);
                if (afterSkillsCancelled != null) {
                    AgentTurnService.publishPreludeRunFinished(runtime, scope);
                    return Result.ok(afterSkillsCancelled);
                }
                const session = new ChatAgentSession(runtime.messages, scope.sessionId);
                // 根 scope 在本函数入口建好并**已注册**（见函数头注释：前奏期间的停止
                // 不能被丢掉）。这里取它的 signal：toolCtx.signal 用它，同时作为 task 工具
                // 内子 agent run 的 parentSignal，让 registry.abort(sessionId) 也能级联到子 run。
                const parentSignal = rootScope.signal;
                // search 装配前置（排障插桩版）：先算出 ctx 再展开进 toolCtx，装配结果自身
                // 打一条日志——「assembleSearchToolContext 打了日志但 toolCtx 里没有」这类
                // 悬空现象可以靠这一条与下面「toolCtx 构造完成」的对账直接定位。
                const mainSearchCtx = runtime.searchConfig != null ? await AgentTurnService.assembleSearchToolContext(runtime.searchConfig) : undefined;
                AgentTurnService.applySearchToolAvailability(registry, mainSearchCtx);
                searchLog.info("search 装配点结果", {
                    point: "main",
                    hasStore: runtime.searchConfig != null,
                    hasCtx: mainSearchCtx != null,
                    snapshot: mainSearchCtx?.engineSnapshot.map((engine) => engine.id) ?? null,
                });
                const toolCtx: BuiltinToolContext = {
                    vfs,
                    projectId: scope.projectId,
                    sessionId: scope.sessionId,
                    // 回合取消信号：ToolRunner 用它做取消竞速（所有工具的兜底），
                    // curl / search 还把它透传给 fetch，让在途请求同步 abort。
                    signal: parentSignal,
                    sessionKkv: runtime.sessionKkv,
                    // 目录规则默认启用：write / mkdir 新路径时按本会话工作区补默认 workplace_dir_rule 行。
                    workplace: runtime.workplace(VfsRoots.sessionWorkplace(scope.projectId, scope.sessionId)),
                    // skill 工具读取：生效清单按本会话 projectId 解析（装配期预算，每 run 一次）。
                    ...(skillsCtx != null ? {skills: skillsCtx} : {}),
                    // search 工具读取：闭包绑定 runtime.searchConfig + 装配期 readConfig 拼
                    // 描述快照（readConfig 失败降级空快照，不击穿 turn）；CLI / 旧 mock 未
                    // 注入时不装配，工具 run 返回可读错误。
                    ...(mainSearchCtx != null ? {search: mainSearchCtx} : {}),
                    // task 工具读取：depth=0，捕获主 agent run 的 savedModelId/workspaceModelId/signal。
                    subagent: {
                        agentRegistry: runtime.agentRegistry,
                        messages: runtime.messages,
                        sessions: runtime.sessions,
                        createChildSession: async (title: string): Promise<Result<string, AppError>> => {
                            const child = await runtime.sessions.createSubSession(scope.sessionId, scope.projectId, title);
                            if (!child.ok) return Result.err(child.error);
                            runtime.eventBus.publish(EVENT_SUBAGENT_CHILD_SESSION_CREATED, {
                                parentSessionId: scope.sessionId,
                                projectId: scope.projectId,
                                childSessionId: child.value.id,
                                title,
                            });
                            return Result.ok(child.value.id);
                        },
                        // 续用归属校验（spec D2 直接父口径）：主装配点的父就是本 run 的 scope.sessionId。
                        parentSessionId: scope.sessionId,
                        // 并发软闸（spec D6）：绑 agentAbortRegistry.has；**缺 registry 保守拒绝续用**
                        // （?? true）——宁可让模型新开，也不要在无并发信息时赌一把。
                        // 真正的硬互斥在 runChildAgent 内的 tryRegister claim（spec D5）。
                        isSessionRunActive: (id: string): boolean => runtime.agentAbortRegistry?.has(id) ?? true,
                        // 子 agent pin → 父 savedModelId（四期门⑦：已知失败沿 Result 回传给 task 工具）。
                        resolveChildModelId: (def: AgentDefinition): Result<ChildModelIds, AppError> => {
                            return AgentTurnService.resolveChildModel(def, savedModelId, workspaceModelId, "error.agent.subagent_model_missing");
                        },
                        // 根父会话 id：子 agent 的 VFS / 工作区归属指向它（嵌套时孙 agent 也指向根父，不指向中间子会话）。
                        runChildAgent: async (def: AgentDefinition, childSessionId: string, opts: RunChildAgentOptions): Promise<Result<AgentRunResult, AppError>> => {
                            return AgentTurnService.runChildAgent({
                                runtime,
                                parentProjectId: scope.projectId,
                                parentSessionId: scope.sessionId,
                                parentDepth: 0,
                                parentScope: rootScope,
                                def,
                                childSessionId,
                                opts,
                                allowedPaths,
                            });
                        },
                        depth: 0,
                        parentSignal,
                        callableAgents: callable,
                    },
                    // A-14 path policy（Step 8 接线）：与 vfs 的 FilteringVfsService 同一集合——
                    // ToolPathPolicy 第二道闸，越界 tool input 报 TOOL_FORBIDDEN。
                    allowedPaths,
                };
                // 排障插桩：toolCtx 构造完成后的对账点（与上面的「search 装配点结果」配对）。
                searchLog.info("toolCtx 构造完成", {
                    point: "main",
                    hasSearch: toolCtx.search != null,
                    keys: Object.keys(toolCtx)
                });
                const runner = AgentServiceFactory.createRunner(AgentRunnerDepsAssembler.assemble({
                    session,
                    runtime,
                    registry,
                    toolCtx,
                    includeCompactionOrchestrator: true
                }));

                // 检查点②：runner 起步前的最后一道——校验 / 名单 / 技能装配这段尾部也有
                // 秒级窗口（大会话），命中即在此收尾、不注册 streamRegistry（零清理负担）。
                const preRunnerCancelled = preludeAbortResult(rootScope);
                if (preRunnerCancelled != null) {
                    // 先发 FINISHED('') 再返回合成 cancelled——双端据此收口（r3-run-1
                    // 步骤 1）。顺序不能反：事件同步分发，返回前事件必须已落到订阅方。
                    AgentTurnService.publishPreludeRunFinished(runtime, scope);
                    return Result.ok(preRunnerCancelled);
                }

                // agentAbortRegistry 的注册已在入口完成（见 {@link runAgentTurn}），这里不重复。
                // streamRegistry.register 返回本次 run 的所有权句柄，finally 反注册时回传，
                // 防止同一 sessionId 并发 run 时 A 的 finally 误删 B 的 partial（与 agentAbortRegistry 对称）。
                // 句柄声明在 try 之外：下面的 finally 要读它。
                streamHandle = runtime.streamRegistry?.register(scope.sessionId);

                stage = "runner.run";
                const maxSteps = definition.runtime?.maxSteps ?? DEFAULT_AGENT_MAX_STEPS;
                // 终态观测窗：只覆盖 runner.run 调用期间。装上之后 core 发出的任何本 session
                // 真实终态事件都会把 runnerEmittedTerminal 置真，catch 据此决定补不补
                // FAILED('')（细因见该变量的声明注释）。subscribe 本身也走空安全——CLI /
                // 老 mock 的 runtime.eventBus 是占位对象，观测窗装不上只是「看不到终态」，
                // 退化成「可能多补一条 FAILED('')」，绝不会把 run 本身带崩。
                const offTerminalWatch = AgentTurnService.subscribeQuietly(runtime, EVENT_AGENT_RUN_FINISHED, markRunnerTerminal);
                const offFailedWatch = AgentTurnService.subscribeQuietly(runtime, EVENT_AGENT_RUN_FAILED, markRunnerTerminal);
                // 紧前置真：置真之后的失败才调 onRunFailed（见该变量声明）。
                runnerEntered = true;
                let result: AgentRunResult;
                try {
                    const runInput = {
                        definition,
                        sessionId: scope.sessionId,
                        projectId: scope.projectId,
                        savedModelId,
                        workspaceModelId,
                        maxSteps,
                        stream,
                        scope: rootScope,
                        onStream: options?.onStream
                    };
                    const runResult = await runner.run(runInput);
                    // runner 已知失败沿返回值到达（五期门⑦）：交统一失败收尾 finishTurnFailure——
                    // runnerEmittedTerminal 已因 runner 内发过终态置真（不会重复补 FAILED('')），
                    // 判据二 onRunFailed 与 AppError→Result.err 分流照旧。
                    if (!runResult.ok) return finishTurnFailure(runResult.error);
                    result = runResult.value;
                } finally {
                    // 同步分发下这里退订不会漏事件；退订后 runnerEmittedTerminal 冻结为本 run 的事实。
                    offTerminalWatch.unsubscribe();
                    offFailedWatch.unsubscribe();
                }
                return Result.ok(result);
            } catch (error) {
                // 收口 catch 瘦身：失败收尾（终态补发判定 / onRunFailed / AppError 分流）
                // 已提取为上方 finishTurnFailure，判据一/判据二原文语义随闭包保留；
                // 未知异常在其末尾按转码矩阵保持 throw。
                return finishTurnFailure(error);
            } finally {
                // 反注册带所有权比对：若期间 sessionId 被新 run 覆盖，不误删新 run 的 controller / partial。
                runtime.agentAbortRegistry?.unregister(scope.sessionId, internalController);
                // 句柄为 undefined = 前奏期就抛了、streamRegistry 从未 register。
                // 此刻**不能**反注册：`unregister` 在 handle 省略时按「不带所有权比对直接删」
                // 处理（见 AgentStreamRegistry 注释），会误删同 sessionId 上别的 run 的
                // partial。agentAbortRegistry 的反注册走本函数外层 finally，同样幂等。
                if (streamHandle != null) {
                    runtime.streamRegistry?.unregister(scope.sessionId, streamHandle);
                }
            }
        } finally {
            // unregister 带所有权比对：内层已反注册时为 no-op（幂等兜底）。
            runtime.agentAbortRegistry?.unregister(scope.sessionId, internalController);
            // 正常收尾释放根 scope：摘掉对 caller scope 的父监听与定时器（不触发自身
            // onCancel——正常完成不是取消）。子 scope 均已随各自的 run 结束 dispose。
            rootScope.dispose();
        }
    },

    /**
     * 发终态事件的唯一出口。
     *
     * 为什么包 try/catch：事件是 fire-and-forget 的**收口通知**，绝不能反过来把
     * 「前奏抛出的原始错误」或「检查点命中的正常取消」顶掉——publish 抛错会一路
     * 冒到调用方，把真实病因换成 `publish is not a function` 之类（CLI / 老 mock
     * 里 runtime.eventBus 是占位对象，publish 并不存在）。
     * SimpleEventBus 自己也会吞掉 handler 抛错，这层再兜一次 bus 本身的问题。
     */
    safePublish(runtime: AgentTurnRuntimePort, type: string, payload: Record<string, unknown>): void {
        try {
            runtime.eventBus?.publish(type, payload);
        } catch (err) {
            log.error("prelude_terminal_publish_failed", {
                type,
                error: err,
            });
        }
    },

    /**
     * 「检查点命中」的合成 cancelled 结果（主 run 的 ⓪/①/② 与子 run 的两道共用）。
     *
     * 与 runner 内部 `loop_start` 取消路径同款形状：stepsExecuted=0、无 rounds。
     * 每次调用都新建对象——结果会被调用方与 task 工具回流逻辑读，共享实例没有
     * 好处却多一处可变状态。
     */
    syntheticCancelledResult(): AgentRunResult {
        return {
            stepsExecuted: 0,
            finished: false,
            stopReason: "cancelled",
            rounds: [],
        };
    },

    /**
     * 前奏期「检查点命中」的唯一终态出口：发 `EVENT_AGENT_RUN_FINISHED` 后调用方
     * 返回合成 cancelled 结果。
     *
     * payload 硬约束（r3-run-1 步骤 1，改动前先读这段注释）：
     * - `runId: ''`——runner 从未起步，没有真实 runId。前奏终态与真实终态在下游
     *   靠这个「空串」区分（mobile manager 已有 `runId === ''` 放行分支）。
     * - `vfsMutated: false`——**硬约束**。desktop `ShellNavProvider.tsx:341` 按
     *   `vfsMutated !== true` 早退，填 true 会误刷整棵工作区树；前奏期也确实没跑过
     *   任何 tool 轮。
     * - sessionId/projectId 取本次 run 的 scope（子 run 走 r3-run-3 的同款出口，
     *   传 childSessionId / parentProjectId）。
     *
     * 不变式：`runAgentTurn` 返回 cancelled ⇒ 恰好一条 FINISHED('')。
     */
    publishPreludeRunFinished(runtime: AgentTurnRuntimePort, scope: AgentTurnScope): void {
        AgentTurnService.safePublish(runtime, EVENT_AGENT_RUN_FINISHED, {
            sessionId: scope.sessionId,
            projectId: scope.projectId,
            runId: "",
            stopReason: "cancelled",
            vfsMutated: false,
        });
    },

    /**
     * 订阅事件的空安全版（配套 {@link safePublish}）。
     *
     * 用途只有终态观测窗——它是**观测**，不是收口：装不上顶多让 catch 误以为
     * 「没发过终态」而多补一条 FAILED(runId:'')，绝不该反过来把 run 带崩。
     */
    subscribeQuietly(runtime: AgentTurnRuntimePort, type: string, handler: (payload: unknown) => void): {
        unsubscribe: () => void
    } {
        try {
            const sub = runtime.eventBus?.subscribe(type, handler);
            if (sub == null) {
                return {
                    unsubscribe: () => {
                    }
                };
            }
            // 老 mock 的 subscribe 返回裸退订函数，按 SimpleEventBus 契约取 unsubscribe。
            const unsubscribe = typeof sub === "function" ? (sub as () => void) : sub.unsubscribe;
            return {
                unsubscribe: () => {
                    try {
                        unsubscribe.call(sub);
                    } catch {
                        // 退订失败无可挽回，也不值得为它抛——run 已经在收尾了
                    }
                },
            };
        } catch {
            return {
                unsubscribe: () => {
                }
            };
        }
    },

    /**
     * `runChildAgent` 内部装配：递归派生子 agent runner（P0-2 / P0-3 / P0-4 / P1-6）。
     *
     * 不抛 "暂未实现" ——本函数是 `task` 工具 `runChildAgent` 闭包背后的真正实现：
     * - VFS（工作区共享）：子 agent `toolCtx.vfs = new FilteringVfsService(runtime.sessionVfs(projectId, parentSessionId), allowedPaths)`
     *   用父 session 的 VFS 视图——文件只有一个工作区（父 session VFS scope），子 agent 的
     *   read/write/edit/glob/grep 直接落在父工作区；嵌套时孙 agent 同样指向根父会话。
     *   可见范围 = 装配点传入的父会话 allowedPaths（透传，不按子会话 id 重算，spec §3.3）。
     * - 规则快照隔离：ChatAgentSession 构造时第三位传 parentSessionId（规则评估按父
     *   工作区），第四位 kkvScopeSessionId 走默认值=自身（rule_snapshot / file_cache
     *   存子 session 自己的 KKV）。
     * - abort 派生（P1-6）：子 scope 以父 scope 为 parent 派生（等价 `parentScope.fork()`；
     *   额外带 controller 供 agent 门面做所有权登记），父 abort → 子以 `"parent"` 级联，
     *   子退出/完成不反向影响父。
     * - registry（P1-10）：`AgentTools.resolveRegistry(baseRegistry, def, { depth: parentDepth + 1 })`；
     *   孙 agent（depth >= 2）强制 deny task。
     * - 装配期 vs run 期（P0-2）：`assembleAgentRunnerDeps({ ..., includeCompactionOrchestrator: false })`
     *   是装配期字段，不在 `AgentRunOptions`。
     */
// nm-style: keep-local — 子 run 生命周期状态机：childAbortScope 的 tryRegister claim / 反注册、streamHandle 所有权、两道前奏检查点绑成一条链，且整段经 subagent 闭包递归到孙代理；内联进 toolCtx 对象字面量会把同一份 claim/清理状态拆进匿名递归闭包。
    async runChildAgent(args: {
        readonly runtime: AgentTurnRuntimePort;
        readonly parentProjectId: string;
        /** 根父会话 id（工作区归属；嵌套时透传，不指向中间子会话）。 */
        readonly parentSessionId: string;
        readonly parentDepth: number;
        /** 父 run 的取消 scope：子 scope 由它派生（父 abort → 子 `"parent"` 级联）。 */
        readonly parentScope: AbortScope;
        readonly def: AgentDefinition;
        readonly childSessionId: string;
        readonly opts: RunChildAgentOptions;
        /** 父会话的可见范围（spec §3.3）：装配点生成后原样透传，子/孙代理不重算。 */
        readonly allowedPaths: readonly string[];
    }): Promise<Result<AgentRunResult, AppError>> {
        const {runtime, parentProjectId, parentSessionId, parentDepth, parentScope, def, childSessionId, opts, allowedPaths} = args;
        const childDepth = parentDepth + 1;

        // 子 run 的 scope（终态事件的 payload 归属用，r3-run-3）：
        // sessionId = 子会话自己，projectId = 父会话的项目（子代理共享父工作区）。
        // 与主 run 的 scope 语义对齐，只是 projectId 来自 parentProjectId 而非父
        // sessionId —— 子 run 的 FINISHED('') 必须归属子会话，否则 mobile 子会话页
        // 的 refcount / 停止按钮永远收不到终态。
        const childScope: AgentTurnScope = {
            sessionId: childSessionId,
            projectId: parentProjectId,
        };

        // abort 派生（P1-6）：子 agent 退出/完成不应反向影响父 scope。
        //
        // r3-run-3 前移：本块原先位于 VFS 装配之后，与下面 `try` 里的 register 之间
        // 隔着 baseRegistry 装配 + `agentRegistry.list()`（拉全部 agent 定义）+
        // registry resolve + 技能预算——这段窗口内子 scope 还没建好、子
        // 会话页的停止按钮找不到 controller，停止意图**整个丢掉**（不是延迟）。
        // 现在紧跟 childDepth 落地，下面 try 里的 register 紧随其后，中间不留 IO。
        //
        // 派生用父 scope 作 parent（语义等同 `parentScope.fork()`）；额外显式带
        // childController，是因为 agent 门面的 register / tryRegister / unregister
        // 需要 controller 做引用所有权比对——`fork()` 不暴露内部 controller，纯
        // fork 出的 scope 无法登记进 registry。父 abort → 本 scope 以 `"parent"` 级联；
        // registry.abort(childSessionId) → controller.abort() → `"user-stop"`。
        const childController = new AbortController();
        const childAbortScope = AbortScopeFactory.create({controller: childController, parent: parentScope});

        /**
         * 子 run 的前奏检查点（主 run 的同款，判据是子 scope 的 reason）。
         *
         * 与主 run 的差别只有一处：**没有**「用户消息已落库 / 未落库」之分——子 run
         * 唯一的落库动作是 `session.append(prompt)`，它排在两道检查点**之后**，所以
         * 两道命中时子会话里连 task prompt 都还没写，语义比主 run ①②更接近主 run ⓪
         * （「这次派发根本没发生」）。这也正是它们必须**早于** append 的原因。
         */

        // 子 run controller 挂进 registry，让外部（子会话页停止按钮）能按 childSessionId
        // 中断子 run。r3-run-3 前移：register 从「装配全部完成之后」提到所有前奏 IO
        // 之前（紧跟上面 childAbortScope 块），并保持 register 起就纳入 try/finally
        // 包络——覆盖中间每一个 await（list / skills / session.append）抛错的路径，
        // 否则那些 await 一抛错 finally 不执行，registry 留下孤儿 controller。
        // finally 反注册带所有权比对，防误删新 run 的 controller / partial。形态对齐 runAgentTurn。
        // streamHandle 在 try 外声明（同 childAbortScope），保证 finally 能读到。
        let streamHandle: string | undefined;
        try {
            // 并发硬互斥的 claim 落点（spec D5）：由无条件覆盖的 `register` 换成
            // 抢占式 `tryRegister`。这一行排在下面的 `session.append(prompt)` **之前**，
            // 所以 claim 失败提前返回时子会话里连 task prompt 都还没写——不留孤儿 user 消息。
            //
            // 判别：`false` = 同一 childSessionId 上已有 in-flight run（典型是同一步里两个
            // task 并发续用同一个子会话），一律一成一败；败方 finally 的 `unregister` 因
            // 所有权比对不会误删赢家的 controller。缺 agentAbortRegistry 时放行（无法判定，
            // 按旧行为；CLI 已补注入，见 D6）。
            if (runtime.agentAbortRegistry?.tryRegister(childSessionId, childController) === false) {
                // 五期门⑦：claim 失败（同一子会话已有 in-flight run）沿 `Result.err` 交回，
                // task 工具按 `!ok` 转给模型（child_session_busy 可重试）。
                return Result.err(new AppError("TOOL_FAILED", {
                    toolName: "task",
                    descriptor: {key: "error.agent.child_session_busy", params: {child_session_id: childSessionId}}
                }));
            }

            // 子检查点①（r3-run-3）：register 之后、`agentRegistry.list()` 之前。
            //
            // 位置与主 run 的检查点③同构（「list 之前」），并且刻意排在
            // `streamRegistry.register` **之前**——命中即返回，不给子会话页留下一个
            // 永远等不到 delta 的空 partial 条目，零清理负担。
            //
            // 为什么要先发事件再返回（r3-run-1 规则）：子会话页的 in-flight 计数、
            // 停止按钮状态、只读态都靠事件收口，不发 = 子会话页永久卡在「运行中」。
            const childPreListCancelled = preludeAbortResult(childAbortScope);
            if (childPreListCancelled != null) {
                AgentTurnService.publishPreludeRunFinished(runtime, childScope);
                return Result.ok(childPreListCancelled);
            }

            // 同主 run：register 拿句柄，finally 反注册时回传做所有权比对。
            streamHandle = runtime.streamRegistry?.register(childSessionId);

            // 装配子 agent 用的 registry：内置 11 件（含 mcp 占位，孙 agent 的
            // task 由 resolve deny）。
            const baseRegistry = new ToolRegistry<BuiltinToolContext>();
            BuiltinTools.register(baseRegistry);
            // 预算候选子代理名单（变更点 31）：两层清单 valid 条目、mode !== "primary"、
            // 排除子 agent 自身。invalid 文件不进候选文案。
            // task 是否对 LLM 可见由下方 AgentTools.resolveRegistry 的 depth 判断控制（depth>=2 deny）。
            const childAllDefs = (await runtime.agentRegistry.list(parentProjectId)).filter((e) => e.kind === "valid").map((e) => e.def);
            const callable = childAllDefs.filter((d) => d.mode !== "primary" && d.name !== def.name).map((d) => ({
                name: d.name,
                description: d.description
            }));
            const registry = AgentTools.resolveRegistry(baseRegistry, def, {
                depth: childDepth,
            });
            // 占位替换在筛选之后，与主 run 同口径（子 run 复用同一份 MCP 缓存，
            // cachedTools 同步读，不重复 tools/list）。
            AgentTurnService.assembleMcpTools(runtime, registry);

            // skill（D2）：子代理同样注入，清单按父会话 projectId 解析——
            // 与「子代理共享父工作区」语义一致。子 agent 自己的 policy 同样生效（deny 时不注入）。
            // 装配失败（effectiveSkills Err）沿 Result 交回 task 工具：经 ToolRunner.call
            // 的 normalizeToolFailure 同一出口收编（与改前 throw 经异常通道同口）。
            const skillsAssembled = await AgentTurnService.assembleSkillsToolContext(runtime, parentProjectId, registry);
            if (!skillsAssembled.ok) return Result.err(skillsAssembled.error);
            const skillsCtx = skillsAssembled.value;

            // 子检查点②（r3-run-3）：技能预算之后、`session.append(prompt)` 与
            // `runner.run` 之前。与①同款：命中即发 FINISHED('') 再返回合成 cancelled。
            // 插在这里是因为它是子 run 前奏最后一段实打实的 IO（effectiveSkills 读
            // KKV + 解析技能目录），真机上「子会话页点停止」多半就落在这段窗口。
            const childPostSkillsCancelled = preludeAbortResult(childAbortScope);
            if (childPostSkillsCancelled != null) {
                AgentTurnService.publishPreludeRunFinished(runtime, childScope);
                return Result.ok(childPostSkillsCancelled);
            }

            // VFS（工作区共享）：子 agent 用父 session 的 VFS 视图——写入直接落在父工作区。
            // 可见性与父会话同一份 allowedPaths（透传，不按子会话 id 重算，spec §3.3）。
            const vfs = new FilteringVfsService(runtime.vfs(), allowedPaths);

            // ChatAgentSession 的消息落子 session（独立历史）；工作区归属指向父 session
            // （子 agent 在父 session 工作区工作，规则评估按父工作区）；KKV 归属走默认值
            // =自身（rule_snapshot / file_cache 存子 session 自己的 KKV，仅快照隔离）。
            const session = new ChatAgentSession(runtime.messages, childSessionId, parentSessionId);

            // task 工具的 prompt 作为子 session 的第一条 user 消息落库，
            // 使子 agent 对话历史完整：LLM 能看到任务描述，UI 浏览页也能展示。
            // 续用（spec G4）时同一条 append 追加到已有子会话末尾，历史不断链。
            //
            // 守卫是「prompt 非空白 **或** 附件非空」：schema 的 `z.string().min(1)` 放行
            // 纯空白串（" "），若只按 prompt 判空，这条 user 消息连同已物化的 fileAttachment
            // 会一起不落库——task 却照常「正常」返回，附件静默蒸发、模型毫不知情。
            if ((opts.prompt != null && opts.prompt.trim().length > 0) || (opts.attachments != null && opts.attachments.length > 0)) {
                const appendOptions = {
                    // fileAttachment 预算内物化的附件（spec G5）：与主会话附件同链路——
                    // `content:null` 落库、view-time hydrate、alreadyReferenced 去重都复用既有
                    // prepare 链，子代理开箱即得全文，省掉自己 read 一遍。
                    ...(opts.attachments != null && opts.attachments.length > 0 ? {attachments: opts.attachments} : {}),
                };
                const appended = await session.append("user", TextBlocks.of(opts.prompt ?? ""), appendOptions);
                // prompt / 附件落库失败必须中断子 run：静默返回会让附件蒸发、模型毫不知情。
                // 沿 Result 交回 task 工具，经 ToolRunner.call 的 normalizeToolFailure 同一
                // 出口收编（与改前异常通道同口），finally 反注册照跑。
                if (!appended.ok) return Result.err(appended.error);
            }
            // search 装配前置（排障插桩版，同主 run）：先算 ctx 再展开，结果与 toolCtx 对账。
            const childSearchCtx = runtime.searchConfig != null ? await AgentTurnService.assembleSearchToolContext(runtime.searchConfig) : undefined;
            AgentTurnService.applySearchToolAvailability(registry, childSearchCtx);
            searchLog.info("search 装配点结果", {
                point: "child",
                hasStore: runtime.searchConfig != null,
                hasCtx: childSearchCtx != null,
                snapshot: childSearchCtx?.engineSnapshot.map((engine) => engine.id) ?? null,
            });
            const toolCtx: BuiltinToolContext = {
                vfs,
                projectId: parentProjectId,
                sessionId: childSessionId,
                // 子回合的取消信号（由父 scope 派生）：取消竞速 + 长请求 abort。
                signal: childAbortScope.signal,
                sessionKkv: runtime.sessionKkv,
                // 目录规则默认启用：子 agent 与父共享同一工作区（上面 vfs 同归属根父会话），
                // 补规则也写父工作区的 workplace_dir_rule。
                workplace: runtime.workplace(VfsRoots.sessionWorkplace(parentProjectId, parentSessionId)),
                // skill（D2）：子代理同样注入，清单按父会话 projectId 解析。
                ...(skillsCtx != null ? {skills: skillsCtx} : {}),
                // search：子代理同主代理注入（引擎配置全局共享；描述快照装配期预算，
                // 链解析与凭据读取仍在 run 内）。
                ...(childSearchCtx != null ? {search: childSearchCtx} : {}),
                // 子 agent 也有 subagent 闭包：递归 depth=childDepth，孙 agent 装配的 registry 已 deny task。
                subagent: {
                    agentRegistry: runtime.agentRegistry,
                    messages: runtime.messages,
                    sessions: runtime.sessions,
                    createChildSession: async (title: string): Promise<Result<string, AppError>> => {
                        const grandchild = await runtime.sessions.createSubSession(childSessionId, parentProjectId, title);
                        if (!grandchild.ok) return Result.err(grandchild.error);
                        runtime.eventBus.publish(EVENT_SUBAGENT_CHILD_SESSION_CREATED, {
                            parentSessionId: childSessionId,
                            projectId: parentProjectId,
                            childSessionId: grandchild.value.id,
                            title,
                        });
                        return Result.ok(grandchild.value.id);
                    },
                    // 续用归属校验（spec D2 直接父口径）：子装配点里孙会话的直接父就是本
                    // 子会话（注意**不是**根父 parentSessionId——工作区归属才是根父口径）。
                    parentSessionId: childSessionId,
                    // 并发软闸与主装配点同款（缺 registry 保守拒绝）。
                    isSessionRunActive: (id: string): boolean => runtime.agentAbortRegistry?.has(id) ?? true,
                    // 孙 agent pin → 父子 agent 的 savedModelId（四期门⑦：已知失败沿 Result 回传）。
                    resolveChildModelId: (grandchildDef: AgentDefinition): Result<ChildModelIds, AppError> => {
                        return AgentTurnService.resolveChildModel(grandchildDef, opts.savedModelId, opts.workspaceModelId, "error.agent.grandchild_model_missing");
                    },
                    // 透传根父会话 id：孙 agent 的工作区同样指向根父，不指向中间子会话。
                    runChildAgent: async (grandchildDef: AgentDefinition, grandchildSessionId: string, grandchildOpts: RunChildAgentOptions): Promise<Result<AgentRunResult, AppError>> => {
                        return AgentTurnService.runChildAgent({
                            runtime,
                            parentProjectId,
                            parentSessionId,
                            parentDepth: childDepth,
                            parentScope: childAbortScope,
                            def: grandchildDef,
                            childSessionId: grandchildSessionId,
                            opts: grandchildOpts,
                            allowedPaths,
                        });
                    },
                    depth: childDepth,
                    parentSignal: childAbortScope.signal,
                    callableAgents: callable,
                },
                // A-14 path policy（Step 8 接线）：allowedPaths 与主装配点同一份（透传）。
                allowedPaths,
            };

            // 装配期 false：子 agent run 不走压缩编排（P0-2）。
            // 排障插桩：子 run 的 toolCtx 对账点。
            searchLog.info("toolCtx 构造完成", {
                point: "child",
                hasSearch: toolCtx.search != null,
                keys: Object.keys(toolCtx)
            });
            const runner = AgentServiceFactory.createRunner(AgentRunnerDepsAssembler.assemble({
                session,
                runtime,
                registry,
                toolCtx,
                includeCompactionOrchestrator: false
            }));

            // 子会话流式开关（每 run 快照，与 thinkingContext 口径一致）：run 进行中
            // 切开关不影响当次子 run；递归各层闭包捕获同一 runtime，读的是同一偏好。
            // 偏好读失败（如手工写入脏值）时只兜 PREFERENCES_INVALID_VALUE——回退默认流式并记
            // 标签日志，不炸 run；其余异常重抛，避免静默吞掉装配类 bug。
            let childStream = true;
            if (runtime.preferences != null) {
                const pref = await runtime.preferences.getSubagentStreamEnabled();
                if (!pref.ok) {
                    if (!AppErrorOps.is(pref.error, "PREFERENCES_INVALID_VALUE")) return Result.err(pref.error);
                    log.error("subagentStream pref read failed", {error: pref.error});
                } else {
                    childStream = pref.value;
                }
            }

            const maxSteps = opts.maxSteps ?? def.runtime?.maxSteps ?? DEFAULT_AGENT_MAX_STEPS;
            const childRunInput = {
                definition: def,
                sessionId: childSessionId,
                projectId: parentProjectId,
                savedModelId: opts.savedModelId,
                workspaceModelId: opts.workspaceModelId,
                maxSteps,
                // run 期：persistMessages=true 落库供 UI 浏览；publishRunLifecycle=true 发事件供子会话浏览页实时刷新（主会话按 sessionId 过滤不会串）；流式与否由 chat.subagentStream 偏好决定，默认流式；非流式时子会话浏览页无实时增量，靠 STEP_COMMITTED 整步刷新。
                persistMessages: true,
                publishRunLifecycle: true,
                stream: childStream,
                scope: childAbortScope,
            };
            const childResult = await runner.run(childRunInput);
            // 子 run 已知失败沿 Result 交回 task 工具：经 ToolRunner.call 的
            // normalizeToolFailure 同一出口收编（TOOL_* 直通判定相同）——与改前
            // 「reject 穿 task 工具被 call 的 catch 收编」最终 outcome 逐字相同
            // （error-channel-debt D-3）；finally 反注册两形态都照跑，孙代理递归同理逐层透传。
            if (!childResult.ok) return Result.err(childResult.error);
            return Result.ok(childResult.value);
        } finally {
            // 反注册带所有权比对，防误删新 run 的 controller / partial。
            runtime.agentAbortRegistry?.unregister(childSessionId, childController);
            // 正常收尾释放子 scope：从父 scope 的 children 集摘除并清定时器。
            childAbortScope.dispose();
            // 句柄为 undefined = 子检查点①命中（streamRegistry.register 之前就返回了）
            // 或前奏抛错。此时**不能**反注册：unregister 在 handle 省略时按「不带所有权
            // 比对直接删」处理，会误删同 childSessionId 上别的 run 的 partial。与主 run
            // 的 finally 同款（r3-run-3 步骤 3）。
            if (streamHandle != null) {
                runtime.streamRegistry?.unregister(childSessionId, streamHandle);
            }
        }
    },
} as const;
