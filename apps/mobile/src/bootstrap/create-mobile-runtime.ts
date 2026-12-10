/**
 * Mobile runtime: RN SQLite + SKSP Android + full Core service wiring.
 *
 * @module bootstrap/create-mobile-runtime
 */

import {SimpleEventBus} from '@novel-master/core/common';
import {AgentServiceFactory, ChatServiceFactory, CompactionFactory, createKkvService, createMcpRuntime, createPersistentPreferences, MessageCheckpointFactory, PersistentStateFactory, ProviderServiceFactory, SessionFsServiceFactory, SkillsServiceFactory, SmartSortRuleServiceFactory, WorkplaceServiceFactory} from '@novel-master/core/factory';
import {TokenizerFamilyRegistry} from '@novel-master/core/driver/nmtp';
import {CloudSyncServiceFactory} from '@novel-master/core/service/cloud-sync';
import {SearchConfigFactory} from '@novel-master/core/factory';
import {VfsRuntimeFactory} from '@novel-master/core/factory';
import {VfsRoots} from '@novel-master/core/model/vfs';
import {SkspFactory} from '@novel-master/core/factory';
import {SkspRegistry} from '@novel-master/core/driver/sksp';
import {CloudSyncPlatformIo} from '@/lib/service/cloud-sync/impl/cloud-sync-platform-io';
import {NativeModules} from 'react-native';
import type {LlmSseNativeModule} from '@novel-master/llm-sse-native/native';
import {MobileDb} from '@/lib/infra/db/connection';
import {Result, AppError} from '@novel-master/core/common';
import {MobileSksp} from '@/lib/utils/mobile-sksp';
import {LlmFetchSetup} from '@/lib/utils/setup-llm-fetch';
import {McpRequestAdapter} from '@/lib/logic/mcp/mcp-request-adapter';
import {rollbackTimingLog} from '@/lib/utils/run-timing';
import {YieldQuantum} from '@/lib/utils/yield-quantum';
import type {MobileRuntimeCore} from '@/lib/manager/runtime.port';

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
   * bootstrap/app-entry 装配（见 runtime.port 字段注释），构造时经 core 的
   * createSessionRunStateService({conn}) 注入 run 状态持久层（自动 kick 重启水合）。
   *
   * 存储与登记表不再交应用持有（service-rules §4.2，裁决②）：abort/agent abort
   * 登记表与泛化 stream registry 随编排下沉进核心、由核心组合工厂内部构造；
   * 复合密钥库与 tokenizer 家族只作工厂实参（Sksp 接缝 + 连接装配期 mount），
   * 不再以契约字段形态存放。
   *
   * 失败通道（错误通道迁移四期）：装配期的已知失败（偏好读取）沿 `Result.err`
   * 接力给 bootstrap；连接/驱动等平台异常仍走 reject（bootstrap catch 统一收口）。
   */
    // nm-style: keep-public — 100 行 runtime 装配 IO 管线（DB 连接 + 20+ core 服务接线 + MCP 组合工厂接入 + fetch 装配调度）；模块即装配层，内联会把管线塞进 React provider
    create: async (): Promise<Result<MobileRuntimeCore, AppError>> => {
        const conn = await MobileDb.getMobileConnection();

        const state = PersistentStateFactory.create({conn});
        const kkv = createKkvService({conn});
        const preferences = createPersistentPreferences({conn});

        const smartSortRule = SmartSortRuleServiceFactory.create({conn});
        const agentRegistry = AgentServiceFactory.createRegistry({conn, state});

        const secretStore = SkspFactory.createCompositeSecretStore({
            db: SkspRegistry.resolve(MobileSksp.driverName()).createStore(conn),
        });
        const providerBundle = ProviderServiceFactory.create({conn, secretStore});
        // search 配置依赖 kkv + secretStore，在两者之后装配（工厂返回 SearchConfigService 服务接口）。
        const searchConfig = SearchConfigFactory.createStore({kkv, secretStore});

        // MCP 组合工厂接入（service-rules §4.2 / R13）：配置镜像与连接管理器、OAuth
        // 在核心内部一次装配，镜像首读 prime（读失败空镜像降级继续，红线 R2）。
        // 请求适配 = 原生 request（整调用 callTimeout 由工厂按各 server 的 timeoutMs
        // 选建；iOS / Jest 原生未注册时 adapter 内部回落 fetch）。
        const nativeLlmModule = NativeModules.LlmSseNative as LlmSseNativeModule | undefined;
        const nativeRequest = nativeLlmModule != null && typeof nativeLlmModule.request === 'function' ? nativeLlmModule.request.bind(nativeLlmModule) : null;
        const nativeRequestAbort = nativeLlmModule != null && typeof nativeLlmModule.requestAbort === 'function' ? nativeLlmModule.requestAbort.bind(nativeLlmModule) : null;
        const mcpConfig = createMcpRuntime({
            kkv,
            secretStore,
            requestFnFor: timeoutMs => McpRequestAdapter.create({request: nativeRequest, ...(nativeRequestAbort == null ? {} : {requestAbort: nativeRequestAbort}), timeoutMs}),
        });
        await mcpConfig.configService.prime();

        // 云同步装配缝（R12）：核心服务（探针/存储工厂经平台 IO 端口注入）+ pull/push
        // 用的 SK 闭包组装口，存 runtime 契约字段 cloudSyncSeams；压缩两服务（R21/裁决 F）
        // 同批按 conn 组装（tokenCounters / providerModels 作工厂实参，裁决②）。
        const cloudSyncIo = CloudSyncPlatformIo.createCloudSyncStorageIo({secretStore});
        const cloudSyncSeams = {
            service: CloudSyncServiceFactory.create({kkv, secretStore, createStorage: cloudSyncIo.createStorageFromConfig, probeStorage: CloudSyncPlatformIo.probeCloudSyncStorage}),
            createStorage: cloudSyncIo.createStorage,
        };
        const compactionRun = CompactionFactory.createRunService({conn, tokenCounters: TokenizerFamilyRegistry, providerModels: providerBundle.providerModels});
        const compactionConditions = CompactionFactory.createConditionsStore({conn, tokenCounters: TokenizerFamilyRegistry, providerModels: providerBundle.providerModels});

        const eventBus = new SimpleEventBus();

        // 列表行解析让步（rollback-large-jank Step 2）：mobile 两处装配缝（runtime
        // .messages 链 + 回滚 plan 拉取链）共用 16ms 量子让步——大结果集的
        // content_json JSON.parse 按片执行，JS 线程不再被单次全量解析独占。
        const messageParseYield = YieldQuantum.create(16);
        const chat = ChatServiceFactory.createBundle({conn, sessionDeps: {state, agentRegistry}, yieldFn: messageParseYield});
        const {projects, sessions, messages, usageStats} = chat;

        const messageTranscriptEffects = ChatServiceFactory.createMessageTranscriptEffects({conn});
        const {userVfsTurn} = ChatServiceFactory.createUserVfsTurnBundle({conn});
        // §一表 31：统一 tool turn 旗标快照经服务成员写入（旗标单例只经该服务触达）；
        // 读偏好失败沿 Result 短路（与桌面装配的已知失败通道一致）。
        const flagRefreshed = await userVfsTurn.refreshUnifiedToolTurnFlag();
        if (!flagRefreshed.ok) return Result.err(flagRefreshed.error);

        setTimeout(() => {
            LlmFetchSetup.ensureConfigured();
        }, 0);

        // 工作区服务绑定：底层入口收任意根（rootPath 合法来源见 runtime.port 纪律注释）；
        // forProject / forSession 按业务编号经核心层 VfsRoots 取根（「编号 ↔ 路径」单源）。
        const workplace = Object.assign((rootPath: string) => WorkplaceServiceFactory.create({conn, rootPath}), {
            /** nm-style: keep-public — 与 forSession 成对的端口契约（项目级调用方接入 own use 时即消费）。 */
            forProject: (projectId: string) => WorkplaceServiceFactory.create({conn, rootPath: VfsRoots.projectWorkplace(projectId)}),
            forSession: (projectId: string, sessionId: string) => WorkplaceServiceFactory.create({conn, rootPath: VfsRoots.sessionWorkplace(projectId, sessionId)}),
        });

        return Result.ok({
            conn,
            state,
            preferences,
            eventBus,
            agentRegistry,
            searchConfig,
            mcpConfig,
            projects,
            sessions,
            messages,
            usageStats,
            messageTranscriptEffects,
            sessionFs: SessionFsServiceFactory.create({conn}, {
                yieldFn: messageParseYield,
                ...(typeof __DEV__ !== 'undefined' && __DEV__ ? {probe: MobileRuntimeFactory.mobileRollbackProbe} : {}),
            }),
            messageCheckpoint: MessageCheckpointFactory.create({conn}),
            // 单树服务（统一路径模型）：revision 装饰层带版本链（写路径发号、删除
            // 发墓碑），与 desktop runtime 同款装配。
            vfs: () => VfsRuntimeFactory.createTreeService({conn}),
            vfsIo: () => VfsRuntimeFactory.createIoService({conn}),
            workplace,
            skills: () => SkillsServiceFactory.create({conn}),
            providers: providerBundle.providers,
            providerModels: providerBundle.providerModels,
            modelRequests: providerBundle.modelRequests,
            smartSortRule,
            userVfsTurn,
            // 云同步装配缝（R12）与压缩两服务（R21/裁决 F）：registry 的 cloudSyncRepo/
            // compactionRepo/compactionConditionsRepo 行触点。
            cloudSyncSeams,
            compactionRun,
            compactionConditions,
        });
    },
} as const;
