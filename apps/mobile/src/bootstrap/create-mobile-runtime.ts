/**
 * Mobile runtime: RN SQLite + SKSP Android + full Core service wiring.
 *
 * @module bootstrap/create-mobile-runtime
 */

import {SimpleEventBus, Result, AppError} from '@novel-master/core/common';
import {CoreServices} from '@novel-master/core/registry';
import {SkspRegistry} from '@novel-master/core/driver/sksp';
import {VfsRoots} from '@novel-master/core/model/vfs';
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
   * CoreServices.get('sessionRunState') 注入 run 状态持久层（自动 kick 重启水合）。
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
        // secretStore/streamRegistry）；sessionFsOptions 生产装 {yieldFn}，开发版
        // 再加回滚探针（与原 SessionFsServiceFactory options 逐字等价）。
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
            sessionFsOptions: {yieldFn: messageParseYield, ...(typeof __DEV__ !== 'undefined' && __DEV__ ? {probe: MobileRuntimeFactory.mobileRollbackProbe} : {})},
        });

        // 家族计数器注册（对象装配：驱动包不再持模块单例，registry 经常驻行
        // tokenizerFamilyRegistry 注入 mount；行跨 install 换代保留，runtime 重建
        // 时重复 mount 幂等——mount 是字段级覆盖）。
        TokenizerRnRegister.register(CoreServices.get('tokenizerFamilyRegistry'));

        // MCP 接缝行（service-rules §4.2 / R13）：配置镜像与连接管理器、OAuth
        // 在核心行表内部一次装配，镜像首读 prime（读失败空镜像降级继续，红线 R2）。
        const mcpConfig = CoreServices.get('mcp');
        await mcpConfig.configService.prime();

        // 云同步装配缝（R12）：核心服务经核心行 cloudSync 取（CloudSyncServiceFactory 随
        // 「不许工厂函数造对象」退役，kkv / secretStore / 探针改行内取值属性自取）；平台
        // IO 的存储工厂与探针两口经 cloudSyncStorage 条目交给该行（条目在 install 后
        // register 补登——两函数本身不依赖 secretStore 实例，但造 IO 要本代 secretStore，
        // 只能在 install 之后）；pull/push 用的 SK 闭包组装口存 runtime 契约字段 cloudSyncSeams。
        const secretStore = CoreServices.get('secretStore');
        const cloudSyncIo = CloudSyncPlatformIo.createCloudSyncStorageIo({secretStore});
        CoreServices.register('cloudSyncStorage', {createStorage: cloudSyncIo.createStorageFromConfig, probeStorage: CloudSyncPlatformIo.probeCloudSyncStorage});
        const cloudSyncSeams = {
            service: CoreServices.get('cloudSync'),
            createStorage: cloudSyncIo.createStorage,
        };

        // chatBundle 行已拆真行（对象装配拍板⑦）：四服务一行一个，行内装配收进各实现类。
        const projects = CoreServices.get('projects');
        const sessions = CoreServices.get('sessions');
        const messages = CoreServices.get('messages');
        const usageStats = CoreServices.get('usageStats');

        const messageTranscriptEffects = CoreServices.get('messageTranscriptEffects');
        // 核心行表 userVfsTurn 行类型是服务本身（原 bundle 返回形的 {userVfsTurn} 包皮已拆）。
        const userVfsTurn = CoreServices.get('userVfsTurn');
        // §一表 31：统一 tool turn 旗标快照经服务成员写入（旗标单例只经该服务触达）；
        // 读偏好失败沿 Result 短路（与桌面装配的已知失败通道一致）。
        const flagRefreshed = await userVfsTurn.refreshUnifiedToolTurnFlag();
        if (!flagRefreshed.ok) return Result.err(flagRefreshed.error);

        setTimeout(() => {
            LlmFetchSetup.ensureConfigured();
        }, 0);

        // 工作区服务绑定：核心 workplaceAt 行缓存的是「按根现造」的函数（行体来自
        // WorkplaceServiceFactory.create，每次调用现造服务）；forProject / forSession
        // 按业务编号经核心层 VfsRoots 取根（「编号 ↔ 路径」单源，rootPath 合法来源
        // 见 runtime.port 纪律注释）。
        const workplace = Object.assign(CoreServices.get('workplaceAt'), {
            /** nm-style: keep-public — 与 forSession 成对的端口契约（项目级调用方接入 own use 时即消费）。 */
            forProject: (projectId: string) => CoreServices.get('workplaceAt')(VfsRoots.projectWorkplace(projectId)),
            forSession: (projectId: string, sessionId: string) => CoreServices.get('workplaceAt')(VfsRoots.sessionWorkplace(projectId, sessionId)),
        });

        return Result.ok({
            conn,
            state: CoreServices.get('state'),
            preferences: CoreServices.get('preferences'),
            eventBus,
            agentRegistry: CoreServices.get('agentRegistry'),
            searchConfig: CoreServices.get('searchConfig'),
            mcpConfig,
            projects,
            sessions,
            messages,
            usageStats,
            messageTranscriptEffects,
            sessionFs: CoreServices.get('sessionFs'),
            messageCheckpoint: CoreServices.get('messageCheckpoint'),
            // 单树服务（统一路径模型）：revision 装饰层带版本链（写路径发号、删除
            // 发墓碑），与 desktop runtime 同款装配。vfs 是登记函数行，取到的是「造的
            // 函数」本体，每次调用现造（原箭头函数每次现造的语义不变）。
            vfs: CoreServices.get('vfs'),
            vfsIo: CoreServices.get('vfsIo'),
            workplace,
            skills: () => CoreServices.get('skills'),
            providers: CoreServices.get('providers'),
            providerModels: CoreServices.get('providerModels'),
            modelRequests: CoreServices.get('modelRequests'),
            smartSortRule: CoreServices.get('smartSortRule'),
            userVfsTurn,
            // 云同步装配缝（R12）与压缩两服务（R21/裁决 F）：registry 的 cloudSyncRepo/
            // compactionRepo/compactionConditionsRepo 行触点。
            cloudSyncSeams,
            compactionRun: CoreServices.get('compactionRun'),
            compactionConditions: CoreServices.get('compactionConditions'),
            // 核心行表新增公开行透传（字段名 = 行名，对象装配）：界面层经手机端登记表
            // Services.get 同名条目取（见 runtime.port 字段注释；三行都是常驻行）。
            chatParts: CoreServices.get('chatParts'),
            vfsParts: CoreServices.get('vfsParts'),
            workplaceOps: CoreServices.get('workplaceOps'),
        });
    },
} as const;
