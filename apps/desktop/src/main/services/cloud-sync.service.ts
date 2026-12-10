/**
 * Desktop 云同步服务：核心 CloudSyncService 的桌面壳（service-rules R12）。
 *
 * 配置读写 / 连接测试 / 远端 rev 读取 / 取消是一行转调核心服务成员（业务编排
 * 住核心 config manager / flow manager：互斥、`ABORT_KEY.cloudSync` 登记、记账、
 * `DB_BACKUP_REPLACE_INCOMPLETE` 换代时序、readRemoteRev 编排全部下沉）；pull/push
 * 由本壳组装协调器平台依赖（storage / dbSync / 哈希 / 临时路径 / 换代重建回调，
 * 与核心 port 的「协调器依赖由调用方注入」口径同形）后一行转调核心 syncNow。
 *
 * 平台 IO 端口（SKSP SK 闭包解析、S3 存储组装、HeadBucket→ListObjectsV2 探针
 * 与错误映射）由 {@link createDesktopCloudSyncStorageIo} 提供，装配段
 * （create-desktop-runtime）用它造 `DesktopCloudSyncSeams` 存 runtime 契约字段。
 *
 * @module services/cloud-sync.service
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppError, AppErrorOps, Concurrency, ErrorGuards, RequestAbort, Result, type Interrupt } from "@novel-master/core/common";
import { AbortError } from "@novel-master/core/common";
import type { CloudSyncService as CoreCloudSyncService } from "@novel-master/core/service/cloud-sync";
import { CloudSyncRecordedResult, type CloudSyncConfigInput, type CloudSyncStorageConfig, type CloudSyncTestOutcome } from "@novel-master/core/model/cloud-sync";
import type { ObjectStoragePort } from "@novel-master/core/driver/cloud-sync";
import type { SecretStore } from "@novel-master/core/driver/sksp";
import { S3ObjectStorage } from "@novel-master/cloud-sync-driver-s3";
import type { S3StorageConfig } from "@novel-master/cloud-sync-driver-s3";
import { HeadBucketCommand, ListObjectsV2Command, S3Client, type S3ClientConfig } from "@aws-sdk/client-s3";
import type { DesktopNovelMasterRuntime } from "../runtime/desktop-runtime-singleton.js";
import type { CloudSyncConfigDto } from "../../../shared/ipc-types.js";
import { agentActivityService as agentActivity } from "@novel-master/core/service/agent";
import { coreT } from "../../../shared/logic/core-i18n.js";
import { maintenanceBusy } from "./db-maintenance-busy.js";

export type CloudSyncLocalStatusDto = {
    configured: boolean;
    deviceId?: string;
    deviceLabel?: string;
    lastSyncedRev: number;
    remoteRev?: number;
    lastPullAt?: string;
    lastPushAt?: string;
    lastPullResult?: string;
    lastPushResult?: string;
    suggestsPull: boolean;
    syncBusy: boolean;
    agentActive: boolean;
    /** 数据清理（VACUUM）进行中：期间禁用同步操作。 */
    maintenanceBusy: boolean;
};

/**
 * 云同步执行窗口（pull/push 互斥；计数实现与 db-maintenance-busy 同源）。
 * 单实例计数与旧布尔等价：`if (syncBusy.isBusy())` 守卫保证不会嵌套 acquire。
 */
/** 云同步（pull/push）是否进行中：供数据清理等数据库操作的入口守卫使用。 */
export const syncBusy: ReturnType<typeof Concurrency.createBusyFlag> = Concurrency.createBusyFlag();

/** SKSP 引用：S3 Secret Access Key（红线 R1：与核心 config manager 逐字同值）。 */
const CLOUD_SYNC_SECRET_REF = "cloud-sync/s3-secret-key";

/** syncNow 平台存储组装口：由非密字段组装 S3 存储客户端；SK 明文经装配期闭包（secretStore）解析，缺收 `CLOUD_SYNC_NOT_CONFIGURED`。 */
export type DesktopCloudSyncStorageCreate = (base: { endpoint: string; bucket: string; region: string; accessKeyId: string; forcePathStyle?: boolean }) => Promise<Result<ObjectStoragePort, AppError>>;

