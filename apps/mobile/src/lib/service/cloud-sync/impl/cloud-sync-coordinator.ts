/**
 * Mobile 云同步流程（infra 引擎的端上壳）：组装协调器依赖（存储客户端经
 * createStorage 端口、blob-util 文件管线、@noble/hashes 分块哈希、临时路径、
 * dbSync 快照通道、换代回调）后一行转调核心 `CloudSyncService.syncNow`——互斥
 * （syncBusy）、取消登记（ABORT_KEY.cloudSync）、记账与
 * `DB_BACKUP_REPLACE_INCOMPLETE` 换代时序全部住核心 flow manager（service-rules
 * B4）。只给本域服务内部使用（登记行 cloudSyncFlowManager，impl/cloud-sync.service
 * 经行现取）；返回值契约住 `@/lib/model/cloud-sync/cloud-sync-transfer`。
 *
 * @module lib/service/cloud-sync/impl/cloud-sync-coordinator
 */
import type {CloudSyncCoordinatorDeps} from '@novel-master/core/service/cloud-sync';
import type {CloudSyncConfig} from '@novel-master/core/model/cloud-sync';
import {AbortError, Path, RequestAbort, Result} from '@novel-master/core/common';
import type {AppError} from '@novel-master/core/common';
import ReactNativeBlobUtil from 'react-native-blob-util';
import {Buffer} from 'buffer';
import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import {Container} from '@/lib/container';
import {CloudSyncProgressLog, type CloudSyncProgress} from './cloud-sync-progress-log';
import {CloudSyncPlatformIo} from './cloud-sync-platform-io';
import type {CloudSyncPullOptions, CloudSyncPullOutcome, CloudSyncPushOptions, Rebootstrap} from '@/lib/model/cloud-sync/cloud-sync-transfer';

/** 快照文件分块读取的块大小：避免整包读入 JS 内存。 */
const SNAPSHOT_CHUNK_BYTES = 512 * 1024;

/** 协调器依赖组装产物：端口对象 + 两个临时路径（finally 清理用）。 */
type CoordinatorBundle = {deps: CloudSyncCoordinatorDeps; exportTempPath: string; importTempPath: string};

/** 云同步流程（登记行 cloudSyncFlowManager，登记表唯一出口）：平台 IO 端口组装 + 一行转调核心 syncNow（pull/push 编排、记账、互斥、换代时序在核心 flow manager）。 */
export class CloudSyncFlowManager {
    // 依赖构造参数改取值属性：核心服务经 cloudSyncRepository 仓储行、SK 闭包存储组装口经 cloudSyncSeams 条目、备份域经 dbBackupManager 管理器行，每代现取不存字段。
    private get cloudSyncRepository() { return Container.get('cloudSyncRepository'); }
    private get seams() { return Container.get('cloudSyncSeams'); }
    private get dbBackup() { return Container.get('dbBackupManager'); }
    // Agent 运行计数：经仓储行 agentActivityRepository 现取（同层依赖整改【服务直接拿核心包】：原取 agentActivity 直通行补仓储行，行与类由 agents 域线登记）。
    private get agentActivity() { return Container.get('agentActivityRepository'); }

