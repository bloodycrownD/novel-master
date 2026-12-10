/**
 * VFS runtime 装配出口（`@novel-master/core/factory` 经 vfs 段）：单树装配的
 * {@link VfsRuntimeFactory}（layer-exports-plan §3.2 vfs 行 H3 §4-92——树服务 /
 * 统一 IO / 文件历史绑定面三方法，方法体与两端现装配表达式逐字一致）。
 * 端口与 entry 零件走 `@novel-master/core/service/vfs`；数据契约走
 * `@novel-master/core/model/vfs`。
 *
 * @module api/factory/vfs/vfs-runtime-factory
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import { RevisionAwareVfsService } from "@/internal/domain/manager/vfs/revision-aware.manager.js";
import { FileHistory } from "@/internal/domain/manager/vfs/file-history.manager.js";

import { type FileHistoryEntry } from "@/api/model/vfs/file-history-entry.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import { DefaultVfsIoService } from "@/api/service/vfs/impl/vfs-io.service.js";
import type { VfsIoService } from "@/api/service/vfs/port/vfs-io.port.js";
import type { VfsService } from "@/internal/domain/model/vfs/vfs-service.js";
import { createSessionKkvService } from "@/internal/domain/repo/session-kkv/create-session-kkv-service.js";
import type { SessionKkvService } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";

/** 文件历史绑定面：conn 由工厂绑定，方法即 FileHistory 同一函数。 */
type VfsFileHistoryBound = {
    listHistory(path: string): Promise<Result<readonly FileHistoryEntry[], AppError>>;
    restoreToVersion(path: string, version: number): Promise<Result<{ restoredVersion: number }, AppError>>;
};

/**
 * VFS runtime 装配工厂：单树服务 / 统一 IO / 文件历史。
 *
 * 方法体与两端现装配表达式逐字一致；desktop 不传 sessionKkv 时内联
 * `createSessionKkvService(conn)`（存储出厂撤出公开桶后直调 internal 落点，
 * 与现装配同一表达式），mobile 传 runtime 已构好的实例——两条路径的
 * 进程内实例语义均不变。
 */
export const VfsRuntimeFactory = {
    /** 统一路径模型唯一树服务：RevisionAware 包 VfsManager（进程内单例，conn 关闭前全程复用）；返回标注 model 层端口（§5.4 工厂只返回服务接口）。 */
    createTreeService({ conn }: { readonly conn: TdbcConnection }): VfsService {
        return new RevisionAwareVfsService(conn, new VfsManager(new SqliteVfsEntryRepository(conn)));
    },

    /** 统一 IO 实例（每次调用现造，与两端 `vfsIo: () => new ...` 形态一致）；返回标注服务端口（§5.4）。 */
    createIoService({ conn, sessionKkv }: { readonly conn: TdbcConnection; readonly sessionKkv?: SessionKkvService }): VfsIoService {
        return new DefaultVfsIoService(conn, new SqliteVfsEntryRepository(conn), { sessionKkv: sessionKkv ?? createSessionKkvService(conn) });
    },

    /** 文件历史查询 / 还原（同一 FileHistory 函数转调，首参 conn 绑定）。 */
    createFileHistory({ conn }: { readonly conn: TdbcConnection }): VfsFileHistoryBound {
        return {
            listHistory: (path) => FileHistory.listHistory(conn, path),
            restoreToVersion: (path, version) => FileHistory.restoreToVersion(conn, path, version),
        };
    },
} as const;
