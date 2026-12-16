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
 * 互引注：本文件与 create-desktop-runtime.ts 相互引用（create-desktop-runtime 用本文件的
 * DesktopDb / DesktopDbPath / 契约类型，本文件经它装配 runtime）——双方都只在函数体内取用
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
import { AppError, LogFactory, Result, TdbcOpen, type SimpleEventBus } from "@novel-master/core/common";
import { type TdbcConnection } from "@novel-master/core/driver/tdbc";
import { type CoreRows, CoreServices } from "@novel-master/core/registry";
import type { AgentRegistryService, AgentTurnService } from "@novel-master/core/service/agent";
import type { CloudSyncService as CoreCloudSyncService } from "@novel-master/core/service/cloud-sync";
import type { CompactionConditionsService, CompactionRunService } from "@novel-master/core/service/compaction-conditions";
import type { MessageRuntimeService, MessageTranscriptEffectsService, SessionRuntimeService, UsageStatsService, UserVfsTurnService } from "@novel-master/core/service/chat";
import type { ProjectService } from "@novel-master/core/service/project";
import type { McpConfigService, McpOAuth } from "@novel-master/core/service/mcp";
import type { MessageCheckpointService } from "@novel-master/core/service/message-checkpoint";
import type { PersistentPreferences } from "@novel-master/core/service/persistent-preferences";
import type { PersistentStateService } from "@novel-master/core/service/persistent-state";
import type { ModelRequestService, ProviderModelService, ProviderService } from "@novel-master/core/service/provider";
import type { SearchConfigService } from "@novel-master/core/service/search";
import type { SessionFsService } from "@novel-master/core/service/session-fs";
import type { SkillService } from "@novel-master/core/service/skills";
import type { SmartSortRuleService } from "@novel-master/core/service/smart-sort-rule";
import type { PromptUsageService } from "@novel-master/core/service/tokenizer";
import type { DefaultWorkplaceService } from "@novel-master/core/service/workplace";
import type { VfsFileHistoryBound, VfsIoPort, VfsPort } from "@novel-master/core/service/vfs";
import { BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { TokenizerNodeRegister } from "@novel-master/tokenizer-driver-node";
import { DesktopRuntimeFactory } from "./create-desktop-runtime.js";
import type { DesktopCloudSyncStorageCreate } from "../services/cloud-sync.service.js";
import { DesktopSksp } from "./register-platform-drivers.js";
import { TokenizerAssetsRoot } from "./resolve-tokenizer-assets-root.js";

const require = createRequire(import.meta.url);

/** Open connection with domain services (main-process singleton host). */
export interface DesktopNovelMasterRuntime {
    readonly conn: TdbcConnection;
    readonly dbPath: string;
    readonly state: PersistentStateService;
    readonly preferences: PersistentPreferences;
    readonly projects: ProjectService;
    readonly sessions: SessionRuntimeService;
    readonly messages: MessageRuntimeService;
    /** Token 用量统计（summary / 桶 / 分模型，设置页数据源）。 */
    readonly usageStats: UsageStatsService;
    // —— 处理器用的新成员：字段名 = 核心包行名（方案名字表），类型随 CoreRows 行面；均为常驻行（install 换代不清）。 ——
    /** 批注草稿服务（composer 草稿 chips / 投影）。 */
    readonly annotateDraft: CoreRows["annotateDraftService"];
    /** chat 零件服务（composer `@` token、聊天链接判定 / R9 路由、工具卡路径）。 */
    readonly chatParts: CoreRows["chatPartsService"];
    /** composer 发送前附件扫描（发送意图评估 / 区间扫描）。 */
    readonly chatAttachmentScan: CoreRows["chatAttachmentScanService"];
    /** 提示词 token 计量读口（chat meta bar / 暖机链）：装配期取当一代，换代随 runtime 重建。 */
    readonly promptUsage: PromptUsageService;
    /** prompt 编排服务（预览轮次 / 会话输入组装 / 工具入参预览）。 */
    readonly prompt: CoreRows["promptService"];
    /** tail 截断 / 置位消息 transcript（不 capture worktree 块；hide/show 直连 messages）。 */
    readonly messageTranscriptEffects: MessageTranscriptEffectsService;
    readonly sessionFs: SessionFsService;
    readonly messageCheckpoint: MessageCheckpointService;
    readonly eventBus: SimpleEventBus;
    /** 压缩条件服务（条件读写 + OR 触发器评估读口，评估器类内组装）。 */
    readonly compactionConditions: CompactionConditionsService;
    /** 统一路径模型的唯一树服务（全库一棵真实树，入参即绝对路径）。 */
    vfs(): VfsPort;
    /** 统一导入导出服务（zip / 单文件 / 角色卡 + 批量协议），与 {@link vfs} 同 conn。 */
    vfsIo(): VfsIoPort;
    /** 文件历史（按树内绝对路径列版本 / 还原）：函数形态，每次调用取当一代实例。 */
    fileHistory(): VfsFileHistoryBound;
    /** 工作区规则服务（无参真行，核心行 `workplace`）：rootPath 是每个用到它的方法的首个参数，由调用方逐方法上传（`/` 合法 = 全库浏览器）。 */
    readonly workplace: DefaultWorkplaceService;
    /** VFS 零件（保存基线读取 / 删除编排）。 */
    readonly vfsParts: CoreRows["vfsService"];
    /** 工作区规则操作（快照刷新 / 重命名迁移）。 */
    readonly workplaceOps: CoreRows["workplaceOpsService"];
    /** 两域技能服务（清单 / 合并视图 / 读写 / 启停 / 复制删除）。 */
    skills(): SkillService;
    readonly providers: ProviderService;
    readonly providerModels: ProviderModelService;
    readonly modelRequests: ModelRequestService;
    /** 智能排序规则管理（列表/增删改/启停/调序/导入导出/预览，设置页数据源）。 */
    readonly smartSortRule: SmartSortRuleService;
    /** 一轮对话发送编排（闭包工厂产物；deps 由 create-desktop-runtime 装配点一次性注入）。 */
    readonly agentTurn: AgentTurnService;
    /** 智能体规则解析（当前 ID / 定义 / 应用模型）。 */
    readonly agentRules: CoreRows["agentRulesService"];
    /** 智能体运行活动计数（增减 / 订阅；原 agentActivityService 换名转发已删，行名 agentActivity）。 */
    readonly agentActivity: CoreRows["agentActivityService"];
    readonly agentRegistry: AgentRegistryService;
    readonly userVfsTurn: UserVfsTurnService;
    /** 云同步装配缝（R12）：核心服务实例 + syncNow 用的 SK 闭包存储组装口（取消分派与云同步壳的触点）。 */
    readonly cloudSyncSeams: { readonly service: CoreCloudSyncService; readonly createStorage: DesktopCloudSyncStorageCreate };
    /** 压缩执行服务（R21）：手动压缩编排与取消分派（kind `compaction`）的触点。 */
    readonly compactionRun: CompactionRunService;
    /** 维护服务（备份导出 / 维护任务运行 / 取消）。 */
    readonly maintenance: CoreRows["maintenanceService"];
    /** 搜索引擎配置（search 工具用）：服务接口，core 工厂包 kkv + secretStore 组装。 */
    readonly searchConfig: SearchConfigService;
    /** 搜索零件（curl 导入解析等纯零件）。 */
    readonly searchParts: CoreRows["searchPartsService"];
    /** MCP 配置服务（CRUD + 密钥/授权面 + 镜像读口）：desktop 配置页 CRUD 的唯一接缝。 */
    readonly mcpConfig: McpConfigService;
    /** MCP OAuth 双端回调接缝（spec §八）：desktop loopback handler 只调 start / handleCallback。 */
    readonly mcpOAuth: McpOAuth;
}

/**
 * Desktop SQLite file location.
 * Production: Electron userData/novel.db (isolated from CLI and mobile paths).
 * Tests/dev: NOVEL_MASTER_DB env override avoids requiring a live Electron app.
 */
export const DesktopDbPath = {
    resolve: (): string => {
        if (process.env.NOVEL_MASTER_DB) {
            return process.env.NOVEL_MASTER_DB;
        }
        const { app } = require("electron") as typeof import("electron");
        return path.join(app.getPath("userData"), "novel.db");
    },
} as const;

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

// nm-style 注记：命名镜像 mobile db/connection.ts 的 MobileDb 先例。
export const DesktopDb = {
    // nm-style: keep-local — 单引用但不可内联：get 靠把在途 Promise 存进 connectionSlot.pending
    // （双检：并发首次调用只 open 一次），open 体必须独立成可调用值；内联回 get 会拆散这个
    // 单飞不变量——并发双开，或退回 iife 门禁禁掉的立即函数。
    /** 首次 open 的业务体：注册平台驱动 → 建库目录 → open → bootstrap → 装服务图；pending 槽位保证并发只跑一次。 */
    openConnection: async (): Promise<TdbcConnection> => {
        // SKSP 平台解析失败沿拒绝通道出：本 singleton 的失败通道是 rejection
        // （bootstrap 的 INFRA_BASELINE_TOO_OLD 同款），不为此把
        // DesktopDb.get 改成 Result 去波及全部调用方。
        if (!connectionSlot.driversRegistered) {
            BetterSqlite3Register.register();
            const sksp = DesktopSksp.registerDriver();
            if (!sksp.ok) return Promise.reject(sksp.error);
            // Node 侧原生 zlib 加速器（P1-4）：core 禁止静态 import node: 模块，
            // 由 desktop main（唯一跑解压的进程；renderer 不引 core 解压路径）注册。
            // 注意：compressZlib 目前恒不传 level，下面三元里的 level 分支是给
            // 将来 level 透传预留的；保持它是因为加速器契约里 level 是可选形参。
            ZlibAccelerator.register({
                // nm-style: keep-local — 注册进 core 加速器契约的回调，消费方在 core（tryDeflate 的 accelerator.deflate），不可能内联进调用方。
                deflate: (data, level) => (level === undefined ? deflateSync(data) : deflateSync(data, { level })),
                // 契约回调直引（消费方 core tryInflate）：转手箭头是无策略薄包装。
                inflate: inflateSync,
            });
            connectionSlot.driversRegistered = true;
        }
        const dbPath = resolve(DesktopDbPath.resolve());
        await mkdir(dirname(dbPath), { recursive: true });
        const c = await TdbcOpen.open(`tdbc:sqlite:file:${dbPath}`, { driver: "better-sqlite3" });
        // 先灌一代条目（本段只需要 conn）：bootstrap 事务外段的内置技能/general.yaml
        // seed 经 CoreContainer 取当代 conn，装一代必须先于 init（core 侧
        // seed-builtin-skills.test 同款顺序）；随后的正式装配在
        // DesktopRuntimeFactory.create 里再 install 一代（前后造两套，与原
        // 「占位 sessionDeps 直调 createBundle + 正式装配」等价）。
        CoreServices.install({ conn: c });
        // bootstrap 事务外段已挂 Maintenance.runAllAtStartup：全部维护任务在
        // 这里跑，不再显式触发；已删项目/会话不再自动清，等用户手动数据清理。
        await NovelMasterBootstrap.init(c);
        connectionSlot.current = c;
        // 不等待：续做复制按任务拆小事务，不能拖慢首屏。启动触发走登记表：
        // 条目已灌（上方），这里直接取 sessions 行。
        // 家族计数器注册（对象装配：驱动包不再持模块单例，mount 目标是 core 的
        // TokenizerRegistry 登记表（A.3：tokenizerFamilyRegistry 行退役）；openConnection
        // 单飞只跑一次，重复 mount 也幂等——mount 是字段级覆盖）。
        TokenizerNodeRegister.register({ assetsRoot: TokenizerAssetsRoot.resolve(), promptUsage: CoreServices.get("promptUsageService") });
        void CoreServices.get("sessionRuntimeService").resumeCopies().then(
            (resumed) => {
                if (!resumed.ok) log.error("启动时续做异步复制失败", { error: resumed.error });
            },
            (error: unknown) => log.error("启动时续做异步复制异常", { error }),
        );
        return c;
    },

    /** Opens (once) the app DB with core bootstrap and platform drivers. */
    get: async (): Promise<TdbcConnection> => {
        if (connectionSlot.current) {
            return connectionSlot.current;
        }
        if (!connectionSlot.pending) {
            connectionSlot.pending = DesktopDb.openConnection();
        }
        return connectionSlot.pending;
    },

    /** Closes the shared connection and clears init state (backup import / rebootstrap). */
    close: async (): Promise<void> => {
        await connectionSlot.current?.close();
        connectionSlot.current = undefined;
        connectionSlot.pending = undefined;
    },

    /** WAL checkpoint before file-level copy (export backup)；`busy != 0` 表示有读事务挡住、WAL 没截断，拷贝会缺数据。 */
    checkpoint: async (connection: TdbcConnection): Promise<Result<void, AppError>> => {
        const rows = await connection.query<{ busy: number }>("PRAGMA wal_checkpoint(TRUNCATE)");
        if (rows[0]?.busy !== 0) {
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "数据库导出失败：有其他操作正在读取数据库，WAL 未截断，请稍后重试" }));
        }
        return Result.ok(undefined);
    },
} as const;

