/**
 * Mobile runtime: RN SQLite + SKSP Android + full Core service wiring.
 *
 * @module bootstrap/create-mobile-runtime
 */

import {ABORT_KEY, AbortRegistryFactory, AbortScopeFactory} from '@novel-master/core/abort';
import {AgentServiceFactory, type AgentAbortRegistry} from '@novel-master/core/agent';
import {CompactionFactory, type CompactionConditionEvaluator, type CompactionConditionsStore} from '@novel-master/core/compaction';
import {SimpleEventBus} from '@novel-master/core/events';
import {ChatServiceFactory} from '@novel-master/core/chat';
import {createPersistentPreferences, PersistentStateFactory, SearchConfig} from '@novel-master/core';
import {userVfsUnifiedToolTurnFlag} from '@novel-master/core/feature-flags';
import {TokenizerFamilyRegistry} from '@novel-master/core/nmtp';
import {ProviderServiceFactory, type ProviderModelService} from '@novel-master/core/provider';
import {SmartSortRuleServiceFactory} from '@novel-master/core/smart-sort-rule';
import {MessageCheckpointFactory} from '@novel-master/core/message-checkpoint';
import {SessionFsServiceFactory} from '@novel-master/core/session-fs';
import {RevisionAwareVfsService, DefaultVfsService, DefaultVfsIoService, SqliteVfsEntryRepository, VfsRoots} from '@novel-master/core/vfs';
import {WorkplaceServiceFactory} from '@novel-master/core/workplace';
import {createKkvService} from '@novel-master/core/kkv';
import {SessionKkvServiceFactory} from '@novel-master/core/session-kkv';
import {SkillsServiceFactory} from '@novel-master/core/skills';
import {SkspFactory, SkspRegistry} from '@novel-master/core/sksp';
import {NativeModules} from 'react-native';
import type {LlmSseNativeModule} from '@novel-master/llm-sse-native/native';
import {MobileDb} from '@/lib/infra/db/connection';
import {Result, AppError} from '@novel-master/core/errors';
import {MobileSksp} from './mobile-sksp';
import {LlmFetchSetup} from './setup-llm-fetch';
import {McpRuntimeFactory} from './mcp-slice';
import {McpRequestAdapter} from '@/lib/service/mcp/mcp-request-adapter';
import {rollbackTimingLog} from '@/lib/platform/run-timing';
import {YieldQuantum} from '@/lib/platform/yield-quantum';
import type {MobileRuntimeCore} from '@/lib/manager/runtime.port';

/** lazy evaluator 单槽：首调创建并写回，后续复用（惰性初始化 memo）。 */
type LazyEvaluatorSlot = {evaluator?: CompactionConditionEvaluator};

/** 惰性取 compaction 条件求值器：槽内未建时经 CompactionFactory 创建并回写。 */
function getOrCreateEvaluator(slot: LazyEvaluatorSlot, conditionsStore: CompactionConditionsStore, tokenCounters: typeof TokenizerFamilyRegistry, providerModels: ProviderModelService): CompactionConditionEvaluator {
    if (slot.evaluator == null) {
        slot.evaluator = CompactionFactory.createEvaluator({conditionsStore, tokenCounters, providerModels});
    }
    return slot.evaluator;
}

