/**
 * 云同步流程管理器：pull/push 的记账、`syncBusy` 互斥、任务取消登记与
 * `DB_BACKUP_REPLACE_INCOMPLETE` 换代时序、readRemoteRev 编排
 * （service-rules R12；mobile cloud-sync-coordinator 的 B4 注释契约 :283-292 随迁）。
 *
 * 契约顺序（B4 :283-292 原文）：**换库 → 等重建完成 → 记账 → 再放互斥令牌**。
 * 换库由协调器 pull 内的导入函数完成，它会关掉旧连接；`deps.onDatabaseReplaced`
 * 只表达「重建完成」、不回传对象——KKV 记账经注入的 config manager 每次现取
 * （两端 runtime 换代后 config manager 实例随服务槽重建，读到的一律是新代）。
 * 若换代后仍用旧代连接记账（重建失败或未重建）会抛 `CONNECTION_CLOSED`，
 * 且抛错发生在记录成功之前，把已完成的拉取记成失败，rev 永不推进。
 *
 * 令牌纪律：**令牌在 acquire 之后的第一个 `await` 之前，必须已被 `try` 覆盖**
 * ——acquire 与 try 之间不允许出现任何可抛表达式。
 *
 * @module domain/manager/cloud-sync/cloud-sync-flow.manager
 */

import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Concurrency } from "@/api/common/index.js";
import { ABORT_KEY } from "@/api/model/abort/abort-key.js";
import { AbortError } from "@/internal/infra/abort/create-abort-error.js";
import { RequestAbort } from "@/internal/infra/llm-protocol/logic/request-abort.js";
import { AbortRegistry } from "@/internal/domain/component/abort/abort-registry.js";
import { AbortScopeFactory } from "@/internal/domain/component/abort/create-abort-scope.js";
import { CloudSyncStatusParser } from "@/internal/domain/component/cloud-sync/cloud-sync-status-parser.js";
import { CloudSyncCoordinator, type CloudSyncCoordinatorDeps, type PullOptions, type PullResult, type PushOptions } from "@/internal/infra/cloud-sync/impl/cloud-sync-coordinator.js";
import { CloudSyncPaths } from "@/internal/infra/cloud-sync/logic/paths.js";
import type { ObjectStoragePort } from "@/internal/infra/cloud-sync/ports/object-storage.port.js";
import { CloudSyncConfigManager } from "./cloud-sync-config.manager.js";
import type { CloudSyncStorageConfig } from "@/api/model/cloud-sync/cloud-sync-config.js";
import type { CloudSyncStatus } from "@/api/model/cloud-sync/cloud-sync-status.js";

/** 存储驱动工厂端口（平台驱动面，两端装配注入：desktop S3ObjectStorage / mobile AwsRnS3Client）。 */
export type CloudSyncStorageFactory = (config: CloudSyncStorageConfig) => ObjectStoragePort;

/** status 文档解析函数（零件层纯规则经编排方注入，infra 引擎不向上引零件层——裁决 I）。 */
export type CloudSyncStatusJsonParser = (raw: unknown) => Result<CloudSyncStatus, AppError>;

/** 流程管理器依赖：配置管理器 + 存储驱动工厂（readRemoteRev 编排用）+ status 解析函数。 */
export type CloudSyncFlowManagerDeps = {
    config: CloudSyncConfigManager;
    createStorage: CloudSyncStorageFactory;
    parseStatusJson: CloudSyncStatusJsonParser;
};

/** 导入失败后旧代连接已作废、必须重建 runtime 的键判定（mobile importInvalidatedRuntime 同款）。 */
function importInvalidatedRuntime(error: AppError): boolean {
    return error.key === "DB_BACKUP_REPLACE_INCOMPLETE" || error.key === "DB_BACKUP_IMPORT_FAILED";
}

/**
 * 云同步流程管理器：syncBusy 全局互斥、`ABORT_KEY.cloudSync(id)` 登记、记账与换代时序的唯一实现。
 */
export class CloudSyncFlowManager {
    /** 进程内 sync 互斥（pull ↔ push 串行；两端入口预检之外的唯一真互斥）。 */
    private readonly syncBusy = Concurrency.createBusyFlag();
    /** 任务取消登记（裁决②：登记表收核心内部；键空间 `ABORT_KEY.cloudSync` 不变，红线 R6）。 */
    private readonly abortRegistry = new AbortRegistry();

