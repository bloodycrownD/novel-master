/**
 * Desktop runtime 启动装配的唯一入口：本文件同住四件「runtime 生命周期与契约」的构成件——
 * DesktopRuntimeSingleton（单例生命周期）、DesktopDb（共享 SQLite 连接，建库/驱动注册/
 * 启动任务都在这里装配）、DesktopDbPath（DB 文件定位）与 DesktopNovelMasterRuntime
 * （runtime 契约类型）。
 * main 进程其余代码只许 import 本文件（守卫：test/runtime-boundary.test.ts）；
 * runtime/ 内其余文件（create-desktop-runtime / register-platform-drivers /
 * setup-llm-fetch / resolve-tokenizer-assets-root）是装配件，只许被本目录内文件引用。
 * 镜像 mobile bootstrap/app-entry.ts 的唯一入口形态。
 *
 * 互引注：本文件与 create-desktop-runtime.ts 相互引用（factory 用本文件的 DesktopDb /
 * DesktopDbPath / 契约类型，本文件经 factory 装配 runtime）——双方都只在函数体内取用
 * 对方符号，ESM 活绑定下模块初始化无先后依赖。
 *
 * Invariant: one open DB + service graph per app session; rebootstrap closes first.
 *
 * @module runtime/desktop-runtime-singleton
 */

