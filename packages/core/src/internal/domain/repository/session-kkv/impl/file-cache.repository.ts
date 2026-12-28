/**
 * 文件缓存仓储（session kkv `file_cache` 域的主人）。
 *
 * 域名是「数据存在哪」的细节，只有本仓储自己知道（私有常量，不公开导出）。
 * 存储形态（entry 引用 + 全库单份 blob 去重压缩、解码产物进程内层）是 session
 * kkv 仓储的分流分支，本仓储把域参数钉死后逐字转调它——不再让七个调用方各自
 * 拿域名捅裸仓库。
 *
 * @module domain/repo/session-kkv/file-cache.repository
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repository/session-kkv/impl/sqlite-session-kkv.repository.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { FileCacheRepositoryPort } from "../port/file-cache.port.js";

/** file_cache 域：按展示档位缓存的会话工作区正文。 */
const SESSION_KKV_DOMAIN_FILE_CACHE = "file_cache" as const;

export class FileCacheRepository extends BaseRepository implements FileCacheRepositoryPort {
    /** session kkv 仓储按本仓储的连接现造（无状态，与登记行实例行为一致；事务里自动绑事务连接）。 */
    private get kkvRepository() { return new SqliteSessionKkvRepository(this.tdbcTemplate); }

    async get(sessionId: string, key: string): Promise<Result<string | null, AppError>> {
        const found = await this.kkvRepository.get(sessionId, SESSION_KKV_DOMAIN_FILE_CACHE, key);
        return found.map((entry) => entry?.value ?? null);
    }

    getByKeys(sessionId: string, keys: readonly string[]): Promise<Result<Map<string, string>, AppError>> {
        return this.kkvRepository.getByKeys(sessionId, SESSION_KKV_DOMAIN_FILE_CACHE, keys);
    }

    set(sessionId: string, key: string, value: string): Promise<Result<void, AppError>> {
        return this.kkvRepository.set(sessionId, SESSION_KKV_DOMAIN_FILE_CACHE, key, value);
    }

    clear(sessionId: string): Promise<Result<void, AppError>> {
        return this.kkvRepository.clearDomain(sessionId, SESSION_KKV_DOMAIN_FILE_CACHE);
    }
}
