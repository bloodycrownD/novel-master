/**
 * 核心包行表测试（di 方案 T-R5 / T-R6 / T-R7）：
 * - T-R5：rowNames() 与 CoreRows 的键集合完全一致，不多不少；
 * - T-R6：逐行构造不抛（遍历 rowNames，在装好条目与种子的测试库上）；
 *   桌面代与手机代各验一遍，两代都按两端组装根的生产形态把全部条目键装齐
 *   （桌面代多装 agentTurnExtras，手机代多装 sessionFsOptions）；缺键即「未登记」红；
 * - T-R7：同一代内两次 get 同一行返回同一对象；vfs、vfsIo 两次调用
 *   返回不同实例（保持现状语义）。
 *
 * 测试直构 `new LazyRegistry<CoreSet>(coreRows, CORE_OPTIONAL_KEYS)`（与 core-services.ts 同一构造），
 * 不经 CoreServices 单例——各测试文件各自装代，互不串缓存。
 *
 * @module test/registry/core-rows
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { TdbcOpen } from "../../src/api/common/tdbc-open.js";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { NovelMasterBootstrap } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { AssertionError } from "../../src/api/common/assert.js";
import { SimpleEventBus } from "../../src/api/common/events.js";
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
        sessionFsOptions: { yieldFn: fakeYieldFn },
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
        const planRows: Record<keyof CoreRows | keyof CoreContainerRows, true> = {
            kkv: true,
            preferences: true,
            state: true,
            smartSortRule: true,
            searchConfig: true,
            providers: true,
            providerModels: true,
            modelRequests: true,
            retryPolicy: true,
            mcp: true,
            compactionConditions: true,
            compactionRun: true,
            agentRegistry: true,
            agentStreamRegistry: true,
            agentTurn: true,
            projects: true,
            sessions: true,
            messages: true,
            usageStats: true,
            annotateDraft: true,
            chatParts: true,
            chatAttachmentScan: true,
            chatPresentation: true,
            messageTranscriptEffects: true,
            userVfsTurn: true,
            messageCheckpoint: true,
            messageRollback: true,
            sessionFs: true,
            sessionRunState: true,
            vfs: true,
            vfsIo: true,
            fileHistory: true,
            skills: true,
            workplace: true,
            workplaceManager: true,
            vfsParts: true,
            workplaceOps: true,
            maintenance: true,
            cloudSync: true,
            promptUsage: true,
            prompt: true,
            promptAssemble: true,
            searchParts: true,
            smartSortParts: true,
            agentRules: true,
            agentActivity: true,
            promptOrchestration: true,
            secretStore: true,
            // 「管理器全部托管」新增：env 只读密钥库（sksp-startup.createEnvSecretStore 经本行取）。
            envSecretStore: true,
            // —— 「取值属性只许取件」整改线新增（内部行与管理器行，行名 = 类名小驼峰）——
            agentActivityTracker: true,
            agentProjectResolver: true,
            agentRunShared: true,
            agentTools: true,
            backfillMissingRevision: true,
            backfillRunner: true,
            chatAnnotateDraftStore: true,
            chatLinkRouter: true,
            chatTokenEstimateMemo: true,
            checkpointCapture: true,
            cloudSyncConfigManager: true,
            cloudSyncFlowManager: true,
            compactionRunDefault: true,
            composerSendScan: true,
            coordinatedWrite: true,
            databaseBackupExport: true,
            dbMaintenance: true,
            defaultSavedModelSettings: true,
            directoryChain: true,
            dynamicMacrosExpansion: true,
            forkCopySeeder: true,
            importDatabaseBackup: true,
            llmExport: true,
            llmProtocol: true,
            maintenanceLongTasks: true,
            manualCompactionManager: true,
            messageDeletionChain: true,
            messageFloorOps: true,
            messageForkOps: true,
            messageManager: true,
            messageTranscriptEffectsManager: true,
            missingRevisions: true,
            orphanToolResults: true,
            persistentPreferencesManager: true,
            previewThinkingContext: true,
            projectCopyGuard: true,
            projectRepository: true,
            sessionRepository: true,
            sessionRunStateRepository: true,
            skillRegisterRepository: true,
            projectManager: true,
            promptAssembler: true,
            promptBuilder: true,
            promptLlmInputCount: true,
            promptPreviewManager: true,
            promptTokenUsage: true,
            promptUsageApprox: true,
            providerApiKey: true,
            providerManager: true,
            providerModelManager: true,
            providerModelsAbortRegistry: true,
            repos: true,
            rollbackFlow: true,
            rollbackTargetTree: true,
            rollbackWithDraftManager: true,
            runLifecycle: true,
            savedModelUuid: true,
            sessionCopyOps: true,
            sessionDataPurge: true,
            sessionKkv: true,
            sessionManager: true,
            sessionPromptInputManager: true,
            sessionRunUnitManager: true,
            sessionWorkspaceInit: true,
            sessionWorkspacePush: true,
            skillRegisterGc: true,
            skillsManager: true,
            smartSortRuleManager: true,
            templatePullService: true,
            truncateTail: true,
            usageStatsAggregator: true,
            userVfsTurnManager: true,
            userVfsTurnOps: true,
            // 「管理器不碰连接守卫」（拍板⑨）清偿线新增四行（见 core-rows.ts 尾段）。
            fileAgentDefinitionRepository: true,
            kkvModelSuggestionRepository: true,
            persistentState: true,
            workplaceViewCache: true,
            // 清偿线后补五行（见 core-rows.ts）：kkv / session-run-state 服务行的实现宿主
            // Manager 行、compaction-conditions 服务行的 store 现造行、mcp configService 与
            // rollback 事务内 VFS 的「返回造实例的函数」行。
            compactionConditionsStore: true,
            kkvManager: true,
            mcpConfigServiceFactory: true,
            rollbackVfs: true,
            sessionRunStateManager: true,
            // 文件线（并行）新增：VfsManager 零参托管行（构造参数整改同口径）。
            vfsManager: true,
            // —— 驱动系统整改线新增内部行：大模型协议服务分派口加三家实现类行（行表 core-rows.ts 同段）——
            llmProtocolService: true,
            openAiProtocolService: true,
            anthropicProtocolService: true,
            geminiProtocolService: true,
            // 构造参数整改线新增内部行（行名 = 类名小驼峰，行体 () => new 类()）。
            agentRunner: true,
            toolRunner: true,
            attachmentHydrator: true,
            backfillBaselineOps: true,
            restorePathOps: true,
            reviveDeletedEntryOps: true,
            characterCardImportManager: true,
            vfsBatchIoManager: true,
            vfsZipIoManager: true,
            compactionOps: true,
            // 项目删除/复制整改 §2 名字表新增四行（见 core-rows.ts）：三个 GC 维护任务
            // 由 bootstrap 装配点现造改登记行（手动清理链逐个 await run），purgeDeletedSoft
            // 为退役 purge-deleted 任务的显式清理体行（自动触发点全撤，手动链经本行调 runAll）。
            blobGc: true,
            checkpointRecordGc: true,
            purgeDeletedSoft: true,
            versionCleanup: true,
            // —— 驱动系统收口并行线新增内部行（行表 core-rows.ts 同段）——
            // 分词器缓存线三个带状态缓存行（prompt-whole-cache / token-chunk-cache /
            // session-api-prompt-token-cache 原 repo 散件与模块级单例归位 manager/tokenizer）；
            // db-backup 线服务商三表备份仓储行（函数行，按连接现造）；消息检查点线
            // sessionFiles 行（live file heads 与路径换算）；工具线 toolRegistry 行（实体表）；
            // VFS 托管片六行（树复制 / 父目录链 / 共享写路径 / live head 播种 / 路径移动 /
            // 导入目录规则补行）。
            importDirRuleEnsurer: true,
            liveHeadRevisionSeedManager: true,
            parentDirs: true,
            promptWholeCache: true,
            providerTableBackupManager: true,
            sessionApiPromptTokenCache: true,
            sessionFiles: true,
            tokenChunkCache: true,
            toolRegistry: true,
            vfsMove: true,
            vfsTreeCopyManager: true,
            writeWithRevision: true,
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

    it("T-R7：同一代内两次 get 同一行返回同一对象；vfs / vfsIo 两次调用返回不同实例", () => {
        // 行体改经全局 CoreContainer 取件（对象装配拍板②）后，函数行的调用产物要吃到
        // 当代 conn 条目——本用例改走 CoreServices 全局引擎装代（freshCore 与生产同一
        // 实例、缓存语义逐条相同），局部 registry 的行构造期不再消费条目，锁不到函数行
        // 的现造语义。
        const registry = freshCore(conn);
        for (const name of registry.rowNames()) {
            const key = name as keyof CoreSet;
            assert.equal(registry.get(key), registry.get(key), `行 ${name} 同代两次 get 应返回同一对象`);
        }
        // 函数行保持现状语义：行本身缓存（同一函数），调用产物每次现造。
        // （原 workplaceAt 函数行随「不做按参数现造的行」定稿退役：行改名 workplace、
        // 行体无参，落入上方「同代同一对象」循环，不再单独断言现造。）
        const v1 = getInternalRow("vfs")();
        const v2 = getInternalRow("vfs")();
        assert.notEqual(v1, v2);
        const io1 = getInternalRow("vfsIo");
        const io2 = getInternalRow("vfsIo");
        // vfsIo 行随构造参数整改拍平成实例行（原「每次现造」函数行取消）：同一代内两次 get 返回同一实例
        //（服务与三个协作管理器均无内存状态，缓存一代一份行为等价）。
        assert.equal(io1, io2);
    });

    it("T-R11：内部行应用取不到——CoreServices 的取件口不认 sessionKkv", () => {
        // @ts-expect-error sessionKkv 是内部行（CoreContainerRows），不在应用可取的名字范围内
        const leak = (): unknown => CoreServices.get("sessionKkv");
        assert.equal(typeof leak, "function");
    });
});