export const MobileRuntimeFactory = {
    /**
   * 回滚链分段打点探针（rollback-large-jank Step 1）：__DEV__ 下把 core 各
   * 子步（plan 拉取/事务子步）转投回滚时间轴；生产（__DEV__=false）与
   * desktop/cli（不注入）恒 no-op。detail 拼进单行 label 便于 logcat 过滤。
   */
    mobileRollbackProbe: (label: string, detail?: Record<string, number | string>): void => {
        let detailText = '';
        if (detail != null) {
            const entries = Object.entries(detail).map(([key, value]) => `${key}=${value}`);
            detailText = ` (${entries.join(' ')})`;
        }
        rollbackTimingLog(`${label}${detailText}`);
    },

    /**
   * Opens the app DB once and returns service handles aligned with CLI runtime.
   *
   * 返回 MobileRuntimeCore（不含 sessionStreamUnitManager）——该字段由
   * NovelMasterProvider bootstrap 装配（见 runtime/types.ts 字段注释），
   * 构造时经 core 的 createSessionRunStateService(conn) 注入 run 状态
   * 持久层（自动 kick 重启水合）。
   *
   * 失败通道（错误通道迁移四期）：装配期的已知失败（偏好读取）沿 `Result.err`
   * 接力给 bootstrap；连接/驱动等平台异常仍走 reject（bootstrap catch 统一收口）。
   */
    // nm-style: keep-public — 115 行 runtime 装配 IO 管线（DB 连接 + 20+ core 服务接线 + lazy evaluator + fetch 装配调度）；模块即装配层，内联会把管线塞进 React provider
    create: async (): Promise<Result<MobileRuntimeCore, AppError>> => {
        const conn = await MobileDb.getMobileConnection();

        const state = PersistentStateFactory.create(conn);
        const kkv = createKkvService(conn);
        const preferences = createPersistentPreferences(conn);
        const unifiedTurnPref = await preferences.getUserVfsUnifiedToolTurn();
        if (!unifiedTurnPref.ok) return Result.err(unifiedTurnPref.error);
        userVfsUnifiedToolTurnFlag.refresh(unifiedTurnPref.value);

        const smartSortRule = SmartSortRuleServiceFactory.create(conn);
        const agentRegistry = AgentServiceFactory.createRegistry(conn, state);
        const abortRegistry = AbortRegistryFactory.create();
        // Agent 门面：把 core 的 `(sessionId, AbortController)` 契约适配到泛化 registry
        // 的 `agent:` 命名空间。scope 经 `AbortScopeFactory.fromController` 取——与 run 根 scope 共用
        // 同一 WeakMap memoize 实例，不另建缓存 Map（spec §二）。
        const agentAbortRegistry: AgentAbortRegistry = {
            register: (sessionId, controller) => abortRegistry.register(ABORT_KEY.agent(sessionId), AbortScopeFactory.fromController(controller)),
            tryRegister: (sessionId, controller) => abortRegistry.tryRegister(ABORT_KEY.agent(sessionId), AbortScopeFactory.fromController(controller)),
            abort: sessionId => abortRegistry.abort(ABORT_KEY.agent(sessionId)),
            unregister: (sessionId, controller) => abortRegistry.unregister(ABORT_KEY.agent(sessionId), AbortScopeFactory.fromController(controller)),
            has: sessionId => abortRegistry.has(ABORT_KEY.agent(sessionId)),
        };
        const streamRegistry = AgentServiceFactory.createStreamRegistry();

        const secretStore = SkspFactory.createCompositeSecretStore({
            db: SkspRegistry.resolve(MobileSksp.driverName()).createStore(conn),
        });
        const providerBundle = ProviderServiceFactory.create(conn, secretStore);
        // 家族注册中心单例：rn 驱动已在连接装配时（MobileDb.getMobileConnection →
        // TokenizerRnRegister.register）mount 七家族工厂 + driverName + 取消能力槽，
        // runtime 直接暴露该单例（tokenizer-convergence：估算默认注册中心退役）。
        const tokenCounters = TokenizerFamilyRegistry;
        // search 配置依赖 kkv + secretStore，在两者之后装配。
        const searchConfig = SearchConfig.createStore({kkv, secretStore});

        // MCP 接入切片（spec mcp-support Step 13/14）：请求适配 = 原生 request（整调用
        // callTimeout 由工厂按各 server 的 timeoutMs 选建；iOS / Jest 原生未注册时
        // adapter 内部回落 fetch），配置镜像 + 连接管理器 + OAuth 同厂装配。
        const nativeLlmModule = NativeModules.LlmSseNative as LlmSseNativeModule | undefined;
        const nativeRequest = nativeLlmModule != null && typeof nativeLlmModule.request === 'function' ? nativeLlmModule.request.bind(nativeLlmModule) : null;
        const nativeRequestAbort = nativeLlmModule != null && typeof nativeLlmModule.requestAbort === 'function' ? nativeLlmModule.requestAbort.bind(nativeLlmModule) : null;
        const mcp = await McpRuntimeFactory.create({
            kkv,
            secretStore,
            requestFnFor: timeoutMs => McpRequestAdapter.create({request: nativeRequest, ...(nativeRequestAbort == null ? {} : {requestAbort: nativeRequestAbort}), timeoutMs}),
        });

        const eventBus = new SimpleEventBus();
        const compactionConditions = CompactionFactory.createConditionsStore(conn);

        // 列表行解析让步（rollback-large-jank Step 2）：mobile 两处装配缝（runtime
        // .messages 链 + 回滚 plan 拉取链）共用 16ms 量子让步——大结果集的
        // content_json JSON.parse 按片执行，JS 线程不再被单次全量解析独占。
        const messageParseYield = YieldQuantum.create(16);
        const chatDeps = {state, agentRegistry};
        const chatOptions = {yieldFn: messageParseYield};
        const chat = ChatServiceFactory.createBundle(conn, chatDeps, chatOptions);
        const {projects, sessions, messages, usageStats} = chat;

        const messageTranscriptEffects = ChatServiceFactory.createMessageTranscriptEffects(conn);
        const sessionKkv = SessionKkvServiceFactory.create(conn);
        const {userVfsTurn} = ChatServiceFactory.createUserVfsTurnBundle(conn);

        const evaluatorSlot: LazyEvaluatorSlot = {};
        const lazyCompactionConditionEvaluator: CompactionConditionEvaluator = {
            shouldRequestCompaction(session, evaluation) {
                return getOrCreateEvaluator(evaluatorSlot, compactionConditions, tokenCounters, providerBundle.providerModels).shouldRequestCompaction(session, evaluation);
            },
            getHideStartDepth() {
                return getOrCreateEvaluator(evaluatorSlot, compactionConditions, tokenCounters, providerBundle.providerModels).getHideStartDepth();
            },
        };

        setTimeout(() => {
            LlmFetchSetup.ensureConfigured();
        }, 0);

        // 工作区服务绑定：底层入口收任意根（rootPath 合法来源见 runtime.port 纪律注释）；
        // forProject / forSession 按业务编号经核心层 VfsRoots 取根（「编号 ↔ 路径」单源）。
        const workplace = Object.assign((rootPath: string) => WorkplaceServiceFactory.create(conn, rootPath), {
            /** nm-style: keep-public — 与 forSession 成对的端口契约（项目级调用方接入 own use 时即消费）。 */
            forProject: (projectId: string) => WorkplaceServiceFactory.create(conn, VfsRoots.projectWorkplace(projectId)),
            forSession: (projectId: string, sessionId: string) => WorkplaceServiceFactory.create(conn, VfsRoots.sessionWorkplace(projectId, sessionId)),
        });

        return Result.ok({
            conn,
            state,
            preferences,
            kkv,
            eventBus,
            compactionConditions,
            compactionConditionEvaluator: lazyCompactionConditionEvaluator,
            agentRegistry,
            abortRegistry,
            agentAbortRegistry,
            streamRegistry,
            searchConfig,
            mcp,
            tokenCounters,
            projects,
            sessions,
            messages,
            usageStats,
            messageTranscriptEffects,
            sessionFs: SessionFsServiceFactory.create(conn, {
                yieldFn: messageParseYield,
                ...(typeof __DEV__ !== 'undefined' && __DEV__ ? {probe: MobileRuntimeFactory.mobileRollbackProbe} : {}),
            }),
            messageCheckpoint: MessageCheckpointFactory.create(conn),
            sessionKkv,
            // 单树服务（统一路径模型）：revision 装饰层带版本链（写路径发号、删除
            // 发墓碑），与 desktop runtime 同款装配。
            vfs: () => new RevisionAwareVfsService(conn, new DefaultVfsService(new SqliteVfsEntryRepository(conn))),
            vfsIo: () => new DefaultVfsIoService(conn, new SqliteVfsEntryRepository(conn), {sessionKkv}),
            workplace,
            skills: () => SkillsServiceFactory.create(conn),
            secretStore,
            providers: providerBundle.providers,
            providerModels: providerBundle.providerModels,
            savedModelRepo: providerBundle.savedModelRepo,
            providerRepo: providerBundle.providerRepo,
            modelRequests: providerBundle.modelRequests,
            smartSortRule,
            userVfsTurn,
        });
    },
} as const;