    constructor(private readonly deps: CloudSyncFlowManagerDeps) {}

    /** 取消在途同步任务：中止 `ABORT_KEY.cloudSync(id)` 登记的作用域（键不存在静默 no-op）。 */
    cancelSync(id: string): void {
        this.abortRegistry.abort(ABORT_KEY.cloudSync(id));
    }

    /** 组装协调器引擎依赖：平台 IO 端口之上补齐 status 解析函数（实例现造现用，进程内单例语义不变）。 */
    private buildCoordinator(deps: CloudSyncCoordinatorDeps): CloudSyncCoordinator {
        return new CloudSyncCoordinator({ ...deps, parseStatusJson: this.deps.parseStatusJson });
    }

    /** 从云端拉取快照并导入（互斥 → 登记 → 协调器 pull → 换代时序 → 记账）。 */
    async pull(deps: CloudSyncCoordinatorDeps, options: PullOptions): Promise<Result<PullResult & { alreadyUpToDate?: boolean }, AppError>> {
        const local = await this.deps.config.getConfig();
        if (!local.ok) return Result.err(local.error);
        if (!(await this.deps.config.isConfigured())) return Result.err(new AppError("CLOUD_SYNC_NOT_CONFIGURED"));

        if (this.syncBusy.isBusy()) return Result.err(new AppError("AGENT_BUSY", { descriptor: { key: "error.cloud_sync.sync_busy" } }));
        this.syncBusy.acquire();
        const abortScope = AbortScopeFactory.create();
        this.abortRegistry.register(ABORT_KEY.cloudSync("local"), abortScope);
        const now = new Date().toISOString();
        // 双取消源合并：调用方传入的阶段边界 checkpoint（desktop RunScope 边界）与
        // 本管理器登记的任务作用域（cancelSync 中止），任一命中即中断。
        const checkpoint = () => options.checkpoint?.() ?? abortScope.checkpoint();

        try {
            // 入口检查点：登记之后、进入协调器之前（UI 取消与启动的竞态窗口）。
            if (abortScope.checkpoint() != null) throw AbortError.create();
            const pulled = await this.buildCoordinator(deps).pull({ ...options, checkpoint });
            if (!pulled.ok) {
                if (AppErrorOps.is(pulled.error, "CLOUD_SYNC_ALREADY_UP_TO_DATE")) {
                    // 记账是旁路，让它失败，不要拿它污染主语义（.catch 是有意补的对称，CR cloudsync P2-3）。
                    await this.deps.config.patchLocalStatus({ lastPullAt: now, lastPullResult: "already_up_to_date" }).catch(() => undefined);
                    return Result.ok({ rev: local.value.lastSyncedRev, databaseReplaced: false, alreadyUpToDate: true });
                }
                // 已换代但收尾失败（error-matrix-final R2）：重建优先于报错，不写注定失败的账。
                if (importInvalidatedRuntime(pulled.error) && deps.onDatabaseReplaced != null) {
                    await deps.onDatabaseReplaced().catch(() => undefined);
                }
                await this.deps.config.patchLocalStatus({ lastPullAt: now, lastPullResult: "error" }).catch(() => undefined);
                return Result.err(pulled.error);
            }
            const result = pulled.value;
            if (result.databaseReplaced) {
                // 先等重建完成，再记账：重建失败不掩盖原始错误（记账挂 .catch 的分支见下）。
                if (deps.onDatabaseReplaced != null) await deps.onDatabaseReplaced();
                await this.deps.config.patchLocalStatus({ lastSyncedRev: result.rev, lastPullAt: now, lastPullResult: "success" });
            } else {
                // 这条分支不换代（库没换、连接没关），记账直接走当前代。
                await this.deps.config.patchLocalStatus({ lastPullAt: now, lastPullResult: "already_up_to_date" });
            }
            return Result.ok({ rev: result.rev, databaseReplaced: result.databaseReplaced, alreadyUpToDate: false });
        } catch (error) {
            if (RequestAbort.isAbortLikeError(error)) {
                // 取消不是错误：账本记 cancelled（不记 error），AbortError 原样上抛（不进错误映射）。
                await this.deps.config.patchLocalStatus({ lastPullAt: now, lastPullResult: "cancelled" }).catch(() => undefined);
                throw error;
            }
            if (error instanceof AppError && error.key === "DB_BACKUP_REPLACE_INCOMPLETE" && deps.onDatabaseReplaced != null) {
                // 库已换代但收尾失败：重建优先于报错；重建失败不掩盖原始错误。
                await deps.onDatabaseReplaced().catch(() => undefined);
            }
            await this.deps.config.patchLocalStatus({ lastPullAt: now, lastPullResult: "error" }).catch(() => undefined);
            return Result.err(error instanceof AppError ? error : new AppError("INFRA_UNEXPECTED_ERROR", { detail: error instanceof Error ? error.message : String(error) }, { cause: error }));
        } finally {
            this.syncBusy.release();
            this.abortRegistry.unregister(ABORT_KEY.cloudSync("local"), abortScope);
            abortScope.dispose();
        }
    }