/** 核心探针端口形状（CloudSyncServiceFactory 的 probeStorage 实参）。 */
export type DesktopCloudSyncStorageProbe = (config: CloudSyncStorageConfig) => Promise<Result<CloudSyncTestOutcome, AppError>>;

/** 云同步装配缝（create-desktop-runtime 经 {@link DesktopCloudSyncIo.createDesktopCloudSyncStorageIo} 组装后存 runtime 契约字段）：核心服务实例 + pull/push 用的存储组装口。 */
export type DesktopCloudSyncSeams = {
    service: CoreCloudSyncService;
    createStorage: DesktopCloudSyncStorageCreate;
};

/** 按完整 S3 配置组装 Node 端存储客户端（大快照走文件路径，避免一次性读入内存——A-26）。 */
function buildNodeStorage(config: S3StorageConfig): ObjectStoragePort {
    const nodeFileSystem = {
        readFile: (path: string) => readFile(path),
        writeFile: (path: string, bytes: Uint8Array) => writeFile(path, bytes),
    };
    return S3ObjectStorage.create(config, { fileSystem: nodeFileSystem });
}

// nm-style: keep-public — 桌面云同步存储 IO 装配缝的收口 namespace（裸函数 gate p24）。
// nm-style: keep-namespace — 持模块私有常量（SKSP ref）与 TS namespace 的声明合并形态；object namespace 无私有成员面，转换会扩大公开面。
export namespace DesktopCloudSyncIo {
    /**
     * 组装桌面端云同步存储 IO 平台端口（装配段接缝）：
     *
     * - `createStorage`：核心 CloudSyncServiceFactory 的工厂端口形状——readRemoteRev
     *   编排用，config 已由核心 buildStorageConfig 组齐（含 SK 明文），直接组装；
     * - `createStorageWithLocalSecret`：syncNow 平台依赖组装口——SK 经装配期闭包
     *   （secretStore）解析，缺收 `CLOUD_SYNC_NOT_CONFIGURED`（与旧 buildCoordinator
     *   的「secret 空 → CLOUD_SYNC_NOT_CONFIGURED」同文案同通道）；
     * - `probeStorage`：连接测试探针（HeadBucket 直探 → ListObjectsV2 兜底），存储侧
     *   故障映射保留在两端实现（core 探针端口口径）。
     */
    // nm-style: keep-public — 装配缝收口（p24 裸函数 gate 的 namespace 形态）：唯一调用点 create-desktop-runtime.ts:106 是装配面，函数体 60 行闭包（SKSP 解析 + 探针错误映射）内联会散进 runtime 装配段。
    export function createDesktopCloudSyncStorageIo(deps: { secretStore: SecretStore }): { createStorage: (config: CloudSyncStorageConfig) => ObjectStoragePort; createStorageWithLocalSecret: DesktopCloudSyncStorageCreate; probeStorage: DesktopCloudSyncStorageProbe } {
        const createStorage = (config: CloudSyncStorageConfig): ObjectStoragePort => {
            const storageConfig: S3StorageConfig = {
                endpoint: config.endpoint,
                region: config.region,
                bucket: config.bucket,
                accessKeyId: config.accessKeyId,
                secretAccessKey: config.secretAccessKey,
                forcePathStyle: config.forcePathStyle,
            };
            return buildNodeStorage(storageConfig);
        };
        const createStorageWithLocalSecret: DesktopCloudSyncStorageCreate = async (base) => {
            const secret = await deps.secretStore.get(CLOUD_SYNC_SECRET_REF);
            if (secret == null || secret.length === 0) return Result.err(new AppError("CLOUD_SYNC_NOT_CONFIGURED", { detail: "请先配置云存储" }));
            return Result.ok(buildNodeStorage({ endpoint: base.endpoint, bucket: base.bucket, region: base.region, accessKeyId: base.accessKeyId, secretAccessKey: secret, forcePathStyle: base.forcePathStyle }));
        };
        const probeStorage: DesktopCloudSyncStorageProbe = async (config) => {
            const s3Config: S3StorageConfig = {
                endpoint: config.endpoint,
                region: config.region,
                bucket: config.bucket,
                accessKeyId: config.accessKeyId,
                secretAccessKey: config.secretAccessKey,
                forcePathStyle: config.forcePathStyle,
            };
            const clientConfig: S3ClientConfig = {
                region: s3Config.region || "us-east-1",
                endpoint: s3Config.endpoint,
                credentials: { accessKeyId: s3Config.accessKeyId, secretAccessKey: s3Config.secretAccessKey },
                forcePathStyle: s3Config.forcePathStyle ?? false,
            };
            const client = new S3Client(clientConfig);
            try {
                await client.send(new HeadBucketCommand({ Bucket: s3Config.bucket }));
                return Result.ok({ via: "HeadBucket" });
            } catch (headError) {
                try {
                    await client.send(new ListObjectsV2Command({ Bucket: s3Config.bucket, MaxKeys: 1 }));
                    return Result.ok({ via: "ListObjectsV2" });
                } catch (listError) {
                    // 存储侧故障（未知通道，core CloudSyncError 体系）中的 CLOUD_SYNC 域
                    // AppError 原样沿 Result 上行（handler 按 `!r.ok` 转码）；错误映射内联自原 mapStorageError。
                    const error = listError ?? headError;
                    if (AppErrorOps.is(error) && ErrorGuards.domainOf(error.code) === "CLOUD_SYNC") return Result.err(error);
                    const message = error instanceof Error ? error.message : String(error);
                    const lower = message.toLowerCase();
                    if (lower.includes("access denied") || lower.includes("invalidaccesskeyid") || lower.includes("signaturedoesnotmatch") || lower.includes("403")) {
                        return Result.err(new AppError("CLOUD_SYNC_AUTH", { detail: "云存储凭据无效或权限不足" }, { cause: error }));
                    }
                    if (lower.includes("network") || lower.includes("timeout") || lower.includes("econnrefused") || lower.includes("enotfound")) {
                        return Result.err(new AppError("CLOUD_SYNC_NETWORK", { detail: "无法连接云存储，请检查网络与 Endpoint" }, { cause: error }));
                    }
                    return Result.err(new AppError("CLOUD_SYNC_NETWORK", { detail: message }, { cause: error }));
                }
            }
        };
        return { createStorage, createStorageWithLocalSecret, probeStorage };
    }
}