    /** 组装协调器依赖：存储客户端（createStorage 端口 + 进度包装）、哈希/读块回调、dbSync 快照通道与临时路径。 */
    private async createCoordinator(config: CloudSyncConfig, progress: CloudSyncProgress, onDatabaseReplaced: Rebootstrap | undefined): Promise<Result<CoordinatorBundle, AppError>> {
        const storageConfig: {endpoint: string; bucket: string; region: string; accessKeyId: string; forcePathStyle?: boolean} = {endpoint: config.endpoint, bucket: config.bucket, region: config.region, accessKeyId: config.accessKeyId, forcePathStyle: config.forcePathStyle};
        const baseStorage = await this.seams.createStorage(storageConfig);
        if (!baseStorage.ok) return Result.err(baseStorage.error);
        const storage = progress.wrapStorage(baseStorage.value);
        const pathPrefix = Path.ensureTrailingSlash(config.pathPrefix);
        const stamp = Date.now();
        const exportTempPath = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/cloud-sync-export-${stamp}.nmbackup`;
        const importTempPath = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/cloud-sync-import-${stamp}.nmbackup`;

        const coordinatorDeps: CloudSyncCoordinatorDeps = {
            storage,
            pathPrefix,
            deviceId: config.deviceId,
            exportTempPath,
            importTempPath,
            computeSha256Hex: (bytes: Uint8Array) => {
                progress?.step('sha256_start', {bytes: bytes.byteLength});
                const hashStart = Date.now();
                const hash = bytesToHex(sha256(bytes));
                progress?.step('sha256_done', {ms: Date.now() - hashStart});
                return hash;
            },
            hashSnapshotFile: async (path: string) => {
                progress?.step('sha256_file_start', {});
                const hashStart = Date.now();
                const hasher = sha256.create();
                const stream = await CloudSyncPlatformIo.mapStorageThrow(() => ReactNativeBlobUtil.fs.readStream(path, 'base64', SNAPSHOT_CHUNK_BYTES));
                await new Promise<void>((resolve, reject) => {
                    stream.open();
                    stream.onData((chunk: string | number[]) => {
                        const base64 = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('base64');
                        hasher.update(Buffer.from(base64, 'base64'));
                    });
                    stream.onError((error: unknown) => {
                        reject(error instanceof Error ? error : new Error(String(error)));
                    });
                    stream.onEnd(() => resolve());
                });
                progress?.step('sha256_file_done', {ms: Date.now() - hashStart});
                return bytesToHex(hasher.digest());
            },
            readSnapshotBytes: async (path: string) => {
                progress?.step('read_snapshot_start', {});
                const readStart = Date.now();
                const bytes = await CloudSyncPlatformIo.readFileBytes(path);
                progress?.step('read_snapshot_done', {
                    bytes: bytes.byteLength,
                    ms: Date.now() - readStart,
                });
                return bytes;
            },
            getSnapshotBytes: CloudSyncPlatformIo.getFileSize,
            // dbSync 三条快照路径直调 db-backup 底层函数（不经上层备份包装）：
            // busy 互斥由底层 exportToPath / importFromPath
            // 系列内部的 acquire/release 计数配对覆盖——快照导出与「关连接 +
            // 覆盖库文件」窗口期间归一/压缩后台循环让路。
            dbSync: {
                // isActive 在核心 AgentActivityService 是 this 绑定方法（原 tracker 的箭头属性随对象装配退役），包箭头保住绑定，语义仍是「此刻是否有 Agent 在跑」。
                isAgentActive: () => this.agentActivity.isActive(),
                exportSnapshotToPath: async (dest: string) => {
                    progress?.step('db_export_start', {});
                    const exportStart = Date.now();
                    const exported = await this.dbBackup.exportToPath(dest);
                    // nm-throw: keep — 本项目约定——core DbSyncPort（@novel-master/core/service/cloud-sync 的 db-sync.port）的 exportSnapshotToPath 返回 void、无失败通道，已知失败只能 throw；依赖方是 core 的云同步协调器（导出后 stat 快照文件），不抛会对不存在的文件 stat、报成 ENOENT。
                    if (exported.kind === 'failed') throw exported.error;
                    // nm-throw: keep — 本项目约定——同上 DbSyncPort 无取消控制流通道，取消（不是错误）以 AbortError 原样上抛；依赖方是 flow manager 的 catch（RequestAbort.isAbortLikeError 分流为取消终态，不进错误映射）。
                    if (exported.kind !== 'completed') throw AbortError.create();
                    const bytes = await CloudSyncPlatformIo.getFileSize(dest);
                    progress?.step('db_export_done', {
                        bytes,
                        ms: Date.now() - exportStart,
                    });
                },
                importSnapshot: async (bytes: Uint8Array) => {
                    progress?.step('db_import_start', {bytes: bytes.byteLength});
                    const importStart = Date.now();
                    // 必须 return：不 return 完全合法、零类型错误，但运行时
                    // databaseReplaced === undefined ⇒ pull 永不重建 runtime ⇒
                    // 后续所有记账/读写绑在已关连接上。
                    const imported = await this.dbBackup.importFromBytes(bytes);
                    // 已知失败沿 Result 回传（DbSyncPort 已转 Result 通道）：协调器
                    // 据此短路 pull；DB_BACKUP_REPLACE_INCOMPLETE（Err 通道）自然向上传播。
                    if (!imported.ok) return imported;
                    progress?.step('db_import_done', {ms: Date.now() - importStart});
                    return Result.ok(imported.value);
                },
                importSnapshotFromPath: async (path: string) => {
                    progress?.step('db_import_start', {fromPath: true});
                    const importStart = Date.now();
                    const imported = await this.dbBackup.importFromPath(path);
                    // 同 importSnapshot：Result 回传失败位。
                    if (!imported.ok) return imported;
                    progress?.step('db_import_done', {ms: Date.now() - importStart});
                    return Result.ok(imported.value);
                },
            },
            // 换代重建回调：pull 换库（databaseReplaced）后由核心 flow manager await
            // （契约顺序：换库 → 等重建完成 → 记账 → 再放互斥令牌）；deps 经
            // registry pick 懒解析，重建完成后读到的一律是新代。core 端口签名是
            // () => Promise<void>，端上 Rebootstrap 允许返回 unknown（重建 resolve
            // 载荷各调用方不同），边界处包装丢弃载荷对齐端口。
            onDatabaseReplaced: onDatabaseReplaced == null ? undefined : async () => { await onDatabaseReplaced(); },
        };

        return Result.ok({deps: coordinatorDeps, exportTempPath, importTempPath});
    }