import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path, { dirname, resolve } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { NovelMasterBootstrap, ZlibAccelerator } from "@novel-master/core";
import { AppError, LogFactory, Result, type SimpleEventBus } from "@novel-master/core/common";
import { TdbcOpen, type TdbcConnection } from "@novel-master/core/driver/tdbc";
import type { SecretStore } from "@novel-master/core/driver/sksp";
import type { TokenizerFamilyRegistry } from "@novel-master/core/driver/nmtp";
import { ChatServiceFactory, type ChatServicesSessionDeps } from "@novel-master/core/factory";
import type { AgentServiceFactory, MessageCheckpointFactory, ProviderServiceBundle, ProviderServiceFactory } from "@novel-master/core/factory";
import type { AbortRegistry, AgentAbortRegistry } from "@novel-master/core/model/abort";
import type { SearchConfigStore } from "@novel-master/core/model/search";
import type { AgentRegistryService } from "@novel-master/core/service/agent";
import type { MessageRuntimeService, MessageTranscriptEffectsService, ProjectService, SessionRuntimeService, UsageStatsService, UserVfsTurnService } from "@novel-master/core/service/chat";
import type { CompactionConditionEvaluator, CompactionConditionsStore } from "@novel-master/core/service/compaction-conditions";
import type { KkvService } from "@novel-master/core/service/kkv";
import type { McpConfigStore, McpConnectionManager, McpOAuth } from "@novel-master/core/service/mcp";
import type { PersistentPreferences } from "@novel-master/core/service/persistent-preferences";
import type { PersistentState } from "@novel-master/core/service/persistent-state";
import type { ProviderModelService, ProviderService } from "@novel-master/core/service/provider";
import type { SessionFsService } from "@novel-master/core/service/session-fs";
import type { SessionKkvService } from "@novel-master/core/service/session-kkv";
import type { SkillService } from "@novel-master/core/service/skills";
import type { SmartSortRuleService } from "@novel-master/core/service/smart-sort-rule";
import type { VfsIoService, VfsService } from "@novel-master/core/service/vfs";
import type { WorkplaceService } from "@novel-master/core/service/workplace";
import { BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { TokenizerNodeRegister } from "@novel-master/tokenizer-driver-node";
import { DesktopRuntimeFactory } from "./create-desktop-runtime.js";
import { DesktopSksp } from "./register-platform-drivers.js";
import { TokenizerAssetsRoot } from "./resolve-tokenizer-assets-root.js";

const require = createRequire(import.meta.url);

/** Open connection with domain services (main-process singleton host). */
export interface DesktopNovelMasterRuntime {
    readonly conn: TdbcConnection;
    readonly dbPath: string;
    readonly state: PersistentState;
    readonly preferences: PersistentPreferences;
    /** Internal KKV handle for `AppUiPreferences` only — prefer `preferences` / `state`. */
    readonly kkv: KkvService;
    /** 会话级规则快照 / file_cache；Agent write upsert 与常驻工作区共用。 */
    readonly sessionKkv: SessionKkvService;
    readonly projects: ProjectService;
    readonly sessions: SessionRuntimeService;
    readonly messages: MessageRuntimeService;
    /** Token 用量统计（summary / 桶 / 分模型，设置页数据源）。 */
    readonly usageStats: UsageStatsService;
    /** tail 截断 / 置位消息 transcript（不 capture worktree 块；hide/show 直连 messages）。 */
    readonly messageTranscriptEffects: MessageTranscriptEffectsService;
    readonly sessionFs: SessionFsService;
    readonly messageCheckpoint: ReturnType<typeof MessageCheckpointFactory.create>;
    readonly eventBus: SimpleEventBus;
    readonly compactionConditions: CompactionConditionsStore;
    readonly compactionConditionEvaluator: CompactionConditionEvaluator;
    /** 统一路径模型的唯一树服务（全库一棵真实树，入参即绝对路径）。 */
    vfs(): VfsService;
    /** 统一导入导出服务（zip / 单文件 / 角色卡 + 批量协议），与 {@link vfs} 同 conn。 */
    vfsIo(): VfsIoService;
    /** 工作区规则服务，绑定一个子树根绝对路径（`/` 合法 = 全库浏览器）。 */
    workplace(rootPath: string): WorkplaceService;
    /** 两域技能服务（清单 / 合并视图 / 读写 / 启停 / 复制删除）。 */
    skills(): SkillService;
    readonly secretStore: SecretStore;
    readonly providers: ProviderService;
    readonly providerModels: ProviderModelService;
    readonly savedModelRepo: ProviderServiceBundle["savedModelRepo"];
    readonly providerRepo: ProviderServiceBundle["providerRepo"];
    readonly modelRequests: ReturnType<typeof ProviderServiceFactory.create>["modelRequests"];
    /** 智能排序规则管理（列表/增删改/启停/调序/导入导出/预览，设置页数据源）。 */
    readonly smartSortRule: SmartSortRuleService;
    readonly agentRegistry: AgentRegistryService;
    /** 进程内泛化取消注册表：按 `ABORT_KEY` 命名空间索引，长任务 handler 共用。 */
    readonly abortRegistry: AbortRegistry;
    /**
   * Agent 门面：按 sessionId 索引 in-flight run 的 controller，供停止按钮 /
   * core run 端口消费。与 {@link abortRegistry} 是**同一个泛化实例**（内部走
   * `ABORT_KEY.agent` + `AbortScopeFactory.fromController`），字段名刻意不同——core 若沿
   * 同名 `abortRegistry` 取用会拿到泛化实例，裸 sessionId 派发永远 miss。
   */
    readonly agentAbortRegistry: AgentAbortRegistry;
    /** 按 sessionId 索引 in-flight run 的流句柄，供 IPC 订阅 / 取消订阅。 */
    readonly streamRegistry: ReturnType<typeof AgentServiceFactory.createStreamRegistry>;
    /** 家族计数器注册中心（core 单例；驱动 register 时挂载家族工厂，app 只面对契约）。 */
    readonly tokenCounters: typeof TokenizerFamilyRegistry;
    readonly userVfsTurn: UserVfsTurnService;
    /**
   * 搜索引擎配置（search 工具用）：core 工厂包 kkv + secretStore，
   * run-agent-turn 经结构化兼容读取本字段装配 search 闭包。
   */
    readonly searchConfig: SearchConfigStore;
    /** MCP 配置存储（KKV `nm-mcp` + SKSP）：desktop 配置页 CRUD 的唯一接缝，写后自带读缓存刷新。 */
    readonly mcpConfig: McpConfigStore;
    /**
   * MCP 连接管理器。字段名 `mcp` 与切片形状（`{ connectionManager }`）对齐
   * core `AgentTurnRuntimePort.mcp`——run-agent-turn 装配期经它注册 `mcp__` 工具。
   */
    readonly mcp: { readonly connectionManager: McpConnectionManager };
    /** MCP OAuth 双端回调接缝（spec §八）：desktop loopback handler 只调 start / handleCallback。 */
    readonly mcpOAuth: McpOAuth;
}

/**
 * Desktop SQLite file location.
 * Production: Electron userData/novel.db (isolated from CLI and mobile paths).
 * Tests/dev: NOVEL_MASTER_DB env override avoids requiring a live Electron app.
 */
export namespace DesktopDbPath {
    export function resolve(): string {
        if (process.env.NOVEL_MASTER_DB) {
            return process.env.NOVEL_MASTER_DB;
        }
        const { app } = require("electron") as typeof import("electron");
        return path.join(app.getPath("userData"), "novel.db");
    }
}

/**
 * Single SQLite connection for desktop (VFS + SKSP share one DB).
 * Boundary: main process only — renderer must use IPC.
 */
/** 单例连接槽（模块内 holder，对象管理）：共享连接、首次 open 的在途 Promise 与驱动注册闩锁。 */
const connectionSlot = {
    /** 共享连接（undefined = 未打开）。 */
    current: undefined as TdbcConnection | undefined,
    /** 首次 open 的在途 Promise（双检：并发 get 只建一次）。 */
    pending: undefined as Promise<TdbcConnection> | undefined,
    /** 平台驱动是否已注册（进程内一次）。 */
    driversRegistered: false,
};

const log = LogFactory.create("desktop.connection");

/** 启动触发只需要 sessions（resumeCopies）；createBundle 强制带 project 依赖，sessions 不读它们，占位永不被调用。 */
const startupOnlySessionDeps: ChatServicesSessionDeps = {
    state: { getCurrentAgentId: async () => Result.ok(undefined), getCurrentModelId: async () => Result.ok(undefined) },
    agentRegistry: { listAgentIds: async () => [] },
};

// nm-style 注记：命名镜像 mobile db/connection.ts 的 MobileDb 先例。
export namespace DesktopDb {
    /** Opens (once) the app DB with core bootstrap and platform drivers. */
    export async function get(): Promise<TdbcConnection> {
        if (connectionSlot.current) {
            return connectionSlot.current;
        }
        if (!connectionSlot.pending) {
            connectionSlot.pending = (async (): Promise<TdbcConnection> => {
                // SKSP 平台解析失败沿拒绝通道出：本 singleton 的失败通道是 rejection
                // （bootstrap 的 INFRA_BASELINE_TOO_OLD 同款），不为此把
                // DesktopDb.get 改成 Result 去波及全部调用方。
                if (!connectionSlot.driversRegistered) {
                    BetterSqlite3Register.register();
                    const sksp = DesktopSksp.registerDriver();
                    if (!sksp.ok) return Promise.reject(sksp.error);
                    TokenizerNodeRegister.register({ assetsRoot: TokenizerAssetsRoot.resolve() });
                    // Node 侧原生 zlib 加速器（P1-4）：core 禁止静态 import node: 模块，
                    // 由 desktop main（唯一跑解压的进程；renderer 不引 core 解压路径）注册。
                    // 注意：compressZlib 目前恒不传 level，下面三元里的 level 分支是给
                    // 将来 level 透传预留的；保持它是因为加速器契约里 level 是可选形参。
                    ZlibAccelerator.register({ deflate: (data, level) => (level === undefined ? deflateSync(data) : deflateSync(data, { level })), inflate: (data) => inflateSync(data) });
                    connectionSlot.driversRegistered = true;
                }
                const dbPath = resolve(DesktopDbPath.resolve());
                await mkdir(dirname(dbPath), { recursive: true });
                const c = await TdbcOpen.open(`tdbc:sqlite:file:${dbPath}`, { driver: "better-sqlite3" });
                // bootstrap 事务外段已挂 Maintenance.runAllAtStartup：已删项目/会话的
                // purge（purge-deleted 任务）与全部维护任务在这里跑，不再显式触发。
                await NovelMasterBootstrap.init(c);
                connectionSlot.current = c;
                // 不等待：续做复制按任务拆小事务，不能拖慢首屏。
                const startupBundle = ChatServiceFactory.createBundle(c, startupOnlySessionDeps);
                void startupBundle.sessions.resumeCopies().then(
                    (resumed) => {
                        if (!resumed.ok) log.error("启动时续做异步复制失败", { error: resumed.error });
                    },
                    (error: unknown) => log.error("启动时续做异步复制异常", { error }),
                );
                return c;
            })();
        }
        return connectionSlot.pending;
    }

    /** Closes the shared connection and clears init state (backup import / rebootstrap). */
    export async function close(): Promise<void> {
        await connectionSlot.current?.close();
        connectionSlot.current = undefined;
        connectionSlot.pending = undefined;
    }

    /** WAL checkpoint before file-level copy (export backup)；`busy != 0` 表示有读事务挡住、WAL 没截断，拷贝会缺数据。 */
    export async function checkpoint(connection: TdbcConnection): Promise<Result<void, AppError>> {
        const rows = await connection.query<{ busy: number }>("PRAGMA wal_checkpoint(TRUNCATE)");
        if (rows[0]?.busy !== 0) {
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "数据库导出失败：有其他操作正在读取数据库，WAL 未截断，请稍后重试" }));
        }
        return Result.ok(undefined);
    }
}