class DesktopCloudSyncService {
    /**
   * 记账值 → 用户文案（核心 flow 记「结果枚举 + 可选明细」，结果位是 mobile B4
   * 底账的 'success' / 'already_up_to_date' / 'error' / 'cancelled'；mobile 在
   * UI 层按枚举转译 CloudSyncStorageScreen.formatSyncResultLabel，desktop 的
   * last_pull_result 模板槽直接拼字符串，转译放本壳 getLocalStatus 收窄处，
   * 两端口径一致）。读侧经 CloudSyncRecordedResult.parse 兼容三代旧值：裸枚举、
   * `<枚举>:<明细>`（核心新形态，明细是记账时错误的 message 数据）、本壳旧版
   * 落库的中文文案「成功：… / 失败：…」（遗留文案原样透传，逐字等于写入时）。
   * 'success' 带 rev（拉/推成功的读数就是 lastSyncedRev）；'already_up_to_date'
   * 沿测试契约「成功：已是最新」；'error' 与 'cancelled' 拼回旧版原文案
   * 「失败：<明细>」（旧壳取消也走失败分支记账，明细为 AbortError message）；
   * 明细缺省（旧库裸枚举）退 i18n 通用「失败」；undefined 原样（无记账）。
   */
    private static translateRecordedResult(result: string | undefined, syncedRev: number, verb: "pull" | "push"): string | undefined {
        const parsed = CloudSyncRecordedResult.parse(result);
        if (parsed == null) return undefined;
        if (parsed.result === "success") return verb === "pull" ? `成功：已同步至 rev ${syncedRev}` : `成功：已推送至 rev ${syncedRev}`;
        if (parsed.result === "already_up_to_date") return "成功：已是最新";
        if (parsed.result === "error" || parsed.result === "cancelled") return parsed.detail != null ? `失败：${parsed.detail}` : coreT({ key: "ui.cloud_sync.result_fail" });
        return parsed.result;
    }

