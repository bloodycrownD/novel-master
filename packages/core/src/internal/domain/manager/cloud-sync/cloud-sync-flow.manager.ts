/**
 * 云同步流程管理器：pull/push 的记账、`syncBusy` 互斥、任务取消登记与
 * `DB_BACKUP_REPLACE_INCOMPLETE` 换代时序、readRemoteRev 编排
 * （service-rules R12；mobile cloud-sync-coordinator 的 B4 注释契约 :283-292 随迁）。
 *
 * 契约顺序（B4 :283-292 原文）：**换库 → 等重建完成 → 记账 → 再放互斥令牌**。
 * 换库由协调器 pull 内的导入函数完成，它会关掉旧连接；`deps.onDatabaseReplaced`
 * 只表达「重建完成」、不回传对象——记账经 {@link CloudSyncFlowManager.recordPatch}
 * 优先走 syncNow deps 的 `patchLocalStatus` 活引用（调用方每次现组装，当代服务槽，
 * 重建后读到的一律是新代 config manager）；缺省回落构造期绑定的 config manager。
 * 若换代后仍用旧代连接记账（重建失败或未重建）会抛 `CONNECTION_CLOSED`，
 * 且抛错发生在记录成功之前，把已完成的拉取记成失败，rev 永不推进。
 *
 * 令牌纪律：**令牌在 acquire 之后的第一个 `await` 之前，必须已被 `try` 覆盖**
 * ——acquire 与 try 之间不允许出现任何可抛表达式。
 *
 * @module domain/manager/cloud-sync/cloud-sync-flow.manager
 */

import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Concurrency } from "@/api/common/index.js";
import { ABORT_KEY } from "@/api/model/abort/abort-key.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { ObjectStorageRegistry } from "@/api/driver/cloud-sync.js";
import { AbortError } from "@/internal/infra/abort/create-abort-error.js";
import { RequestAbort } from "@/api/common/cancel/request-abort.js";
import { AbortRegistry } from "@/internal/domain/component/abort/abort-scope-registry.js";
import { AbortScopeFactory } from "@/internal/domain/component/abort/abort-scope-factory.js";
import { CloudSyncStatusParser } from "@/internal/domain/component/cloud-sync/cloud-sync-status-parser.js";
import { CloudSyncCoordinator, type CloudSyncCoordinatorDeps, type PullOptions, type PullResult, type PushOptions } from "@/internal/infra/cloud-sync/impl/cloud-sync-coordinator.js";
import { CloudSyncPaths } from "@/internal/infra/cloud-sync/logic/paths.js";
import { CloudSyncRecordedResult } from "@/api/model/cloud-sync/cloud-sync-record.js";
import type { CloudSyncStatus } from "@/api/model/cloud-sync/cloud-sync-status.js";

/** status 文档解析函数（零件层纯规则经编排方注入，infra 引擎不向上引零件层——裁决 I）。 */
export type CloudSyncStatusJsonParser = (raw: unknown) => Result<CloudSyncStatus, AppError>;

/**
 * 云同步流程管理器：syncBusy 全局互斥、`ABORT_KEY.cloudSync(id)` 登记、记账与换代时序的唯一实现。
 */
export class CloudSyncFlowManager {
    /** 进程内 sync 互斥（pull ↔ push 串行；两端入口预检之外的唯一真互斥）。 */
    private readonly syncBusy = Concurrency.createBusyFlag();
    /** 任务取消登记（裁决②：登记表收核心内部；键空间 `ABORT_KEY.cloudSync` 不变，红线 R6）。 */
    private readonly abortRegistry = new AbortRegistry();

    /** 依赖构造参数改取值属性（对象装配拍板②）：config manager 经内部行取（无状态，依赖在类内行间取）、平台存储经 ObjectStorageRegistry.resolve() 取（cloudSyncStorage 条目退役）、status 解析函数直调零件层纯规则本体（静态零件不经登记表）。 */
    private get config() { return CoreContainer.get("cloudSyncConfigManager"); }

    /** 云同步平台存储驱动（cloudSyncStorage 条目退役后改经驱动登记表取；createStorage / probeStorage 形状与调用不变）。 */
    private get cloudSyncStorage() { return ObjectStorageRegistry.resolve(); }

    /** 取消在途同步任务：中止 `ABORT_KEY.cloudSync(id)` 登记的作用域（键不存在静默 no-op）。 */
    cancelSync(id: string): void {
        this.abortRegistry.abort(ABORT_KEY.cloudSync(id));
    }

    /** 组装协调器引擎依赖：平台 IO 端口之上补齐 status 解析函数（实例现造现用，进程内单例语义不变）。 */
    private buildCoordinator(deps: CloudSyncCoordinatorDeps): CloudSyncCoordinator {
        return new CloudSyncCoordinator({ ...deps, parseStatusJson: CloudSyncStatusParser.parse });
    }