/** runtime 单例槽（模块内 holder，对象管理）：共享 runtime 与首次装配的在途 Promise。 */
const runtimeSlot = {
    /** 共享 runtime（undefined = 未装配）。 */
    current: undefined as DesktopNovelMasterRuntime | undefined,
    /** 首次装配的在途 Promise（双检：并发 get 只建一次）。 */
    pending: undefined as Promise<Result<DesktopNovelMasterRuntime, AppError>> | undefined,
};

export namespace DesktopRuntimeSingleton {
    /**
   * Returns the shared runtime, creating it on first call.
   * 装配的已知失败沿 `Result.err` 上行（错误通道迁移七期），消费方按各自
   * 通道收口（IPC 经 toIpcResult / formatIpcError；进程级 bootstrap 落日志）；
   * 未知的装配异常仍走 rejection 通道。
   */
    export async function get(): Promise<Result<DesktopNovelMasterRuntime, AppError>> {
        if (runtimeSlot.current) {
            return Result.ok(runtimeSlot.current);
        }
        if (!runtimeSlot.pending) {
            runtimeSlot.pending = DesktopRuntimeFactory.create().then((built) => {
                if (built.ok) {
                    runtimeSlot.current = built.value;
                }
                return built;
            });
        }
        return runtimeSlot.pending;
    }