    /**
   * 构造时传入的 runtime 对象本身。
   *
   * 单例按 runtime 身份换代：rebootstrap 产生的是**新 runtime 对象**
   * （desktop-runtime-singleton 每次重建都 new 出来），身份比较天然成立，
   * 无需任何调用点配合——本地备份导入（handlers/backup.ts）那条 rebootstrap
   * 路径因此也被自动覆盖。service 整体按代重建后 `this.runtime` 恒为当代
   * runtime，故不另设 `currentRuntime()` 访问器（避免「读哪一份」二义）。
   */
    private readonly runtimeIdentity: object;
    private readonly runtime: DesktopNovelMasterRuntime;
    /** 核心云同步服务（runtime 契约字段，装配段经 CloudSyncServiceFactory 造）。 */
    private readonly cloudSync: CoreCloudSyncService;
    /** syncNow 平台存储组装口（runtime 装配缝，SK 经装配期闭包解析）。 */
    private readonly createStorage: DesktopCloudSyncStorageCreate;

    constructor(runtime: DesktopNovelMasterRuntime) {
        this.runtime = runtime;
        this.runtimeIdentity = runtime;
        this.cloudSync = runtime.cloudSyncSeams.service;
        this.createStorage = runtime.cloudSyncSeams.createStorage;
    }

    /** 配置全量读口：核心 config 单一真源，收窄成 IPC DTO 形状（不含记账字段）。 */
    async getConfig(): Promise<Result<CloudSyncConfigDto, AppError>> {
        const config = await this.cloudSync.getConfig();
        if (!config.ok) return Result.err(config.error);
        const cfg = config.value;
        return Result.ok({
            endpoint: cfg.endpoint,
            bucket: cfg.bucket,
            region: cfg.region,
            pathPrefix: cfg.pathPrefix,
            accessKeyId: cfg.accessKeyId,
            forcePathStyle: cfg.forcePathStyle,
            deviceId: cfg.deviceId,
            deviceLabel: cfg.deviceLabel,
            hasSecretKey: cfg.hasSecretKey,
            enabled: cfg.enabled,
        });
    }

    /**
   * 本机同步记账直通（R12 换代记账通道）：一行转调当代核心服务 patchLocalStatus。
   * flow manager 换代重建后的记账经 buildCoordinator deps 的活引用回调走到本成员
   * ——调用期现取当代壳（单例按 runtime 身份换代），拿到的必是当代核心 config，
   * 不再拿旧代连接（CONNECTION_CLOSED 把已完成的拉取记成失败、rev 永不推进）。
   */
    async patchLocalStatus(patch: { lastSyncedRev?: number; lastPullAt?: string; lastPushAt?: string; lastPullResult?: string; lastPushResult?: string }): Promise<void> {
        await this.cloudSync.patchLocalStatus(patch);
    }

    /**
   * 本实例是否属于该 runtime 那一代（单例按身份换代用）。
   *
   * nm-style: keep-public — 类外单例换代判定入口；比较对象是 private runtimeIdentity，
   * 内联需把身份字段暴露给调用方，破坏「按代重建」不变量。
   */
    isForRuntime(runtime: DesktopNovelMasterRuntime): boolean {
        return this.runtimeIdentity === runtime;
    }

    /** 保存配置：核心 saveConfig（四项校验 + UUIDv4 设备号 + 前缀归一 + SKSP 写），IPC 通道返回 void。 */
    async setConfig(input: CloudSyncConfigInput): Promise<Result<void, AppError>> {
        const saved = await this.cloudSync.saveConfig(input);
        return saved.ok ? Result.ok(undefined) : Result.err(saved.error);
    }

    /** enabled 键写入（desktop-only 链路，A12 口径）：核心 setEnabled 成员。 */
    async setEnabled(enabled: boolean): Promise<void> {
        await this.cloudSync.setEnabled(enabled);
    }

