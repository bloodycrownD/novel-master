/**
 * Mobile runtime: RN SQLite + SKSP Android + full Core service wiring.
 *
 * @module bootstrap/create-mobile-runtime
 */

import {SimpleEventBus, Result, AppError} from '@novel-master/core/common';
import {CoreServices} from '@novel-master/core/registry';
import {SkspRegistry} from '@novel-master/core/driver/sksp';
import {TokenizerRegistry} from '@novel-master/core/driver/nmtp';
import {ObjectStorageRegistry} from '@novel-master/core/driver/cloud-sync';
import {TokenizerRnRegister} from '@novel-master/tokenizer-driver-rn/native';
import {CloudSyncPlatformIo} from '@/lib/service/cloud-sync/impl/cloud-sync-platform-io';
import {NativeModules} from 'react-native';
import type {LlmSseNativeModule} from '@novel-master/llm-sse-native/native';
import {MobileDb} from '@/lib/infra/db/connection';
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
   * bootstrap/app-entry 装配（见 runtime.port 字段注释），构造时经核心包行表
   * CoreServices.get('sessionRunStateService') 注入 run 状态持久层（自动 kick 重启水合）。
   *
   * 存储与登记表不再交应用持有（service-rules §4.2，裁决②）：abort/agent abort
   * 登记表与泛化 stream registry 随编排下沉进核心、由核心行表内部构造；
   * 复合密钥库与 tokenizer 家族随条目装入核心包登记表（di 方案），不再以契约
   * 字段形态存放。
   *
   * 失败通道（错误通道迁移四期）：装配期的已知失败（偏好读取）沿 `Result.err`
   * 接力给 bootstrap；连接/驱动等平台异常仍走 reject（bootstrap catch 统一收口）。
   */
    // nm-style: keep-public — 100 行 runtime 装配 IO 管线（DB 连接 + 20+ core 服务接线 + MCP 组合工厂接入 + fetch 装配调度）；模块即装配层，内联会把管线塞进 React provider
    create: async (): Promise<Result<MobileRuntimeCore, AppError>> => {
        const conn = await MobileDb.getMobileConnection();

        // 列表行解析让步（rollback-large-jank Step 2）：mobile 两处装配缝（runtime
        // .messages 链 + 回滚 plan 拉取链）共用 16ms 量子让步——大结果集的
        // content_json JSON.parse 按片执行，JS 线程不再被单次全量解析独占。
        const messageParseYield = YieldQuantum.create(16);

        const eventBus = new SimpleEventBus();

        // 核心包登记表条目装配（di 方案）：本代全部核心产物改从 CoreServices.get(行名)
        // 取，行在 get 时才造、造过缓存，install 整体替换条目并清行缓存（换代通道）。
        // 手机不装 skspEnv / agentTurnExtras（密钥库无环境源、turn 不注入
        // secretStore/streamRegistry）；sessionFsOptions 只在开发版装回滚探针
        // （片间让步是运行时能力，由顶层 yieldFn 条目承载，不再进 sessionFsOptions）。
        const nativeLlmModule = NativeModules.LlmSseNative as LlmSseNativeModule | undefined;
        const nativeRequest = nativeLlmModule != null && typeof nativeLlmModule.request === 'function' ? nativeLlmModule.request.bind(nativeLlmModule) : null;
        const nativeRequestAbort = nativeLlmModule != null && typeof nativeLlmModule.requestAbort === 'function' ? nativeLlmModule.requestAbort.bind(nativeLlmModule) : null;
        CoreServices.install({
            conn,
            eventBus,
            // MCP 单请求预算 → 请求函数（整调用 callTimeout 由核心 mcp 行按各 server
            // 的 timeoutMs 选建；iOS / Jest 原生未注册时 adapter 内部回落 fetch）。
            requestFnFor: timeoutMs => McpRequestAdapter.create({request: nativeRequest, ...(nativeRequestAbort == null ? {} : {requestAbort: nativeRequestAbort}), timeoutMs}),
            yieldFn: messageParseYield,
            skspDb: SkspRegistry.resolve(MobileSksp.driverName()).createStore(conn),
            sessionFsOptions: typeof __DEV__ !== 'undefined' && __DEV__ ? {probe: MobileRuntimeFactory.mobileRollbackProbe} : {},
        });

        // 家族计数器注册（驱动系统 A.3：登记行 tokenizerFamilyRegistry 退役，mount
        // 目标改 TokenizerRegistry 驱动登记表常量；常量住模块级状态，runtime 重建
        // 时重复 mount 幂等——mount 是字段级覆盖）。
        TokenizerRnRegister.register(TokenizerRegistry, {promptUsage: CoreServices.get('promptUsageService')});

        // MCP 接缝行（service-rules §4.2 / R13）：配置镜像与连接管理器、OAuth
        // 在核心行表内部一次装配，镜像首读 prime（读失败空镜像降级继续，红线 R2）。
        const mcpConfig = CoreServices.get('mcpRuntime');
        await mcpConfig.configService.prime();

        // 云同步装配缝（R12）：核心服务经核心行 cloudSync 取（CloudSyncServiceFactory 随
        // 「不许工厂函数造对象」退役，kkv / secretStore / 探针改行内取值属性自取）；平台
        // IO 的存储工厂与探针两口经 ObjectStorageRegistry 驱动登记表交给该行（登记在
        // install 后补——两函数本身不依赖 secretStore 实例，但造 IO 要本代 secretStore，
        // 只能在 install 之后）；pull/push 用的 SK 闭包组装口存 runtime 契约字段 cloudSyncSeams。
        const secretStore = CoreServices.get('compositeSecretStore');
        const cloudSyncIo = CloudSyncPlatformIo.createCloudSyncStorageIo({secretStore});
        ObjectStorageRegistry.register({name: 's3', createStorage: cloudSyncIo.createStorageFromConfig, probeStorage: CloudSyncPlatformIo.probeCloudSyncStorage});
        const cloudSyncSeams = {
            service: CoreServices.get('cloudSyncService'),
            createStorage: cloudSyncIo.createStorage,
        };

        // chatBundle 行已拆真行（对象装配拍板⑦）：四服务一行一个，行内装配收进各实现类。
        const projects = CoreServices.get('projectService');
        const sessions = CoreServices.get('sessionRuntimeService');
        const messages = CoreServices.get('messageRuntimeService');
        const usageStats = CoreServices.get('usageStatsService');

        const messageTranscriptEffects = CoreServices.get('messageTranscriptEffectsService');
        // 核心行表 userVfsTurn 行类型是服务本身（原 bundle 返回形的 {userVfsTurn} 包皮已拆）。
        const userVfsTurn = CoreServices.get('userVfsTurnService');
        // §一表 31：统一 tool turn 旗标快照经服务成员写入（旗标单例只经该服务触达）；
        // 读偏好失败沿 Result 短路（与桌面装配的已知失败通道一致）。
        const flagRefreshed = await userVfsTurn.refreshUnifiedToolTurnFlag();
        if (!flagRefreshed.ok) return Result.err(flagRefreshed.error);

        setTimeout(() => {
            LlmFetchSetup.ensureConfigured();
        }, 0);

        // 工作区服务（核心行 workplace，无参真行）：rootPath 是每个用到它的方法的
        // 首个参数，由调用方逐方法上传（rootPath 合法来源见 runtime.port 纪律注释；
        // 「编号 ↔ 路径」单源仍是核心层 VfsRoots）。
        const workplace = CoreServices.get('workplaceService');

        return Result.ok({
            conn,
            state: CoreServices.get('persistentStateService'),
            preferences: CoreServices.get('persistentPreferences'),
            eventBus,
            agentRegistry: CoreServices.get('agentRegistryManager'),
            searchConfig: CoreServices.get('searchConfigService'),
            mcpConfig,
            projects,
            sessions,
            messages,
            usageStats,
            messageTranscriptEffects,
            sessionFs: CoreServices.get('sessionFsService'),
            messageCheckpoint: CoreServices.get('messageCheckpoint'),
            // 单树服务（统一路径模型）：revision 装饰层带版本链（写路径发号、删除
            // 发墓碑），与 desktop runtime 同款装配。vfs 是登记函数行，取到的是「造的
            // 函数」本体，每次调用现造（原箭头函数每次现造的语义不变）。
            vfs: CoreServices.get('vfs'),
            // vfsIo 行随构造参数整改拍平成缓存实例：这里包一层薄取件，runtime.vfsIo() 调用面不变（服务无内存状态，与原每次现造同语义）。
            vfsIo: () => CoreServices.get('vfsIoService'),
            workplace,
            skills: () => CoreServices.get('skillsService'),
            providers: CoreServices.get('providerService'),
            providerModels: CoreServices.get('providerModelService'),
            modelRequests: CoreServices.get('modelRequestService'),
            smartSortRule: CoreServices.get('smartSortRuleService'),
            userVfsTurn,
            // 云同步装配缝（R12）与压缩两服务（R21/裁决 F）：registry 的 cloudSyncRepository/
            // compactionRepository/compactionConditionsRepository 行触点。
            cloudSyncSeams,
            compactionRun: CoreServices.get('manualCompactionRunService'),
            compactionConditions: CoreServices.get('compactionConditionsService'),
            // 核心行表新增公开行透传（字段名 = 行名，对象装配）：界面层经手机端登记表
            // Container.get 同名条目取（见 runtime.port 字段注释；三行都是常驻行）。
            chatParts: CoreServices.get('chatPartsService'),
            vfsParts: CoreServices.get('vfsService'),
            workplaceOps: CoreServices.get('workplaceOpsService'),
        });
    },
} as const;