    /** 推送本机快照到云端（互斥 → 登记 → 协调器 push → 记账；不触发换代重建）。 */
    async push(deps: CloudSyncCoordinatorDeps, options: PushOptions): Promise<Result<{ rev: number }, AppError>> {
        const local = await this.deps.config.getConfig();
        if (!local.ok) return Result.err(local.error);
        if (!(await this.deps.config.isConfigured())) return Result.err(new AppError("CLOUD_SYNC_NOT_CONFIGURED"));

        if (this.syncBusy.isBusy()) return Result.err(new AppError("AGENT_BUSY", { descriptor: { key: "error.cloud_sync.sync_busy" } }));
        this.syncBusy.acquire();
        const abortScope = AbortScopeFactory.create();
        this.abortRegistry.register(ABORT_KEY.cloudSync("local"), abortScope);
        const now = new Date().toISOString();
        const checkpoint = () => options.checkpoint?.() ?? abortScope.checkpoint();

        try {
            // 入口检查点：登记之后、进入协调器之前（UI 取消与启动的竞态窗口）。
            if (abortScope.checkpoint() != null) throw AbortError.create();
            const pushed = await this.buildCoordinator(deps).push({ ...options, checkpoint });
            if (!pushed.ok) {
                await this.deps.config.patchLocalStatus({ lastPushAt: now, lastPushResult: "error" }).catch(() => undefined);
                return Result.err(pushed.error);
            }
            await this.deps.config.patchLocalStatus({ lastSyncedRev: pushed.value.rev, lastPushAt: now, lastPushResult: "success" });
            return Result.ok({ rev: pushed.value.rev });
        } catch (error) {
            if (RequestAbort.isAbortLikeError(error)) {
                await this.deps.config.patchLocalStatus({ lastPushAt: now, lastPushResult: "cancelled" }).catch(() => undefined);
                throw error;
            }
            await this.deps.config.patchLocalStatus({ lastPushAt: now, lastPushResult: "error" }).catch(() => undefined);
            return Result.err(error instanceof AppError ? error : new AppError("INFRA_UNEXPECTED_ERROR", { detail: error instanceof Error ? error.message : String(error) }, { cause: error }));
        } finally {
            this.syncBusy.release();
            this.abortRegistry.unregister(ABORT_KEY.cloudSync("local"), abortScope);
            abortScope.dispose();
        }
    }

    /** 读取远端 rev（desktop getLocalStatus 内联段与 mobile readRemoteRev 小镜像并入）：head 不存在按 0 收；解析失败沿 `Result.err`（两端壳自行降级 undefined/0）。 */
    async readRemoteRev(): Promise<Result<number, AppError>> {
        const cfg = await this.deps.config.getConfig();
        if (!cfg.ok) return Result.err(cfg.error);
        const built = await this.deps.config.buildStorageConfig();
        if (!built.ok) return Result.err(built.error);
        const storage = this.deps.createStorage(built.value);
        const key = CloudSyncPaths.statusKey(cfg.value.pathPrefix || "novel-master/sync/");
        const head = await storage.head(key);
        if (!head.exists) return Result.ok(0);
        const { body } = await storage.get(key);
        let parsed: unknown;
        try {
            parsed = JSON.parse(new TextDecoder().decode(body));
        } catch (error) {
            return Result.err(new AppError("CLOUD_SYNC_INVALID_STATUS", { descriptor: { key: "error.cloud_sync.invalid_status.unparseable" } }, { cause: error }));
        }
        const validated = CloudSyncStatusParser.parse(parsed);
        if (!validated.ok) return Result.err(validated.error);
        return Result.ok(validated.value.rev);
    }
}