    /** nm-style: keep-public — IPC handler 的云连接测试入口；探测编排与错误映射在核心（探针平台段经装配注入），本壳只转调并保持 IPC void 通道。 */
    async testConnection(): Promise<Result<void, AppError>> {
        const tested = await this.cloudSync.testConnection();
        return tested.ok ? Result.ok(undefined) : Result.err(tested.error);
    }

    /** nm-style: keep-public — IPC handler 的状态聚合入口；聚合核心配置/远端 rev 与端上 agentActive/maintenanceBusy/syncBusy 状态，handler 不持有这些依赖。 */
    async getLocalStatus(): Promise<Result<CloudSyncLocalStatusDto, AppError>> {
        const config = await this.cloudSync.getConfig();
        if (!config.ok) return Result.err(config.error);
        const cfg = config.value;
        const configured = cfg.enabled && cfg.endpoint.trim().length > 0 && cfg.bucket.trim().length > 0 && cfg.accessKeyId.trim().length > 0 && cfg.deviceId.trim().length > 0 && cfg.hasSecretKey;
        const agentActive = agentActivity.isActive();

        let remoteRev: number | undefined;
        if (configured) {
            // 已知失败与旧 throw→catch 同路径收成 undefined（错误通道迁移四期）：readRemoteRev
            // 编排在核心 flow manager（head 不存在按 0 收、解析失败沿 Result.err），本壳按旧
            // 口径把已知失败与 storage 端口的 throw 通道（S3 SDK 异常）一并降级 undefined。
            try {
                const remote = await this.cloudSync.readRemoteRev();
                remoteRev = remote.ok ? remote.value : undefined;
            } catch {
                remoteRev = undefined;
            }
        }

        const lastSyncedRev = cfg.lastSyncedRev;
        const suggestsPull = remoteRev != null && remoteRev > lastSyncedRev;

        return Result.ok({
            configured,
            deviceId: cfg.deviceId || undefined,
            deviceLabel: cfg.deviceLabel || undefined,
            lastSyncedRev,
            remoteRev,
            lastPullAt: cfg.lastPullAt || undefined,
            lastPushAt: cfg.lastPushAt || undefined,
            lastPullResult: DesktopCloudSyncService.translateRecordedResult(cfg.lastPullResult, lastSyncedRev, "pull"),
            lastPushResult: DesktopCloudSyncService.translateRecordedResult(cfg.lastPushResult, lastSyncedRev, "push"),
            suggestsPull,
            syncBusy: syncBusy.isBusy(),
            agentActive,
            maintenanceBusy: maintenanceBusy.isBusy(),
        });
    }