    /** 从云端拉取快照并导入（互斥/登记/记账/换代时序在核心 flow manager，本壳只组装端口并转调）。 */
    async pull(onRebootstrap: Rebootstrap, options?: CloudSyncPullOptions): Promise<Result<CloudSyncPullOutcome, AppError>> {
        const config = await this.cloudSyncRepository.getConfig();
        if (!config.ok) return Result.err(config.error);
        const progress = CloudSyncProgressLog.create('pull', {onUiProgress: options?.onProgress});
        progress.step('start', {lastSyncedRev: config.value.lastSyncedRev});
        let exportTempPath: string | undefined;
        let importTempPath: string | undefined;
        try {
            const created = await this.createCoordinator(config.value, progress, onRebootstrap);
            if (!created.ok) return Result.err(created.error);
            exportTempPath = created.value.exportTempPath;
            importTempPath = created.value.importTempPath;

            progress.step('coordinator_pull_start', {});
            const pulled = await this.cloudSyncRepository.syncNow({kind: 'pull', deps: created.value.deps, options: {lastSyncedRev: config.value.lastSyncedRev}});
            if (!pulled.ok) {
                // 业务失败（快照缺失 / 校验和不符 / agent 在跑等）：记账与换代重建
                // （重建优先于报错）已由核心 flow manager 收口，这里只推进度终态。
                progress.fail(pulled.error);
                return Result.err(pulled.error);
            }
            // flow manager pull 的 ok 形态带 alreadyUpToDate 旗标（ALREADY_UP_TO_DATE
            // 由核心早返回收口为 ok；该形状未过 core 域出口，PullResult 留在 infra
            // 内部，端上按 flow manager 的返回形状窄化标注——PullResult 可赋给带可选
            // 旗标的交叉，结构兼容）。旗标缺省按 false 收，与核心正常完成分支同值。
            const result: {rev: number; databaseReplaced: boolean; alreadyUpToDate?: boolean} = pulled.value;
            if (result.alreadyUpToDate) {
                progress.done({rev: config.value.lastSyncedRev, alreadyUpToDate: true});
                return Result.ok({rev: config.value.lastSyncedRev, alreadyUpToDate: true});
            }
            progress.done({rev: result.rev});
            return Result.ok({rev: result.rev, alreadyUpToDate: false});
        } catch (error) {
            // 取消不是错误：进度走取消终态，AbortError 原样上抛——绝不能进错误映射
            // （账本记 cancelled 由核心 flow manager 收口）；其余失败核心已沿 Result 收口。
            // nm-throw: keep — 取消是控制流信号（屏幕按 RequestAbort 分流为取消终态），不是业务失败。
            if (RequestAbort.isAbortLikeError(error)) progress.step('pull_cancelled', {});
            throw error;
        } finally {
            if (exportTempPath != null) {
                await ReactNativeBlobUtil.fs.unlink(exportTempPath).catch(() => undefined);
            }
            if (importTempPath != null) {
                await ReactNativeBlobUtil.fs.unlink(importTempPath).catch(() => undefined);
            }
        }
    }

    /** 推送本机快照到云端（不触发 rebootstrap；互斥/登记/记账在核心 flow manager）。 */
    async push(options?: CloudSyncPushOptions): Promise<Result<{rev: number}, AppError>> {
        const config = await this.cloudSyncRepository.getConfig();
        if (!config.ok) return Result.err(config.error);
        const progress = CloudSyncProgressLog.create('push', {onUiProgress: options?.onProgress});
        progress.step('start', {
            lastSyncedRev: config.value.lastSyncedRev,
            forceOverwriteRemote: options?.forceOverwriteRemote ?? false,
        });
        let exportTempPath: string | undefined;
        try {
            const created = await this.createCoordinator(config.value, progress, undefined);
            if (!created.ok) {
                progress.fail(created.error);
                return Result.err(created.error);
            }
            exportTempPath = created.value.exportTempPath;

            progress.step('coordinator_push_start', {});
            const pushed = await this.cloudSyncRepository.syncNow({kind: 'push', deps: created.value.deps, options: {lastSyncedRev: config.value.lastSyncedRev, forceOverwriteRemote: options?.forceOverwriteRemote}});
            if (!pushed.ok) {
                // 业务失败（需先拉取 / 锁被他人持有 / 互斥超时等）：沿 Result.err 上行，
                // 屏幕按 NEED_PULL_FIRST 分流转。
                progress.fail(pushed.error);
                return Result.err(pushed.error);
            }
            progress.done({rev: pushed.value.rev});
            return Result.ok(pushed.value);
        } catch (error) {
            // 取消不是错误：账本记 cancelled 由核心 flow manager 收口，进度走取消
            // 终态，AbortError 原样上抛（不得被包成 NETWORK）。
            // nm-throw: keep — 取消是控制流信号（屏幕按 RequestAbort 分流为取消终态），不是业务失败。
            if (RequestAbort.isAbortLikeError(error)) progress.step('push_cancelled', {});
            throw error;
        } finally {
            if (exportTempPath != null) {
                await ReactNativeBlobUtil.fs.unlink(exportTempPath).catch(() => undefined);
            }
        }
    }
}