    /**
     * 本机同步记账（patchLocalStatus 的唯一出口）：优先走 syncNow deps 的活引用
     * 通道——调用方每次现组装（当代服务槽），换代重建后记账拿到的是当代
     * config manager；缺省回落本类现造的 config manager（无状态、依赖行间取，
     * 取到的即当代连接——头注释「每次现取」契约的落地通道，两端装配应传活引用）。
     */
    private recordPatch(deps: CloudSyncCoordinatorDeps, patch: { lastSyncedRev?: number; lastPullAt?: string; lastPushAt?: string; lastPullResult?: string; lastPushResult?: string }): Promise<Result<void, AppError>> {
        return deps.patchLocalStatus != null ? deps.patchLocalStatus(patch) : this.config.patchLocalStatus(patch);
    }

    /** 从云端拉取快照并导入（互斥 → 登记 → 协调器 pull → 换代时序 → 记账）。 */
    async pull(deps: CloudSyncCoordinatorDeps, options: PullOptions): Promise<Result<PullResult & { alreadyUpToDate?: boolean }, AppError>> {
        const local = await this.config.getConfig();
        if (!local.ok) {
            return Result.err(local.error);
        }
        if (!(await this.config.isConfigured())) {
            return Result.err(new AppError("CLOUD_SYNC_NOT_CONFIGURED"));
        }

        if (this.syncBusy.isBusy()) {
            return Result.err(new AppError("AGENT_BUSY", { descriptor: { key: "error.cloud_sync.sync_busy" } }));
        }
        this.syncBusy.acquire();
        const abortScope = AbortScopeFactory.create();
        this.abortRegistry.register(ABORT_KEY.cloudSync("local"), abortScope);
        const now = new Date().toISOString();
        // 双取消源合并：调用方传入的阶段边界 checkpoint（desktop RunScope 边界）与
        // 本管理器登记的任务作用域（cancelSync 中止），任一命中即中断。
        const checkpoint = () => options.checkpoint?.() ?? abortScope.checkpoint();

        try {
            // 入口检查点：登记之后、进入协调器之前（UI 取消与启动的竞态窗口）。
            // 用合并 checkpoint（含调用方 checkpoint）——T-S15「入口前已 abort」的
            // caller 通道（旧 desktop RunScope 直传 scope 语义），不能只看任务作用域。
            if (checkpoint() != null) {
                throw AbortError.create();
            }
            const pulled = await this.buildCoordinator(deps).pull({ ...options, checkpoint });
            if (!pulled.ok) {
                if (AppErrorOps.is(pulled.error, "CLOUD_SYNC_ALREADY_UP_TO_DATE")) {
                    // 记账是旁路，让它失败，不要拿它污染主语义（.catch 是有意补的对称，CR cloudsync P2-3）。
                    await this.recordPatch(deps, { lastPullAt: now, lastPullResult: "already_up_to_date" }).catch(() => undefined);
                    return Result.ok({ rev: local.value.lastSyncedRev, databaseReplaced: false, alreadyUpToDate: true });
                }
                // 已换代但收尾失败（error-matrix-final R2）：重建优先于报错，不写注定失败的账。
                // 导入失败键（mobile importInvalidatedRuntime 同款）= 旧代连接已作废、必须重建 runtime。
                if ((pulled.error.key === "DB_BACKUP_REPLACE_INCOMPLETE" || pulled.error.key === "DB_BACKUP_IMPORT_FAILED") && deps.onDatabaseReplaced != null) {
                    await deps.onDatabaseReplaced().catch(() => undefined);
                }
                // 明细记 pulled.error.message（错误本身的数据，非展示文案）：desktop 面板
                // 的「失败：<明细>」原文案由端上按枚举 + 明细拼装（CloudSyncRecordedResult）。
                await this.recordPatch(deps, { lastPullAt: now, lastPullResult: CloudSyncRecordedResult.encode("error", pulled.error.message) }).catch(() => undefined);
                return Result.err(pulled.error);
            }
            const result = pulled.value;
            if (result.databaseReplaced) {
                // 先等重建完成，再记账：重建失败不掩盖原始错误（记账挂 .catch 的分支见下）。
                // 记账走 deps 活引用（recordPatch）——重建后构造期 config 已拿旧代连接。
                if (deps.onDatabaseReplaced != null) {
                    await deps.onDatabaseReplaced();
                }
                const recorded = await this.recordPatch(deps, { lastSyncedRev: result.rev, lastPullAt: now, lastPullResult: "success" });
                if (!recorded.ok) {
                    return Result.err(recorded.error);
                }
            } else {
                // 这条分支不换代（库没换、连接没关），记账直接走当前代。
                const recorded = await this.recordPatch(deps, { lastPullAt: now, lastPullResult: "already_up_to_date" });
                if (!recorded.ok) {
                    return Result.err(recorded.error);
                }
            }
            return Result.ok({ rev: result.rev, databaseReplaced: result.databaseReplaced, alreadyUpToDate: false });
        } catch (error) {
            if (RequestAbort.isAbortLikeError(error)) {
                // 取消不是错误：账本记 cancelled（不记 error），AbortError 原样上抛（不进错误映射）。
                // 明细记 abort 消息（旧桌面取消分支同款数据：`失败：Request aborted`）。
                await this.recordPatch(deps, { lastPullAt: now, lastPullResult: CloudSyncRecordedResult.encode("cancelled", error instanceof Error ? error.message : String(error)) }).catch(() => undefined);
                throw error;
            }
            if (error instanceof AppError && error.key === "DB_BACKUP_REPLACE_INCOMPLETE" && deps.onDatabaseReplaced != null) {
                // 库已换代但收尾失败：重建优先于报错；重建失败不掩盖原始错误。
                await deps.onDatabaseReplaced().catch(() => undefined);
            }
            const detail = error instanceof Error ? error.message : String(error);
            await this.recordPatch(deps, { lastPullAt: now, lastPullResult: CloudSyncRecordedResult.encode("error", detail) }).catch(() => undefined);
            return Result.err(error instanceof AppError ? error : new AppError("INFRA_UNEXPECTED_ERROR", { detail }, { cause: error }));
        } finally {
            this.syncBusy.release();
            this.abortRegistry.unregister(ABORT_KEY.cloudSync("local"), abortScope);
            abortScope.dispose();
        }
    }