    /**
   * 拉取并导入远端快照。
   *
   * 编排（互斥/取消登记/记账/换代时序）在核心 flow manager：本壳做端上调度
   * （syncBusy 入口预检与令牌，db-maintenance 守卫读同一令牌）+ 平台依赖组装
   * （{@link buildCoordinator}）+ 一行转调核心 syncNow。换代重建经
   * `onDatabaseReplaced` 回调（rebootstrap）交核心在「换库 → 重建 → 记账 →
   * 放令牌」时序中驱动，记账不再由桌面侧补写。
   *
   * 取消以 AbortError 沿异常通道原样上抛（AbortError 不是 AppError，不入
   * Result.err），handler 边界经 FormatIpcError 映射 IPC_ABORTED——与旧
   * RunScope cancelled 分支同语义。
   */
    async pull(options?: { readonly checkpoint?: () => Interrupt | null }): Promise<Result<{ rev: number; databaseReplaced: boolean }, AppError>> {
        if (syncBusy.isBusy()) {
            return Result.err(new AppError("CLI_INVALID_ARGUMENT", { detail: "云同步进行中，请稍后再试" }));
        }
        syncBusy.acquire();
        let exportTempPath: string | undefined;
        let importTempPath: string | undefined;
        try {
            const built = await this.buildCoordinator(storageOverrideSlot.current);
            if (!built.ok) return Result.err(built.error);
            exportTempPath = built.value.exportTempPath;
            importTempPath = built.value.importTempPath;
            const pulled = await this.cloudSync.syncNow({ kind: "pull", deps: built.value.deps, options: { lastSyncedRev: built.value.lastSyncedRev, ...(options?.checkpoint != null ? { checkpoint: options.checkpoint } : {}) } });
            // ALREADY_UP_TO_DATE 已由核心 flow 早返回收口（alreadyUpToDate，rev=本机
            // lastSyncedRev、databaseReplaced=false），记账也在核心；本壳只把已升级的
            // 返回形状收窄回 IPC 契约形状。
            if (!pulled.ok) return Result.err(pulled.error);
            return Result.ok({ rev: pulled.value.rev, databaseReplaced: pulled.value.databaseReplaced });
        } catch (error) {
            // nm-throw: keep — 本项目 IPC 取消约定（P4 协议）：取消以 AbortError 原样
            // 上抛（核心 flow 的取消终态通道），handler 边界 FormatIpcError 映射 IPC_ABORTED；
            // 不是取消的未知异常包 INFRA_UNEXPECTED_ERROR 沿 Result 上行（与旧 catch 同款）。
            if (RequestAbort.isAbortLikeError(error)) throw error;
            const detail = error instanceof Error ? error.message : String(error);
            return Result.err(error instanceof AppError ? error : new AppError("INFRA_UNEXPECTED_ERROR", { detail }, { cause: error }));
        } finally {
            syncBusy.release();
            if (exportTempPath != null) {
                await unlink(exportTempPath).catch(() => undefined);
            }
            if (importTempPath != null) {
                await unlink(importTempPath).catch(() => undefined);
            }
        }
    }

    async push(options?: { forceOverwriteRemote?: boolean; readonly checkpoint?: () => Interrupt | null }): Promise<Result<{ rev: number }, AppError>> {
        if (syncBusy.isBusy()) {
            return Result.err(new AppError("CLI_INVALID_ARGUMENT", { detail: "云同步进行中，请稍后再试" }));
        }
        syncBusy.acquire();
        let exportTempPath: string | undefined;
        let importTempPath: string | undefined;
        try {
            const built = await this.buildCoordinator(storageOverrideSlot.current);
            if (!built.ok) return Result.err(built.error);
            exportTempPath = built.value.exportTempPath;
            importTempPath = built.value.importTempPath;
            const pushed = await this.cloudSync.syncNow({ kind: "push", deps: built.value.deps, options: { lastSyncedRev: built.value.lastSyncedRev, forceOverwriteRemote: options?.forceOverwriteRemote, ...(options?.checkpoint != null ? { checkpoint: options.checkpoint } : {}) } });
            // 记账（lastSyncedRev/lastPushAt/lastPushResult）在核心 flow 收口，本壳零补写。
            if (!pushed.ok) return Result.err(pushed.error);
            return Result.ok({ rev: pushed.value.rev });
        } catch (error) {
            // nm-throw: keep — 同 pull：取消 AbortError 原样上抛给 handler 边界转 IPC_ABORTED。
            if (RequestAbort.isAbortLikeError(error)) throw error;
            const detail = error instanceof Error ? error.message : String(error);
            return Result.err(error instanceof AppError ? error : new AppError("INFRA_UNEXPECTED_ERROR", { detail }, { cause: error }));
        } finally {
            syncBusy.release();
            if (exportTempPath != null) {
                await unlink(exportTempPath).catch(() => undefined);
            }
            if (importTempPath != null) {
                await unlink(importTempPath).catch(() => undefined);
            }
        }
    }