/** runtime 单例槽（模块内 holder，对象管理）：共享 runtime 与首次装配的在途 Promise。 */
const runtimeSlot = {
    /** 共享 runtime（undefined = 未装配）。 */
    current: undefined as DesktopNovelMasterRuntime | undefined,
    /** 首次装配的在途 Promise（双检：并发 get 只建一次）。 */
    pending: undefined as Promise<Result<DesktopNovelMasterRuntime, AppError>> | undefined,
};

export const DesktopRuntimeSingleton = {
    /**
   * Returns the shared runtime, creating it on first call.
   * 装配的已知失败沿 `Result.err` 上行（错误通道迁移七期），消费方按各自
   * 通道收口（IPC 经 toIpcResult / formatIpcError；进程级 bootstrap 落日志）；
   * 未知的装配异常仍走 rejection 通道。
   */
    get: async (): Promise<Result<DesktopNovelMasterRuntime, AppError>> => {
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
    },

    /** Synchronous access when handlers know bootstrap already completed. */
    getOrThrow: (): DesktopNovelMasterRuntime => {
        if (!runtimeSlot.current) {
            // nm-throw: keep — 同步访问器的不变量：调用方契约保证 bootstrap 已完成（名字即契约），未初始化属编程错误。
            throw new Error("Desktop runtime not initialized");
        }
        return runtimeSlot.current;
    },

    /** 只读当前句柄，不触发装配：退出收尾这类「有就处理、没有就跳过」的调用点用。 */
    peek: (): DesktopNovelMasterRuntime | undefined => {
        return runtimeSlot.current;
    },

    /** Closes DB and rebuilds the full service graph (backup import, etc.). */
    rebootstrap: async (): Promise<Result<DesktopNovelMasterRuntime, AppError>> => {
        await DesktopRuntimeSingleton.resetForTest();
        return DesktopRuntimeSingleton.get();
    },

    /**
   * Drop the runtime handle without closing the DB.
   * Call immediately before `DesktopDb.close` during backup import so
   * concurrent IPC cannot observe a closed `runtime.conn` (better-sqlite3 abort).
   */
    clearHandle: (): void => {
        runtimeSlot.current = undefined;
        runtimeSlot.pending = undefined;
    },

    /** Clears singleton state between integration tests (system Node host). */
    resetForTest: async (): Promise<void> => {
        await DesktopDb.close();
        DesktopRuntimeSingleton.clearHandle();
    },
} as const;