    /** 推送本机快照到云端（互斥 → 登记 → 协调器 push → 记账；不触发换代重建）。 */
    async push(deps: CloudSyncCoordinatorDeps, options: PushOptions): Promise<Result<{ rev: number }, AppError>> {
        const local = await this.config.getConfig();
        if (!local.ok) {
            return Result.err(local.error);
        }
        if (!(await this.config.isConfigured())) {
            return Result.err(new AppError("CLOUD_SYNC_NOT_CONFIGURED"));
        }

        if (this.syncBusy.isBusy()) {
            return Result.err(new AppError("AGENT_BUSY", { descriptor: { key: "error.cloud_sync.sync_busy" } }));
        }
        this.syncBusy.acquire();
        const abortScope = AbortScopeFactory.create();
        this.abortRegistry.register(ABORT_KEY.cloudSync("local"), abortScope);
        const now = new Date().toISOString();
        const checkpoint = () => options.checkpoint?.() ?? abortScope.checkpoint();

        try {
            // 入口检查点：登记之后、进入协调器之前（UI 取消与启动的竞态窗口）。
            // 用合并 checkpoint（含调用方 checkpoint）——T-S15「入口前已 abort」的
            // caller 通道，与 pull 同口径。
            if (checkpoint() != null) {
                throw AbortError.create();
            }
            const pushed = await this.buildCoordinator(deps).push({ ...options, checkpoint });
            if (!pushed.ok) {
                // 明细记 pushed.error.message（同 pull：desktop「失败：<明细>」原文案的数据来源）。
                await this.recordPatch(deps, { lastPushAt: now, lastPushResult: CloudSyncRecordedResult.encode("error", pushed.error.message) }).catch(() => undefined);
                return Result.err(pushed.error);
            }
            const recorded = await this.recordPatch(deps, { lastSyncedRev: pushed.value.rev, lastPushAt: now, lastPushResult: "success" });
            if (!recorded.ok) {
                return Result.err(recorded.error);
            }
            return Result.ok({ rev: pushed.value.rev });
        } catch (error) {
            if (RequestAbort.isAbortLikeError(error)) {
                await this.recordPatch(deps, { lastPushAt: now, lastPushResult: CloudSyncRecordedResult.encode("cancelled", error instanceof Error ? error.message : String(error)) }).catch(() => undefined);
                throw error;
            }
            const detail = error instanceof Error ? error.message : String(error);
            await this.recordPatch(deps, { lastPushAt: now, lastPushResult: CloudSyncRecordedResult.encode("error", detail) }).catch(() => undefined);
            return Result.err(error instanceof AppError ? error : new AppError("INFRA_UNEXPECTED_ERROR", { detail }, { cause: error }));
        } finally {
            this.syncBusy.release();
            this.abortRegistry.unregister(ABORT_KEY.cloudSync("local"), abortScope);
            abortScope.dispose();
        }
    }

    /** 读取远端 rev（desktop getLocalStatus 内联段与 mobile readRemoteRev 小镜像并入）：head 不存在按 0 收；解析失败沿 `Result.err`（两端壳自行降级 undefined/0）。 */
    async readRemoteRev(): Promise<Result<number, AppError>> {
        const cfg = await this.config.getConfig();
        if (!cfg.ok) {
            return Result.err(cfg.error);
        }
        const built = await this.config.buildStorageConfig();
        if (!built.ok) {
            return Result.err(built.error);
        }
        const storage = this.cloudSyncStorage.createStorage(built.value);
        const key = CloudSyncPaths.statusKey(cfg.value.pathPrefix || "novel-master/sync/");
        const head = await storage.head(key);
        if (!head.exists) {
            return Result.ok(0);
        }
        const { body } = await storage.get(key);
        let parsed: unknown;
        try {
            parsed = JSON.parse(new TextDecoder().decode(body));
        } catch (error) {
            return Result.err(new AppError("CLOUD_SYNC_INVALID_STATUS", { descriptor: { key: "error.cloud_sync.invalid_status.unparseable" } }, { cause: error }));
        }
        const validated = CloudSyncStatusParser.parse(parsed);
        if (!validated.ok) {
            return Result.err(validated.error);
        }
        return Result.ok(validated.value.rev);
    }
}