    /** Synchronous access when handlers know bootstrap already completed. */
    export function getOrThrow(): DesktopNovelMasterRuntime {
        if (!runtimeSlot.current) {
            // nm-throw: keep — 同步访问器的不变量：调用方契约保证 bootstrap 已完成（名字即契约），未初始化属编程错误。
            throw new Error("Desktop runtime not initialized");
        }
        return runtimeSlot.current;
    }

    /** 只读当前句柄，不触发装配：退出收尾这类「有就处理、没有就跳过」的调用点用。 */
    export function peek(): DesktopNovelMasterRuntime | undefined {
        return runtimeSlot.current;
    }

    /** Closes DB and rebuilds the full service graph (backup import, etc.). */
    export async function rebootstrap(): Promise<Result<DesktopNovelMasterRuntime, AppError>> {
        await resetForTest();
        return get();
    }

    /**
   * Drop the runtime handle without closing the DB.
   * Call immediately before `DesktopDb.close` during backup import so
   * concurrent IPC cannot observe a closed `runtime.conn` (better-sqlite3 abort).
   */
    export function clearHandle(): void {
        runtimeSlot.current = undefined;
        runtimeSlot.pending = undefined;
    }

    /** Clears singleton state between integration tests (system Node host). */
    export async function resetForTest(): Promise<void> {
        await DesktopDb.close();
        clearHandle();
    }
}