    /**
   * 组装协调器平台依赖（storage / dbSync / 哈希 / 临时路径 / 换代重建回调）。
   *
   * 非密字段经核心服务读口校验（五项齐才算已配置，与核心 isConfigured 同口径）；
   * SK 明文经装配缝闭包解析（{@link DesktopCloudSyncStorageCreate}）。
   *
   * @param storageOverride 仅测试用：注入内存版 storage。desktop 测试基座是
   *   node:test 零 mock 设施，没有可注入的 S3 客户端缝，不加这个参数就做不出
   *   「真库 + 内存远端」的端到端断言。
   */
    private async buildCoordinator(storageOverride?: ObjectStoragePort): Promise<
        Result<
            {
                deps: Parameters<CoreCloudSyncService["syncNow"]>[0]["deps"];
                lastSyncedRev: number;
                exportTempPath: string;
                importTempPath: string;
            },
            AppError
        >
    > {
        const publicConfig = await this.cloudSync.getConfig();
        if (!publicConfig.ok) return Result.err(publicConfig.error);
        if (
            publicConfig.value.endpoint.trim().length === 0 ||
            publicConfig.value.bucket.trim().length === 0 ||
            publicConfig.value.accessKeyId.trim().length === 0 ||
            publicConfig.value.deviceId.trim().length === 0
        ) {
            return Result.err(new AppError("CLOUD_SYNC_NOT_CONFIGURED", { detail: "请先配置云存储" }));
        }
        const storage: Result<ObjectStoragePort, AppError> = storageOverride != null ? Result.ok(storageOverride) : await this.createStorage({ endpoint: publicConfig.value.endpoint, bucket: publicConfig.value.bucket, region: publicConfig.value.region, accessKeyId: publicConfig.value.accessKeyId, forcePathStyle: publicConfig.value.forcePathStyle });
        if (!storage.ok) return Result.err(storage.error);

        const runtime = this.runtime;
        const stamp = Date.now();
        const exportTempPath = join(tmpdir(), `nm-cloud-sync-export-${stamp}.nmbackup`);
        const importTempPath = join(tmpdir(), `nm-cloud-sync-import-${stamp}.nmbackup`);

        const dbSync = {
            isAgentActive: () => agentActivity.isActive(),
            exportSnapshotToPath: async (destPath: string) => {
                const { DbBackupService } = await import("./db-backup.service.js");
                const exported = await DbBackupService.exportToPath(runtime, destPath);
                // nm-throw: keep — 本项目 core 端口契约：DbSyncPort.exportSnapshotToPath 无返回通道（只有 throw 一条异常通道）；checkpoint 未完成时导出以 failed 返回且不产出文件，
                // 不抛会让依赖方 core 协调器对不存在的文件 stat、报成 ENOENT。
                if (exported.kind === "failed") throw exported.error;
                if (exported.kind !== "completed") throw AbortError.create(); // nm-throw: keep — 本项目 core 端口契约——DbSyncPort.exportSnapshotToPath 无返回通道，取消只能以 AbortError 抛给依赖方 core 协调器收编
            },
            importSnapshot: async (bytes: Uint8Array) => {
                const { DbBackupService } = await import("./db-backup.service.js");
                // 必须 return：不 return 完全合法、零类型错误，但运行时
                // databaseReplaced === undefined ⇒ handler 永不 rebootstrap ⇒ P0 原样复发。
                // 已知失败与「已换代但收尾失败」（DB_BACKUP_REPLACE_INCOMPLETE）全沿 Result
                // 通道交给 coordinator（error-matrix-final R2：导入面全链路纯 Result）。
                return DbBackupService.importFromBytes(bytes);
            },
            importSnapshotFromPath: async (path: string) => {
                const { DbBackupService } = await import("./db-backup.service.js");
                return DbBackupService.importFromPath(path);
            },
        };

        return Result.ok({
            deps: {
                storage: storage.value,
                dbSync,
                pathPrefix: publicConfig.value.pathPrefix,
                deviceId: publicConfig.value.deviceId,
                exportTempPath,
                importTempPath,
                computeSha256Hex: (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex"),
                hashSnapshotFile: async (path: string): Promise<string> =>
                    new Promise((resolve, reject) => {
                        const hash = createHash("sha256");
                        const stream = createReadStream(path, { highWaterMark: 512 * 1024 });
                        stream.on("data", (chunk) => hash.update(chunk));
                        stream.on("end", () => resolve(hash.digest("hex")));
                        stream.on("error", reject);
                    }),
                readSnapshotBytes: async (path: string) => readFile(path),
                getSnapshotBytes: async (path: string) => {
                    const info = await stat(path);
                    return info.size;
                },
                onDatabaseReplaced: async () => {
                    // 换库窗口后的 runtime 重建（「换库 → 重建 → 记账 → 放令牌」时序的第二步，
                    // 由核心 flow manager 驱动）；重建失败沿异常上行，核心按换代失败口径收口。
                    const { DesktopRuntimeSingleton } = await import("../runtime/desktop-runtime-singleton.js");
                    const rebuilt = await DesktopRuntimeSingleton.rebootstrap();
                    // nm-throw: keep — 本项目 core 端口契约：DbSyncPort.onDatabaseReplaced 无失败通道（只有异常一条通道），重建失败必须以异常上抛给核心 flow manager 的换代时序收口（与上方 exportSnapshotToPath 的 keep 同族）。
                    if (!rebuilt.ok) throw rebuilt.error;
                },
                patchLocalStatus: async (patch) => {
                    // 记账活引用（R12 换代时序第三步）：重建后本调用栈持有的还是旧代
                    // 实例，构造期 config manager 绑旧连接——经壳单例现取当代实例记账
                    // （nm:core port 的 patchLocalStatus 直通成员），nm-throw keep 同族：
                    // 该通道无失败通道，重建失败等异常沿异常通道交核心 flow 收口。
                    const current = await CloudSyncService.get();
                    // nm-throw: keep — 本项目 core 端口契约：DbSyncPort.patchLocalStatus 无失败通道（只有异常一条通道），装配缺失/服务换代失败必须以异常上抛给核心 flow manager 的记账收口。
                    if (!current.ok) throw current.error;
                    await current.value.patchLocalStatus(patch);
                },
            },
            lastSyncedRev: publicConfig.value.lastSyncedRev,
            exportTempPath,
            importTempPath,
        });
    }
}

/**
 * 测试用：让 pull 走注入的 storage（内存版远端）。
 *
 * desktop 测试基座是 node:test 零 mock 设施，而 S3 客户端是在
 * `buildCoordinator` 内部现场构造的，没有可 patch 的缝 ⇒ 端到端断言
 * （真库 + 内存远端）只能靠这个注入点。传 null 恢复生产路径。
 */
/** 测试注入槽（模块内 holder，对象管理）：current = 生效的 storage 覆盖（undefined = 生产路径）。 */
const storageOverrideSlot = { current: undefined as ObjectStoragePort | undefined };

/**
 * 云同步单例——**与 runtime 同寿命；runtime 换代时必须重建**。
 *
 * 旧实现只在首次构造时用 runtime，此后每次调用虽然都取新 runtime
 * 却不更新，于是 rebootstrap 之后拿到的是「新 runtime 外面套着旧 service」：
 * 旧 service 绑旧连接、buildCoordinator 里的 dbSync 用的也是
 * 旧 runtime ⇒ 面板全线 `CONNECTION_CLOSED` 直到重启应用。
 * 现在按 runtime 对象身份比较换代，两条 rebootstrap 生产路径（pull 之后、
 * 本地备份导入之后）都被自动覆盖。
 */
/** 单例槽（模块内 holder，对象管理）：与 runtime 同寿命，换代时整槽重建（见上）。 */
const serviceSlot = { current: undefined as DesktopCloudSyncService | undefined };

export const CloudSyncService = {
    setStorageOverrideForTest(storage: ObjectStoragePort | null): void {
        storageOverrideSlot.current = storage ?? undefined;
    },

    async get(): Promise<Result<DesktopCloudSyncService, AppError>> {
        const { DesktopRuntimeSingleton } = await import("../runtime/desktop-runtime-singleton.js");
        const built = await DesktopRuntimeSingleton.get();
        if (!built.ok) return Result.err(built.error);
        const runtime = built.value;
        if (serviceSlot.current == null || !serviceSlot.current.isForRuntime(runtime)) {
            serviceSlot.current = new DesktopCloudSyncService(runtime);
        }
        return Result.ok(serviceSlot.current);
    },

    /** 测试用：重置单例与忙碌状态 */
    resetForTest(): void {
        serviceSlot.current = undefined;
        syncBusy.resetForTest();
        storageOverrideSlot.current = undefined;
    },
} as const;
