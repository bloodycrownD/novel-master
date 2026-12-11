/**
 * 核心包行表（`@novel-master/core/registry` 的行体，di 方案「核心包行表」）：
 * 一行一个对象，get 时才造、造过缓存（引擎 LazyRegistry 住 api/common/registry）。
 * 行体从 api/factory 各方法体逐字搬入（每个行体上方注释写来源），只按方案
 * 「行体改写清单」五条改写：① 条目形参改 get('条目')；② 工厂互调改行间取；
 * ③ promptOrchestration 宿主切片六项改行间取；④ agentTurn 按 AgentTurnDeps
 * 逐键组装；⑤ compaction 两行 tokenCounters 直引核心内部单例。其余逐字。
 * 可选条目（yieldFn / skspEnv / sessionFsOptions / agentTurnExtras）在引擎里
 * 「值为 undefined 视同未装」，经 optionalEntry 容缺读取——未登记的
 * AssertionError 即「没装」，按 undefined 选用（桌面/手机两代形态两端都不变）。
 * 行体纪律（沿用手机端既有裁决）：纯装配、零外部副作用、不抛、不订阅、不定时；
 * MCP 的预热（await configService.prime()）仍由两端组装根取行后调。
 *
 * @module api/registry/core-rows
 */

import { AssertionError } from "@/api/common/assert.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { createSessionRepoDeps } from "@/internal/domain/manager/chat/session-repo-deps.manager.js";
import { DefaultSessionManager } from "@/internal/domain/manager/chat/session.manager.js";
import { DefaultMessageManager } from "@/internal/domain/manager/chat/message.manager.js";
import { createCheckpointRepoDeps } from "@/internal/domain/manager/message-checkpoint/checkpoint-repo-deps.manager.js";
import { DefaultMessageCheckpointService } from "@/internal/domain/manager/message-checkpoint/message-checkpoint.manager.js";
import { DefaultMessageRollbackService } from "@/internal/domain/manager/message-checkpoint/message-rollback.manager.js";
import { FileAgentDefinitionRepository } from "@/internal/domain/repo/agent/impl/file-based-agent-definition.repository.js";
import { AgentRegistryManager } from "@/internal/domain/manager/agent/agent-registry.manager.js";
import { createAgentStreamRegistry } from "@/internal/domain/manager/agent/agent-stream-registry.manager.js";
import { AbortRegistry, AbortRegistryFactory } from "@/internal/domain/component/abort/abort-registry.js";
import { ToolRegistry } from "@/internal/domain/component/tool/tool-registry.js";
import { BuiltinTools } from "@/internal/domain/manager/tool/register-builtin-tools.manager.js";
import { ToolRunner } from "@/internal/domain/manager/tool/tool-runner.manager.js";
import type { BuiltinToolContext } from "@/internal/domain/manager/tool/builtin-tool-context.manager.js";
import { DefaultModelRequestService } from "@/internal/domain/manager/provider/model-request.manager.js";
import { DefaultModelRetryPolicyService } from "@/internal/domain/manager/provider/model-retry-policy.manager.js";
import { ProviderManager } from "@/internal/domain/manager/provider/provider.manager.js";
import { ProviderModelManager } from "@/internal/domain/manager/provider/provider-model.manager.js";
import { SmartSortRuleManager } from "@/internal/domain/manager/smart-sort-rule/smart-sort-rule.manager.js";
import { ManualCompactionManager } from "@/internal/domain/manager/compaction-conditions/manual-compaction.manager.js";
import { PromptTokenUsage } from "@/internal/domain/manager/tokenizer/prompt-usage.manager.js";
import { TokenizerFamilyRegistry } from "@/internal/domain/manager/tokenizer/family-registry.manager.js";
import { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import { RevisionAwareVfsService } from "@/internal/domain/manager/vfs/revision-aware.manager.js";
import { FileHistory } from "@/internal/domain/manager/vfs/file-history.manager.js";
import { SkillsManager } from "@/internal/domain/manager/skills/skills.manager.js";
import { WorkplaceManager } from "@/internal/domain/manager/workplace/workplace.manager.js";
import { McpConnectionManagerFactory } from "@/internal/domain/manager/mcp/create-mcp-connection-manager.manager.js";
import { PromptPreviewManager } from "@/internal/domain/manager/chat/prompt-preview.manager.js";
import { SessionPromptInputManager } from "@/internal/domain/manager/chat/session-prompt-input.manager.js";
import { DefaultPersistentState } from "@/internal/domain/repo/persistent-state/impl/persistent-state.repository.js";
import { SqliteKkvRepository } from "@/internal/domain/repo/kkv/impl/sqlite-kkv.repository.js";
import { SqliteSmartSortRuleRepository } from "@/internal/domain/repo/smart-sort-rule/impl/sqlite-smart-sort-rule.repository.js";
import { SqliteProviderRepository } from "@/internal/domain/repo/provider/impl/sqlite-provider.repository.js";
import { KkvModelSuggestionRepository } from "@/internal/domain/repo/provider/impl/kkv-model-suggestion.repository.js";
import { SqliteSavedModelRepository } from "@/internal/domain/repo/provider/impl/sqlite-saved-model.repository.js";
import { SqliteProjectRepository } from "@/internal/domain/repo/chat/impl/sqlite-project.repository.js";
import { SqliteSessionRepository } from "@/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { SqliteWorkplaceRepository } from "@/internal/domain/repo/workplace/impl/sqlite-workplace.repository.js";
import { SqliteSessionRunStateRepository } from "@/internal/domain/repo/session-run-state/impl/sqlite-session-run-state.repository.js";
import { DefaultCompactionConditionsStore } from "@/internal/domain/repo/compaction-conditions/impl/compaction-conditions-store.repository.js";
import { McpConfigStoreFactory } from "@/internal/domain/repo/mcp/impl/mcp-config-store.repository.js";
import { McpOAuthFactory } from "@/internal/domain/repo/mcp/mcp-oauth-provider.js";
import { createSessionKkvService } from "@/internal/domain/repo/session-kkv/create-session-kkv-service.js";
import { BUILTIN_SMART_SORT_RULE_ROWS } from "@/internal/domain/model/smart-sort-rule/builtin-smart-sort-rules.js";
import type { CompactionEvaluationContext } from "@/internal/domain/model/compaction-conditions/compaction-condition-trigger.js";
import { PersistentPreferencesManager } from "@/internal/domain/manager/persistent-preferences/persistent-preferences.manager.js";
import { CompositeSecretStore } from "@/internal/domain/manager/sksp/sksp-factory.manager.js";
import { MCP_DEFAULT_TIMEOUT_MS } from "@/api/model/mcp/mcp-server-config.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { DefaultKkvService } from "@/api/service/kkv/impl/kkv.service.js";
import { DefaultPersistentPreferences } from "@/api/service/persistent-preferences/impl/persistent-preferences.service.js";
import { PersistentStateServiceImpl } from "@/api/service/persistent-state/impl/persistent-state.service.js";
import { DefaultSmartSortRuleService } from "@/api/service/smart-sort-rule/impl/smart-sort-rule.service.js";
import { DefaultSearchConfigService } from "@/api/service/search/impl/search-config.service.js";
import { DefaultProviderService } from "@/api/service/provider/impl/default-provider.service.js";
import { DefaultProviderModelService } from "@/api/service/provider/impl/provider-model.service.js";
import { DefaultMcpConfigService } from "@/api/service/mcp/impl/mcp-config.service.js";
import { DefaultCompactionConditionsService } from "@/api/service/compaction-conditions/impl/compaction-conditions.service.js";
import { DefaultCompactionRunServiceImpl } from "@/api/service/compaction-conditions/impl/run-compaction.service.js";
import { createTurnService } from "@/api/service/agent/impl/run-agent-turn.service.js";
import { DefaultProjectService } from "@/api/service/chat/impl/project.service.js";
import { DefaultMessageService } from "@/api/service/chat/impl/message.service.js";
import { DefaultSessionRuntimeService } from "@/api/service/chat/impl/session-runtime.service.js";
import { DefaultMessageRuntimeService } from "@/api/service/chat/impl/message-runtime.service.js";
import { DefaultUsageStatsService } from "@/api/service/chat/impl/usage-stats.service.js";
import { DefaultMessageTranscriptEffectsService } from "@/api/service/chat/impl/message-transcript-effects.service.js";
import { DefaultUserVfsTurnService } from "@/api/service/chat/impl/user-vfs-turn.service.js";
import { DefaultSessionFsService } from "@/api/service/session-fs/impl/session-fs.service.js";
import { SessionRunStateServiceImpl } from "@/api/service/session-run-state/impl/session-run-state.service.js";
import { SkillsService } from "@/api/service/skills/impl/skills.service.js";
import { DefaultWorkplaceService } from "@/api/service/workplace/impl/workplace.service.js";
import { DefaultVfsIoService } from "@/api/service/vfs/impl/vfs-io.service.js";
import { DefaultPromptUsageService } from "@/api/service/tokenizer/impl/default-prompt-usage.service.js";
import { PromptService } from "@/api/service/prompt/impl/prompt.service.js";
import type { RegistryAccessor, RegistryRow } from "@/api/common/registry/registry.port.js";
import type { McpHttpRequest, McpHttpResponse, McpRequestFn } from "@/internal/infra/mcp/ports/mcp-transport.port.js";
import type { McpConnectionManager } from "@/internal/domain/repo/mcp/port/mcp-connection.port.js";
import type { CoreEntries, CoreRows, CoreSet } from "./core-set.port.js";

/** 可选条目名（CoreEntries 标注 ? 的四键）：值为 undefined 的条目在引擎里视同未装，未登记即「没装」。 */
type OptionalEntryName = "yieldFn" | "skspEnv" | "sessionFsOptions" | "agentTurnExtras";

/** 可选条目容缺读取：条目没装（或显式 undefined）时引擎抛未登记 AssertionError，在此按「没装」落 undefined，行体按有无选用（skspEnv 开关 / sessionFsOptions 两端差异 / agentTurnExtras 桌面装手机不装）。 */
const optionalEntry = <K extends OptionalEntryName>(get: RegistryAccessor<CoreSet>, name: K): CoreEntries[K] => {
    try {
        return get(name);
    } catch (e) {
        if (e instanceof AssertionError) return undefined;
        throw e;
    }
};

// nm-style: keep-public — 行表的唯一生产消费位是 CoreServices 构造实参（core-services.ts「new LazyRegistry<CoreSet>(coreRows)」）与两端组装根/测试的字符串键 get('…')，按名计数一律不可见（工具 prod 0c/0r）；测试直构同款登记表（T-R5/T-R6）是设计内消费。
export const coreRows: { readonly [K in keyof CoreRows]: RegistryRow<CoreSet, K> } = {
    // 来自 createKkvService（api/factory/kkv/create-kkv-service.ts）
    kkv: (get) => {
        const repo = new SqliteKkvRepository(get("conn"));
        return new DefaultKkvService(repo);
    },

    // 来自 createSessionKkvService（internal/domain/repo/session-kkv/create-session-kkv-service.ts）——原内部函数，仅被行体消费
    sessionKkv: (get) => createSessionKkvService(get("conn")),

    // 来自 createPersistentPreferences（api/factory/persistent-preferences/create-persistent-preferences.ts）；
    // 转发件 create-persistent-preferences-manager 随工厂层退役（di 方案拍板⑥），行体直构
    // 管理器，kkv 服务复用 kkv 行——internal/bootstrap → api/service 的账外边由此消失。
    preferences: (get) => new DefaultPersistentPreferences(new PersistentPreferencesManager(get("kkv"))),

    // 来自 PersistentStateFactory.create（api/factory/persistent-state/create-persistent-state.ts）；体内两处工厂互调改行间取（改写清单②）
    state: (get) => {
        const kkv = get("kkv");
        const sessionKkv = get("sessionKkv");
        return new PersistentStateServiceImpl(new DefaultPersistentState(kkv, sessionKkv));
    },

    // 来自 SmartSortRuleServiceFactory.create（api/factory/smart-sort-rule/create-smart-sort-rule.service.ts）
    smartSortRule: (get) => {
        const manager = new SmartSortRuleManager({
            conn: get("conn"),
            // 事务回调内会用 tx 句柄再调一次本工厂造仓储（多语句写入口包事务），
            // 所以这里传的是「按连接造仓储」的函数而不是一个已绑根连接的实例。
            createRules: (c) => new SqliteSmartSortRuleRepository(c),
            builtinSeed: BUILTIN_SMART_SORT_RULE_ROWS,
        });
        return new DefaultSmartSortRuleService(manager);
    },

    // 来自 SearchConfigFactory.createStore（api/factory/search/search-config-factory.ts）；依赖 kkv / secretStore 改行间取
    searchConfig: (get) => new DefaultSearchConfigService({ kkv: get("kkv"), secretStore: get("secretStore") }),

    // 来自 ProviderServiceFactory.create + createRetryPolicy（api/factory/provider/provider-service-factory.ts）：
    // 三服务共享同一组管理器，合为一行再拆（retryPolicy 字段为方案行表新增）；体内 3 处
    // createKkvService / 1 处 createSessionKkvService 改行间取、secretStore 形参改 get('secretStore')（改写清单①②）
    // nm-style: keep-public — 行间取经字符串键：providers / providerModels / modelRequests 取值行体 get('providerBundle') 再拆（本文件），测试经 freshCore(conn).get('providerBundle')；按名计数链不上字符串键。
    providerBundle: (get) => {
        const conn = get("conn");
        const providerRepo = new SqliteProviderRepository(conn);
        const kkv = get("kkv");
        const suggestionRepo = new KkvModelSuggestionRepository(kkv);
        const savedRepo = new SqliteSavedModelRepository(conn);

        const providerManager = new ProviderManager({
            providers: providerRepo,
            suggestions: suggestionRepo,
            savedModels: savedRepo,
            secretStore: get("secretStore"),
        });

        // 裁决⑥（service-rules §5.2）：工厂交付门面实例，应用拿到的是服务接口；
        // 管理器继续供核心内部链直用。§4.1：仓储不再出厂——bundle 撤
        // providerRepo/savedModelRepo 字段（消费方改经服务成员，见 spec §4.1 savedModelRepo 行）。
        const providers = new DefaultProviderService(providerManager);

        // 来自同文件 createRetryPolicy（原互调 ProviderServiceFactory.createRetryPolicy({ conn })）。
        const retryPolicies = new DefaultModelRetryPolicyService(get("kkv"));

        // R19/§5.3 编排管理器（provider-model.manager）：选择器行、设默认、设置更新三段。
        // state 须带 sessionKkv（setCurrentModelId 的 invalidatesPromptTokens 副作用依赖
        // 会话 KKV）——装配式与 PersistentStateFactory 同款，核心内部自建。
        const state = new DefaultPersistentState(get("kkv"), get("sessionKkv"));
        const providerModelManager = new ProviderModelManager({
            providers: providerManager,
            savedModels: savedRepo,
            state,
        });

        const providerModels = new DefaultProviderModelService({
            providers: providerManager,
            suggestions: suggestionRepo,
            savedModels: savedRepo,
            secretStore: get("secretStore"),
            // 取消登记表（裁决②收进核心）：工厂内部构造，两端 runtime 不再持有。
            abortRegistry: AbortRegistryFactory.create(),
            providerModelManager,
        });

        const modelRequests = new DefaultModelRequestService({
            providers: providerRepo,
            savedModels: savedRepo,
            secretStore: get("secretStore"),
            retryPolicies,
        });

        return {
            providers,
            providerModels,
            modelRequests,
            retryPolicy: retryPolicies,
        };
    },

    // 取值行：get('providerBundle').x（方案行表「providers / providerModels / modelRequests」）
    providers: (get) => get("providerBundle").providers,
    providerModels: (get) => get("providerBundle").providerModels,
    modelRequests: (get) => get("providerBundle").modelRequests,

    // 来自 createMcpRuntime（api/factory/mcp/create-mcp-runtime.ts）；deps 三键（kkv / secretStore / requestFnFor）改 get（改写清单①②）
    mcp: (get) => {
        const kkv = get("kkv");
        const secretStore = get("secretStore");
        const requestFnFor = get("requestFnFor");
        const configStore = McpConfigStoreFactory.create({ kkv, secretStore });
        // 连接管理器在服务之后装配（依赖服务的镜像读口），作废回调与连接通道都经
        // 间接层回填（配置保存链里先有服务）。
        let invalidate: (serverId: string) => void = () => undefined;
        let connectionManager: McpConnectionManager;
        const configService = new DefaultMcpConfigService({
            configStore,
            secretStore,
            invalidate: (serverId) => invalidate(serverId),
            // nm-style: keep-public — 惰性连接通道：连接管理器在服务之后装配（依赖服务的镜像读口），真实消费是服务内连接面五成员的 this.deps.connection()，按名计数看不到类内引用。
            connection: () => connectionManager,
        });

        // nm-style: keep-local — 按各 server 的 timeoutMs 选建请求函数并 memo 复用（超时归一后缓存键有限）；mobile 切片管线原样并入。
        const requestFnCache = new Map<number, McpRequestFn>();
        const requestFn: McpRequestFn = (req: McpHttpRequest): Promise<McpHttpResponse> => {
            const timeoutMs = configService.listServersSync().find((candidate) => candidate.transport.type !== "stdio" && candidate.transport.url === req.url)?.timeoutMs ?? MCP_DEFAULT_TIMEOUT_MS;
            const cached = requestFnCache.get(timeoutMs) ?? requestFnFor(timeoutMs);
            requestFnCache.set(timeoutMs, cached);
            return cached(req);
        };

        connectionManager = McpConnectionManagerFactory.create({
            listServers: () => configService.listServersSync(),
            requestFn,
            // SKSP get 的失败（infra 异常）由连接管理器按「无 token」兜底（服务器 401 会归 auth）。
            bearerToken: secretStore.get.bind(secretStore),
            disabledTools: configService.disabledToolsSync.bind(configService),
        });
        invalidate = (serverId) => connectionManager.invalidate(serverId);
        const oauth = McpOAuthFactory.create({ listServers: () => configService.listServersSync(), secretStore });

        return { configService, connectionManager, oauth };
    },

    // 来自 CompactionFactory.createConditionsStore（api/factory/compaction-conditions/compaction-factory.ts）；
    // tokenCounters 形参删除、直引核心内部单例（改写清单⑤），conn / providerModels 改 get（改写清单①②）
    compactionConditions: (get) => {
        const providerModels = get("providerModels");
        return new DefaultCompactionConditionsService(
            new DefaultCompactionConditionsStore(get("kkv")),
            (evaluation: CompactionEvaluationContext) => providerModels.getContextWindow(evaluation.modelContext.savedModelId),
            async (evaluation: CompactionEvaluationContext) => {
                const override = await providerModels.getTokenCounterMode(evaluation.modelContext.savedModelId);
                if (!override.ok) return { kind: "failed", error: override.error } as const;
                return PromptTokenUsage.resolve(evaluation.sessionId, { layout: evaluation.layout, ctx: evaluation.ctx, savedModelId: evaluation.modelContext.savedModelId, registry: TokenizerFamilyRegistry, tokenizerOverride: override.value, ...(evaluation.tools != null ? { tools: evaluation.tools } : {}) }, { sessionKkv: evaluation.sessionKkv, preferEstimate: true });
            },
        );
    },

    // 来自 CompactionFactory.createRunService（api/factory/compaction-conditions/compaction-factory.ts）；
    // 体内互调 createConditionsStore / createSessionKkvService 改行间取（改写清单②），tokenCounters 删（改写清单⑤）
    compactionRun: (get) => {
        const conn = get("conn");
        return new DefaultCompactionRunServiceImpl(new ManualCompactionManager({
            registry: new AbortRegistry(),
            conditions: get("compactionConditions"),
            sessionKkv: get("sessionKkv"),
            messages: new DefaultMessageManager({ conn, sessions: new SqliteSessionRepository(conn), messages: new SqliteMessageRepository(conn), vfs: new SqliteVfsEntryRepository(conn), checkpoints: new SqliteMessageCheckpointRepository(conn) }),
        }));
    },

    // 来自 AgentServiceFactory.createRegistry（api/factory/agent/agent-service-factory.ts）；conn / state 改 get（改写清单①②）
    agentRegistry: (get) => {
        const conn = get("conn");
        const state = get("state");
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

    // 来自 AgentServiceFactory.createStreamRegistry（api/factory/agent/agent-service-factory.ts）；零参工厂行直引管理器层函数（引擎按 row(accessor) 调用，多传的 accessor 被 0 参签名忽略）
    // nm-style: keep-public — 桌面 agentTurnExtras 装配经 get('agentStreamRegistry') 取行（create-desktop-runtime.ts）；行间取按字符串键，按名计数不可见。
    agentStreamRegistry: createAgentStreamRegistry,

    // 来自 ChatServiceFactory.createBundle（api/factory/chat/chat-service-factory.ts）；
    // 没有 sessionDeps 条目：切片在行内用 get('state') / get('agentRegistry') 拼（拍板⑬），
    // conn / yieldFn 改 get（改写清单①）
    // nm-style: keep-public — 两端组装根 get('chatBundle')（create-desktop-runtime.ts / create-mobile-runtime.ts）+ 取值行 projects/sessions/messages/usageStats 的 get('chatBundle').x；行间取按字符串键，按名计数不可见。
    chatBundle: (get) => {
        const conn = get("conn");
        const projectRepo = new SqliteProjectRepository(conn);
        const sessionRepo = new SqliteSessionRepository(conn);
        const messageRepo = new SqliteMessageRepository(conn, optionalEntry(get, "yieldFn"));
        const vfsRepo = new SqliteVfsEntryRepository(conn);
        const checkpointRepo = new SqliteMessageCheckpointRepository(conn);

        const projects = new DefaultProjectService({
            conn,
            projects: projectRepo,
            sessions: sessionRepo,
            messages: messageRepo,
            vfs: vfsRepo,
        });

        const sessions = new DefaultSessionRuntimeService(new DefaultSessionManager({
            conn,
            projects: projectRepo,
            sessions: sessionRepo,
            messages: messageRepo,
            vfs: vfsRepo,
            state: get("state"),
            agentRegistry: get("agentRegistry"),
        }));

        const messages = new DefaultMessageRuntimeService(new DefaultMessageManager({
            conn,
            sessions: sessionRepo,
            messages: messageRepo,
            vfs: vfsRepo,
            checkpoints: checkpointRepo,
        }));

        const usageStats = new DefaultUsageStatsService(conn);

        return { projects, sessions, messages, usageStats };
    },

    // 来自 AgentServiceFactory.createTurnService（api/factory/agent/agent-service-factory.ts）：
    // 依赖按 AgentTurnDeps 逐键组装、映射同手机端 AGENT_TURN_SLICE_ENTRIES（改写清单④）——
    // compactionConditionEvaluator ← get('compactionConditions')（键名与行名不同）；mcp ← get('mcp')
    // （完整接缝，结构满足 {connectionManager} 窄切片）；vfs ← get('vfs')（vfs 是函数行，行体造的
    // 函数即桌面现状 sessionVfs）；skills 是懒提供者 () => get('skills')；secretStore /
    // streamRegistry / searchConfig 三个可选成员只在装了 agentTurnExtras 条目时注入（桌面装、
    // 手机不装，两端各自不变；searchConfig 按 AgentTurnDeps 契约从 get('searchConfig') 行间取）。
    agentTurn: (get) => {
        const extras = optionalEntry(get, "agentTurnExtras");
        return createTurnService({
            conn: get("conn"),
            state: get("state"),
            sessions: get("sessions"),
            messages: get("messages"),
            messageCheckpoint: get("messageCheckpoint"),
            modelRequests: get("modelRequests"),
            eventBus: get("eventBus"),
            compactionConditionEvaluator: get("compactionConditions"),
            vfs: get("vfs"),
            skills: () => get("skills"),
            preferences: get("preferences"),
            mcp: get("mcp"),
            ...(extras == null ? {} : { secretStore: extras.secretStore, streamRegistry: extras.streamRegistry, searchConfig: get("searchConfig") }),
        });
    },

    // 取值行：get('chatBundle').x（方案行表「projects / sessions / messages / usageStats」）
    projects: (get) => get("chatBundle").projects,
    sessions: (get) => get("chatBundle").sessions,
    messages: (get) => get("chatBundle").messages,
    usageStats: (get) => get("chatBundle").usageStats,

    // 来自 ChatServiceFactory.createMessageTranscriptEffects（api/factory/chat/chat-service-factory.ts）；sessionKkv 改行间取（改写清单②）
    messageTranscriptEffects: (get) => {
        const conn = get("conn");
        return new DefaultMessageTranscriptEffectsService({
            conn,
            // 裁定五：置位补偿消费的是消息管理器读口（get/hideRange/showRange/listBySessionTail），
            // 直接注入管理器实例——不再经 MessageService 门面。
            messages: new DefaultMessageManager({
                conn,
                sessions: new SqliteSessionRepository(conn),
                messages: new SqliteMessageRepository(conn),
                vfs: new SqliteVfsEntryRepository(conn),
                checkpoints: new SqliteMessageCheckpointRepository(conn),
            }),
            sessionKkv: get("sessionKkv"),
        });
    },

    // 来自 ChatServiceFactory.createUserVfsTurnBundle（api/factory/chat/chat-service-factory.ts）；
    // 体内互调 createSessionKkvService / SmartSortRuleServiceFactory.create / MessageCheckpointFactory.create /
    // createPersistentPreferences / WorkplaceServiceFactory.create 改行间取（改写清单②）
    userVfsTurn: (get) => {
        const conn = get("conn");
        const sessionRepo = new SqliteSessionRepository(conn);
        const messageRepo = new SqliteMessageRepository(conn);
        const vfsRepo = new SqliteVfsEntryRepository(conn);
        const checkpointRepo = new SqliteMessageCheckpointRepository(conn);
        const revisionRepo = new SqliteVfsRevisionRepository(conn);

        const messages = new DefaultMessageService({
            conn,
            sessions: sessionRepo,
            messages: messageRepo,
            vfs: vfsRepo,
            checkpoints: checkpointRepo,
        });

        const registry = new ToolRegistry<BuiltinToolContext>();
        BuiltinTools.register(registry);
        const toolRunner = new ToolRunner(registry);
        const sessionKkv = get("sessionKkv");
        // smart 规则装配与 WorkplaceServiceFactory.create 同一表达式（§5.4）：
        // 本 bundle 直构的 workplace 管理器经此 provider 走 listCompiledRules（core/C-2）。
        const smartSortRuleService = get("smartSortRule");

        // 方案行表 userVfsTurn 行类型是服务本身：原 bundle 返回形的 {userVfsTurn} 包皮在此拆掉。
        return new DefaultUserVfsTurnService({
            conn,
            sessions: sessionRepo,
            sessionKkv,
            messages,
            chatMessages: messageRepo,
            checkpoints: checkpointRepo,
            entries: vfsRepo,
            revisions: revisionRepo,
            toolRunner,
            // nm-style: keep-public — 真实消费是 user-vfs-turn.manager 的 this.deps.resolveToolCtx(...)（工具上下文装配点，类内引用按名计数不可见）——同 configService.connection 先例。
            resolveToolCtx: (sessionId: string, projectId: string): BuiltinToolContext => ({
                // 统一路径模型：单树服务 + 全部绝对路径
                vfs: new RevisionAwareVfsService(conn, new VfsManager(new SqliteVfsEntryRepository(conn))),
                projectId,
                sessionId,
                sessionKkv,
                // 目录规则默认启用：与 agent 链路（runAgentTurn）同款注入本会话 workplace
                // 管理器实例（§5.4：核心内部链不吃工厂产物——按 create-workplace-service
                // 的同一装配式内部直构管理器，门面没有 listDirRules），
                // 保证 write / mkdir 的补规则行为在两条链路一致。
                workplace: new WorkplaceManager({
                    conn,
                    rootPath: VfsRoots.sessionWorkplace(projectId, sessionId),
                    vfs: new SqliteVfsEntryRepository(conn),
                    workplace: new SqliteWorkplaceRepository(conn),
                    smartRules: () => smartSortRuleService.listCompiledRules(),
                    smartRuleRows: () => new SqliteSmartSortRuleRepository(conn).listOrdered(),
                }),
                // A-14 path policy：用户 VFS turn 是用户界面编辑走工具链的通道，**有意不接**
                // FilteringVfsService / allowedPaths（allowedPaths 保持 undefined、
                // ctx.vfs 注入 raw 单树服务）——访问规则只约束智能体链路（runAgentTurn）。
                allowedPaths: undefined,
            }),
            // R4 会话通道补偿编排的会话 workplace 通道（完整服务面含 deleteRules）。
            workplaceAt: get("workplaceAt"),
            messageCheckpoint: get("messageCheckpoint"),
            // §一表 31 旗标快照的偏好读口（工厂按 conn 现建，与两端装配段同款入口）。
            preferences: get("preferences"),
        });
    },

    // 来自 MessageCheckpointFactory.create（api/factory/message-checkpoint/message-checkpoint-factory.ts）
    messageCheckpoint: (get) => new DefaultMessageCheckpointService({ conn: get("conn") }),

    // 来自 MessageCheckpointFactory.createRollback（api/factory/message-checkpoint/message-checkpoint-factory.ts）；
    // options 来自 sessionFsOptions 条目（生产里唯一调用方 session-fs 行透传的同源装配项）；
    // 转发件 createRepoDeps 改直引管理器层 createCheckpointRepoDeps（拍板⑥）
    // nm-style: keep-public — 行间取经字符串键：sessionFs 行体 get('messageRollback') 注入 DefaultSessionFsService（本文件），测试经 freshCore 取行；按名计数链不上字符串键。
    messageRollback: (get) => {
        const conn = get("conn");
        const options = optionalEntry(get, "sessionFsOptions");
        return new DefaultMessageRollbackService({
            conn,
            messageRepo: new SqliteMessageRepository(conn, options?.yieldFn),
            ...createCheckpointRepoDeps(conn),
            probe: options?.probe,
            // 事务内 VFS 装配（缺口 D）：rollback 降 manager 后不再引 api/service，
            // revision-aware 包装（source='rollback'）改由 bootstrap 注入——bootstrap
            // 引 manager 合法，RollbackFlow 契约与参数不变。
            // nm-style: keep-public — 真实消费是 rollback-flow.manager 的 deps.createVfs(tx)（经 DefaultMessageRollbackService 注入 RollbackFlow，类内引用按名计数不可见、按属性名保守归因到行成员）——同 configService.connection 先例。
            createVfs: (tx) => new RevisionAwareVfsService(tx, new VfsManager(new SqliteVfsEntryRepository(tx)), { source: "rollback" }),
        });
    },

    // 来自 SessionFsServiceFactory.create（api/factory/session-fs/create-session-fs-service.ts）；
    // options 形参改 sessionFsOptions 条目（改写清单①），体内互调 createRollback 改行间取（改写清单②）
    sessionFs: (get) => new DefaultSessionFsService({
        messageRollback: get("messageRollback"),
        // R20 锚点消息读口：rollbackWithDraft 事务前自取锚点附件快照用。
        messages: new SqliteMessageRepository(get("conn")),
    }),

    // 来自 createSessionRunStateService（api/factory/session-run-state/create-session-run-state-service.ts）
    // nm-style: keep-public — 手机组装根 get('sessionRunState') 注入 run 状态持久层（app-entry.ts），测试经 freshCore().get('sessionRunState')；行间取按字符串键，按名计数不可见。
    sessionRunState: (get) => new SessionRunStateServiceImpl(new SqliteSessionRunStateRepository(get("conn"))),

    // 来自 VfsRuntimeFactory.createTreeService（api/factory/vfs/vfs-runtime-factory.ts）：
    // 现状每次现造，行缓存的是「造的函数」（§7 缓存语义表同 vfsIo 口径；spec 改写注记
    // 「免得有人把 vfs 行做成缓存实例」的落点）。
    vfs: (get) => {
        const conn = get("conn");
        return () => new RevisionAwareVfsService(conn, new VfsManager(new SqliteVfsEntryRepository(conn)));
    },

    // 来自 VfsRuntimeFactory.createIoService（api/factory/vfs/vfs-runtime-factory.ts）：
    // 现状每次现造，行缓存的是「造的函数」；可选形参 sessionKkv 删除（两端现状都不传，
    // 体内固定内联 createSessionKkvService(conn)，保持现状语义）
    vfsIo: (get) => {
        const conn = get("conn");
        return () => new DefaultVfsIoService(conn, new SqliteVfsEntryRepository(conn), { sessionKkv: createSessionKkvService(conn) });
    },

    // 来自 VfsRuntimeFactory.createFileHistory（api/factory/vfs/vfs-runtime-factory.ts）
    fileHistory: (get) => {
        const conn = get("conn");
        return {
            listHistory: (path) => FileHistory.listHistory(conn, path),
            restoreToVersion: (path, version) => FileHistory.restoreToVersion(conn, path, version),
        };
    },

    // 来自 SkillsServiceFactory.create（api/factory/skills/create-skills-service.ts）
    skills: (get) => {
        const conn = get("conn");
        return new SkillsService(new SkillsManager({
            conn,
            vfs: new RevisionAwareVfsService(conn, new VfsManager(new SqliteVfsEntryRepository(conn))),
        }));
    },

    // 来自 WorkplaceServiceFactory.create（api/factory/workplace/create-workplace-service.ts）：
    // 按根路径参数化，行缓存的是函数（保持每次现造）；体内互调 SmartSortRuleServiceFactory.create 改行间取（改写清单②）
    workplaceAt: (get) => (rootPath: string) => {
        const conn = get("conn");
        // smart 规则装配统一走 SmartSortRuleService.listCompiledRules（core/C-2），
        // 与管理页/CLI 同源，消除工厂内联「listOrdered→filter→compile」平行实现。
        const smartSortRuleService = get("smartSortRule");
        return new DefaultWorkplaceService(new WorkplaceManager({
            conn,
            rootPath,
            vfs: new SqliteVfsEntryRepository(conn),
            workplace: new SqliteWorkplaceRepository(conn),
            // 懒加载 smart 规则 provider：仅当存在 sortField='smart' 的
            // 目录规则时才被调用（查表 + 编译，启用过滤由 service 承担）；三端
            // runtime 均经本工厂构造，零逐端接线。
            smartRules: () => smartSortRuleService.listCompiledRules(),
            // 原始行 provider（L1 签名采样，core/B-3）：仅查表不编译，同一 repo 类
            // （每次新建实例、共享同一 conn）。
            smartRuleRows: () => new SqliteSmartSortRuleRepository(conn).listOrdered(),
        }));
    },

    // 来自 createPromptUsage（api/factory/tokenizer/create-prompt-usage-service.ts）
    // 本行零依赖，0 参函数可赋 RegistryRow 单行签名（引擎按 row(accessor) 调用）——同手机端 fileHistoryRepo 代理行先例。
    promptUsage: () => new DefaultPromptUsageService(),

    // 来自 mountPromptOrchestration（api/factory/tokenizer/mount-prompt-orchestration.ts）：
    // 行体执行挂载并返回 {mounted: true}，缓存保证一代只挂一次（桌面取、手机不取）。
    // 宿主切片六项全改行间取（改写清单③）：deps.state → get('state')、deps.agentRegistry →
    // get('agentRegistry')、deps.sessions → get('sessions')、deps.messages → get('messages')、
    // deps.preferences → get('preferences')、deps.providerModels → get('providerModels')，首行
    // const { conn } = deps → get('conn')；agentRun / mountSessionDeps 里的包装闭包形态保持原样，
    // 只换真源；体内互调 SmartSortRuleServiceFactory.create / createSessionKkvService /
    // createTreeService 改行间取（改写清单②）。
    // nm-style: keep-public — 桌面组装根唯一取行位 get('promptOrchestration')（create-desktop-runtime.ts；spec §两端组装根点名「这一行不填契约也没有行体消费它」，漏取要到运行期才红）；行体零消费 + 按名计数不可见。
    promptOrchestration: (get) => {
        const conn = get("conn");
        // smart 规则装配与 WorkplaceServiceFactory.create 同一表达式（§5.4）。
        const smartSortRuleService = get("smartSortRule");
        const sessionKkv = get("sessionKkv");
        const savedModels = new SqliteSavedModelRepository(conn);
        // nm-style: keep-public — promptOrchestration 行体局部读口：skillsAt 与 SessionPromptInputManager 的 vfs 装配位消费（行体内两处），按名计数归因不到行体局部（工具 prod 0c/0r）。
        const treeVfsAt = get("vfs");
        // 技能读口（skillAttach hydrate / effectiveSkills 预算；SkillsServiceFactory
        // 同款内联构造，preview 需要 SkillsManager 本体而非门面）。
        // nm-style: keep-public — promptOrchestration 行体局部读口：SessionPromptInputManager / PromptPreviewManager 的 skills 装配位消费（行体内两处），按名计数归因不到行体局部（工具 prod 0c/0r）。
        const skillsAt = () => new SkillsManager({ conn, vfs: treeVfsAt() });
        const agentRun = {
            state: get("state"),
            agentRegistry: get("agentRegistry"),
            sessions: { getSessionAgentConfig: (id: string) => get("sessions").getSessionAgentConfig(id) },
        };
        // 目录规则组装通道（R7 workplace 段）：按 create-workplace-service 同一装配式
        // 内部直构管理器（门面没有 listDirRules，组装链依赖完整端口面）。
        const workplaceAt = (rootPath: string) => new WorkplaceManager({
            conn,
            rootPath,
            vfs: new SqliteVfsEntryRepository(conn),
            workplace: new SqliteWorkplaceRepository(conn),
            smartRules: () => smartSortRuleService.listCompiledRules(),
            smartRuleRows: () => new SqliteSmartSortRuleRepository(conn).listOrdered(),
        });
        const sessionPromptInput = new SessionPromptInputManager({
            agentRun,
            messages: { listBySession: (sessionId, options, hooks) => get("messages").listBySession(sessionId, options, hooks) },
            sessionKkv,
            vfs: treeVfsAt,
            workplaceAt,
            skills: skillsAt,
        });
        const preview = new PromptPreviewManager({
            agentRun,
            sessionPromptInput,
            skills: skillsAt,
            preferences: { getThinkingContextEnabled: () => get("preferences").getThinkingContextEnabled() },
            savedModels,
            providers: new SqliteProviderRepository(conn),
        });
        PromptService.mountOrchestration({ preview, sessionPromptInput });
        PromptTokenUsage.mountSessionDeps({
            // build 闭包到 manager 本体（而非 PromptService 壳）：shouldBail 判据要
            // 透传进 build 分段弃权检查点，壳签名只收 scope 装不下。
            sessionPromptInput: { build: (scope, definition, options) => sessionPromptInput.build(scope, definition, options) },
            sessions: { getSessionAgentConfig: (id) => get("sessions").getSessionAgentConfig(id) },
            providerModels: {
                getTokenCounterMode: (savedModelId) => get("providerModels").getTokenCounterMode(savedModelId),
                getContextWindow: (savedModelId) => get("providerModels").getContextWindow(savedModelId),
            },
            savedModels,
            sessionKkv,
            messages: { listBySession: (sessionId) => get("messages").listBySession(sessionId) },
            workspaceModel: { getCurrentModelId: () => get("state").getCurrentModelId() },
        });
        return { mounted: true };
    },

    // 来自 SkspFactory.createCompositeSecretStore / createEnvSecretStore（internal/domain/manager/sksp/sksp-factory.manager.ts）：
    // 闭包对象已补成类 CompositeSecretStore（拍板⑥），行体按有无 skspEnv 条目选用（桌面按
    // NM_SKSP_DISABLE_ENV 开关装、安卓恒不装——两端启动各造一次的现状不变）
    secretStore: (get) => {
        const db = get("skspDb");
        const env = optionalEntry(get, "skspEnv");
        return new CompositeSecretStore(env ? { db, env } : { db });
    },
};
