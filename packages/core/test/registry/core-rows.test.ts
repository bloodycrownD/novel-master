/**
 * 核心包行表测试（di 方案 T-R5 / T-R6 / T-R7）：
 * - T-R5：rowNames() 与 CoreRows 的键集合完全一致，不多不少；
 * - T-R6：逐行构造不抛（遍历 rowNames，在装好条目与种子的测试库上）；
 *   桌面代与手机代各验一遍，两代都按两端组装根的生产形态把全部条目键装齐
 *   （桌面代多装 agentTurnExtras，手机代多装 sessionFsOptions）；缺键即「未登记」红；
 * - T-R7：同一代内两次 get 同一行返回同一对象（含文件树三个服务行；
 *   按调用现造的函数行已退役）。
 *
 * 测试直构 `new LazyRegistry<CoreSet>(coreRows, CORE_OPTIONAL_KEYS)`（与 core-services.ts 同一构造），
 * 不经 CoreServices 单例——各测试文件各自装代，互不串缓存。
 *
 * @module test/registry/core-rows
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { TdbcOpen } from "../../src/api/common/tdbc/tdbc-open.js";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { NovelMasterBootstrap } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { AssertionError } from "../../src/api/common/util/assert.js";
import { SimpleEventBus } from "../../src/api/common/events/simple-event-bus.js";
import { LazyRegistry } from "../../src/api/common/registry/lazy-registry.js";
import { CORE_OPTIONAL_KEYS, coreRows } from "../../src/api/registry/core-rows.js";
import { CoreServices } from "../../src/api/registry/core-services.js";
import { ObjectStorageRegistry } from "../../src/api/driver/cloud-sync.js";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import type { CoreEntries, CoreContainerRows, CoreRows, CoreSet } from "../../src/api/registry/core-set.port.js";
import { AgentStreamRegistryImpl } from "../../src/internal/domain/manager/agent/agent-stream-registry.manager.js";
import type { EnvSecretStoreLike } from "../../src/internal/domain/manager/sksp/sksp-factory.manager.js";
import type { SecretStore } from "../../src/api/driver/sksp.js";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";

/** 共享内存库：文件级一份，bootstrap 建全表（行的构造纯装配、不读写行）。 */
let conn: TdbcConnection;

before(async () => {
    BetterSqlite3Register.register();
    conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    await NovelMasterBootstrap.init(conn);
});

after(async () => {
    ObjectStorageRegistry.clear();
    await conn.close();
});

/** 最小可用密钥库（条目按两端装配现状给最小可用值）：进程内 Map 存储。 */
const memSecretStore = (): SecretStore => {
    const map = new Map<string, string>();
    return {
        get: async (ref) => map.get(ref) ?? null,
        set: async (ref, plain) => {
            map.set(ref, plain);
        },
        delete: async (ref) => map.delete(ref),
        has: async (ref) => map.has(ref),
    };
};

/** 环境密钥库假件（桌面生产形态：NM_SKSP_DISABLE_ENV 未开时装）。 */
const envStoreStub: EnvSecretStoreLike = { get: async () => null, has: async () => false };

/** 不做事的假件：行体构造只捕获不调用，误取即抛，不静默走空。 */
const fakeRequestFnFor = (timeoutMs: number): never => {
    throw new Error(`requestFnFor is not wired in registry tests (timeoutMs=${timeoutMs})`);
};
const fakeYieldFn = async (): Promise<void> => undefined;

/** 不做事的假件：云同步对象存储驱动（原登记表条目随驱动整改退役，改经 ObjectStorageRegistry 登记），行体构造只登记不调用，误取即抛。 */
const fakeCloudSyncStorage = {
    createStorage: (): never => {
        throw new Error("cloudSync storage is not wired in registry tests");
    },
    probeStorage: async (): Promise<never> => {
        throw new Error("cloudSync probe is not wired in registry tests");
    },
} as const;

/** 云同步对象存储驱动登记（模块级一次，after 复位）：行体与 cloudSync 服务行经 ObjectStorageRegistry.resolve() 惰性取用。 */
ObjectStorageRegistry.register({ name: "s3", createStorage: fakeCloudSyncStorage.createStorage, probeStorage: fakeCloudSyncStorage.probeStorage });

/** agentTurnExtras 的流注册表（桌面生产形态）：工厂 createAgentStreamRegistry 已随对象装配改造退役，直构同类实例。 */
const streamRegistry = (): AgentStreamRegistryImpl => new AgentStreamRegistryImpl();

/** 桌面代：生产形态装齐九个条目键——agentTurnExtras 实装、sessionFsOptions 桌面不装（undefined）、skspEnv 默认未关 → 实装假件。 */
const installDesktop = (registry: LazyRegistry<CoreSet>): void => {
    registry.install({
        conn,
        eventBus: new SimpleEventBus(),
        requestFnFor: fakeRequestFnFor,
        yieldFn: fakeYieldFn,
        skspDb: memSecretStore(),
        skspEnv: envStoreStub,
        sessionFsOptions: undefined,
        agentTurnExtras: { secretStore: memSecretStore(), streamRegistry: streamRegistry() },
    } satisfies Partial<CoreEntries>);
};

/** 手机代：生产形态装齐九个条目键——sessionFsOptions 实装（生产装 {yieldFn}）、agentTurnExtras 手机不装、skspEnv 恒不装。 */
const installMobile = (registry: LazyRegistry<CoreSet>): void => {
    registry.install({
        conn,
        eventBus: new SimpleEventBus(),
        requestFnFor: fakeRequestFnFor,
        yieldFn: fakeYieldFn,
        skspDb: memSecretStore(),
        skspEnv: undefined,
        sessionFsOptions: {},
        agentTurnExtras: undefined,
    } satisfies Partial<CoreEntries>);
};

describe("core rows (di 方案 T-R5/T-R6/T-R7)", () => {
    it("T-R5：rowNames() 与行表（CoreRows ∪ CoreContainerRows）的键集合完全一致，不多不少", () => {
        const registry = new LazyRegistry<CoreSet>(coreRows, CORE_OPTIONAL_KEYS);
        // 类型侧证物：Record<keyof CoreRows | keyof CoreContainerRows, true> 漏登/多登都在 tsc 红。
        // 名单按对象装配方案「核心包行（改完后的完整名单）」：providerBundle / chatBundle 转取行
        // 删除、行表扩成 CoreRows ∪ CoreContainerRows 并集（coreRows 的键类型同口径）——内部行
        // （sessionKkv / repos / promptTokenUsage 等）与公开行（含复核整改由内部行升公开的
        // runLifecycle）同住一张 coreRows 表，都在 rowNames() 里；「取值属性只许取件」整改线
        // 新增的 68 个管理器行在此逐一登记。
        // 名单按 core-set.port.ts 现状（行名 = 类名首字母小写，服务行带 Service / Manager 后缀）逐字登记；漏登 / 多登在 tsc 与本断言同时红。
        // 名单按 core-set.port.ts 现状（行名 = 类名首字母小写，服务行带 Service / Manager 后缀）逐字登记；漏登 / 多登在 tsc 与本断言同时红。
        const planRows: Record<keyof CoreRows | keyof CoreContainerRows, true> = {
            abortRegistry: true,
            agentActivityService: true,
            agentActivityTracker: true,
            agentProjectResolver: true,
            agentRegistryManager: true,
            agentRulesService: true,
            agentRunLifecycleService: true,
            agentRunShared: true,
            agentRunner: true,
            agentStreamRegistry: true,
            agentTools: true,
            agentTurnService: true,
            annotateDraftService: true,
            anthropicProtocolService: true,
            attachmentHydrator: true,
            blobGcTask: true,
            chatAnnotateDraftStore: true,
            chatAttachmentScanService: true,
            chatLinkRouter: true,
            chatPartsService: true,
            chatPresentationService: true,
            chatTokenEstimateMemo: true,
            checkpointCapture: true,
            checkpointRecordGcTask: true,
            cloudSyncConfigManager: true,
            cloudSyncFlowManager: true,
            cloudSyncService: true,
            compactionConditionsService: true,
            compactionConditionsStore: true,
            compactionOps: true,
            compactionRunService: true,
            composerSendScan: true,
            compositeSecretStore: true,
            coordinatedWrite: true,
            databaseBackupExport: true,
            dbMaintenance: true,
            defaultSavedModelSettings: true,
            directoryChain: true,
            dynamicMacrosExpansion: true,
            envSecretStore: true,
            fileAgentDefinitionRepository: true,
            fileHistoryService: true,
            forkCopySeeder: true,
            geminiProtocolService: true,
            importDatabaseBackup: true,
            kkvManager: true,
            kkvModelSuggestionRepository: true,
            kkvService: true,
            llmExport: true,
            llmProtocol: true,
            llmProtocolService: true,
            maintenanceLongTasks: true,
            maintenanceService: true,
            manualCompactionManager: true,
            manualCompactionRunService: true,
            mcpConfigService: true,
            mcpRuntime: true,
            messageCheckpointManager: true,
            messageCheckpointRepository: true,
            messageDeletionChain: true,
            messageFloorOps: true,
            messageForkOps: true,
            messageManager: true,
            messageRollbackService: true,
            messageRuntimeService: true,
            messageTranscriptEffectsManager: true,
            messageTranscriptEffectsService: true,
            missingRevisions: true,
            modelRequestService: true,
            modelRetryPolicyService: true,
            openAiProtocolService: true,
            orphanToolResults: true,
            persistentPreferences: true,
            persistentPreferencesManager: true,
            persistentStateRepository: true,
            persistentStateService: true,
            previewThinkingContext: true,
            projectManager: true,
            projectRepository: true,
            projectService: true,
            promptAssembleService: true,
            promptAssembler: true,
            promptBuilder: true,
            promptLlmInputCount: true,
            promptOrchestration: true,
            promptPreviewManager: true,
            promptService: true,
            promptUsageApprox: true,
            promptUsageManager: true,
            promptUsageService: true,
            promptWholeCache: true,
            providerApiKey: true,
            providerManager: true,
            providerModelManager: true,
            providerModelService: true,
            providerService: true,
            providerTableBackupManager: true,
            purgeDeletedSoft: true,
            repositoryManager: true,
            restorePathOps: true,
            rollbackFlow: true,
            rollbackTargetTree: true,
            rollbackWithDraftManager: true,
            savedModelUuid: true,
            searchConfigService: true,
            searchPartsService: true,
            sessionApiPromptTokenCache: true,
            sessionCopyOps: true,
            sessionDataPurge: true,
            sessionFiles: true,
            sessionFsService: true,
            sessionKkv: true,
            sessionManager: true,
            sessionPromptInputManager: true,
            sessionRepository: true,
            sessionRunStateManager: true,
            sessionRunStateRepository: true,
            sessionRunStateService: true,
            sessionRunUnitManager: true,
            sessionRuntimeService: true,
            sessionWorkspaceInit: true,
            sessionWorkspacePush: true,
            skillRegisterGc: true,
            skillRegisterRepository: true,
            skillsManager: true,
            skillsService: true,
            smartSortPartsService: true,
            smartSortRuleManager: true,
            smartSortRuleService: true,
            tdbcTemplate: true,
            templatePullManager: true,
            tokenChunkCache: true,
            toolRegistry: true,
            toolRunner: true,
            truncateTail: true,
            usageStatsAggregator: true,
            usageStatsService: true,
            userVfsTurnManager: true,
            userVfsTurnOps: true,
            userVfsTurnService: true,
            versionCleanup: true,
            vfsContentRepository: true,
            vfsEntryRepository: true,
            vfsExportManager: true,
            vfsImportManager: true,
            vfsIoService: true,
            vfsManager: true,
            vfsMetaManager: true,
            vfsMetaService: true,
            vfsRevisionRepository: true,
            vfsService: true,
            vfsTreeManager: true,
            vfsVersionManager: true,
            workplaceManager: true,
            workplaceService: true,
            workplaceViewCacheSlot: true,
        };
        const expected = Object.keys(planRows).sort();
        assert.deepEqual([...registry.rowNames()].sort(), expected);
        assert.deepEqual(Object.keys(coreRows).sort(), expected);
    });

    /** 逐行构造断言：任何一行抛错都带着行名进失败清单，一次看全。 */
    const assertAllRowsConstruct = (registry: LazyRegistry<CoreSet>, label: string): void => {
        const failures: string[] = [];
        for (const name of registry.rowNames()) {
            try {
                registry.get(name as keyof CoreSet);
            } catch (e) {
                failures.push(`${label} 行 ${name} 构造抛错：${e instanceof Error ? e.message : String(e)}`);
            }
        }
        assert.deepEqual(failures, [], `${label} 有行构造抛错`);
    };

    it("T-R6：逐行构造不抛——桌面代（agentTurnExtras 实装）", () => {
        const registry = new LazyRegistry<CoreSet>(coreRows, CORE_OPTIONAL_KEYS);
        installDesktop(registry);
        assertAllRowsConstruct(registry, "桌面代");
    });

    it("T-R6：逐行构造不抛——手机代（sessionFsOptions 实装、agentTurnExtras / skspEnv 不装）", () => {
        const registry = new LazyRegistry<CoreSet>(coreRows, CORE_OPTIONAL_KEYS);
        installMobile(registry);
        assertAllRowsConstruct(registry, "手机代");
    });

    it("T-R6：缺键即「未登记」红（必需条目漏装 → AssertionError）", () => {
        const registry = new LazyRegistry<CoreSet>(coreRows, CORE_OPTIONAL_KEYS);
        registry.install({ eventBus: new SimpleEventBus(), requestFnFor: fakeRequestFnFor, skspDb: memSecretStore() } satisfies Partial<CoreEntries>);
        // 行体零参、连接改类内取值属性（对象装配拍板②）后，「漏装」的红从行构造挪到
        // 条目读取口：必需条目 conn 没装，读它即「未登记」AssertionError——行内第一次
        // 用连接时经取值属性命中的就是这同一道红。
        assert.throws(() => registry.get("conn" as keyof CoreSet), (e: unknown) => e instanceof AssertionError && e.message.includes("未登记"));
    });

    it("T-R7：同一代内两次 get 同一行返回同一对象；文件树三个服务行都是实例行（不再有按调用现造的函数行）", () => {
        // 行体改经全局 CoreContainer 取件（对象装配拍板②）后，函数行的调用产物要吃到
        // 当代 conn 条目——本用例改走 CoreServices 全局引擎装代（freshCore 与生产同一
        // 实例、缓存语义逐条相同），局部 registry 的行构造期不再消费条目，锁不到函数行
        // 的现造语义。
        freshCore(conn);
        for (const name of Object.keys(coreRows)) {
            const key = name as keyof CoreSet;
            assert.equal(getInternalRow(key), getInternalRow(key), `行 ${name} 同代两次 get 应返回同一对象`);
        }
        // 原 vfs 函数行（每次调用现造一个工作区取件口）已随「不做按参数现造的行」定稿退役：
        // 文件树现在是三个无参服务行（vfsService / vfsMetaService / vfsIoService，行名 = 类名首字母小写），
        // 都缓存一代一份，同一代内两次 get 返回同一实例。
        for (const name of ["vfsService", "vfsMetaService", "vfsIoService"] as const) {
            assert.equal(getInternalRow(name), getInternalRow(name), `行 ${name} 同代两次 get 应返回同一对象`);
        }
    });

    it("T-R11：内部行应用取不到——CoreServices 的取件口不认 sessionKkv", () => {
        // @ts-expect-error sessionKkv 是内部行（CoreContainerRows），不在应用可取的名字范围内
        const leak = (): unknown => CoreServices.get("sessionKkv");
        assert.equal(typeof leak, "function");
    });
});
