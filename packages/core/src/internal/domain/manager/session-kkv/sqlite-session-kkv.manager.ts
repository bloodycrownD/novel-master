/**
 * Session KKV 端口适配器（repo → 端口的装配本体；CoreContainerRows `sessionKkv` 行体）。
 *
 * 逻辑逐字搬自 create-session-kkv-service.ts（工厂随对象装配方案红线「不许工厂函数
 * 造对象」退役，本类即方案行表「sessionKkv 行改 new SqliteSessionKkv」的落点）。
 * 目录门禁归位（repo → 管理器）：本类不是仓储（零 SQL，按端口契约转发），按「升成
 * 管理器」落 manager 树；端口类型随服务接口归位 api/model/session-kkv。仓储经内部行
 * `repos` 取件口现取（事务外形态 this.repos.get(仓储类)，manager-no-connection 同款）：
 * RepositoryManager.get 按当代 conn 现造并按代缓存（仓储无状态，行为与「每次用到时
 * new SqliteSessionKkvRepository(CoreContainer.get("conn"))」一致）；仓储条目只在 `get`
 * 处解包为 `string | null`，`delete` 按端口契约丢弃 bool 结果，其余方法原样转发。
 *
 * @module domain/manager/session-kkv/sqlite-session-kkv
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { SessionKkvPort } from "@/api/model/session-kkv/session-kkv.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repository/session-kkv/impl/sqlite-session-kkv.repository.js";

/** SQLite `session_kkv_entry` 端口适配器（行体 `sessionKkv: () => new SqliteSessionKkv()`）。 */
export class SqliteSessionKkv implements SessionKkvPort {
    /** 事务外仓储取件口（内部行 repos）：仓储按当代连接现取，换代后旧仓储作废。 */
    private get repos() { return CoreContainer.get("repositoryManager"); }

    /** 缺失返回 `Result.ok(null)`，便于 assemble 判断空快照。 */
    async get(sessionId: string, domain: string, key: string): Promise<Result<string | null, AppError>> {
        const found = await this.repos.get(SqliteSessionKkvRepository).get(sessionId, domain, key);
        if (!found.ok) {
            return Result.err(found.error);
        }
        return Result.ok(found.value?.value ?? null);
    }

    /** 批量按键读值（miss 键不进结果）：N 键消费方读链收敛到常数条 IN 查询。 */
    getMany(sessionId: string, domain: string, keys: readonly string[]): Promise<Result<Map<string, string>, AppError>> {
        return this.repos.get(SqliteSessionKkvRepository).getMany(sessionId, domain, keys);
    }

    set(sessionId: string, domain: string, key: string, value: string): Promise<Result<void, AppError>> {
        return this.repos.get(SqliteSessionKkvRepository).set(sessionId, domain, key, value);
    }

    /** 端口契约：丢弃仓储的 bool 结果（与原工厂同形）。 */
    async delete(sessionId: string, domain: string, key: string): Promise<Result<void, AppError>> {
        const removed = await this.repos.get(SqliteSessionKkvRepository).delete(sessionId, domain, key);
        if (!removed.ok) {
            return Result.err(removed.error);
        }
        return Result.ok(undefined);
    }

    /** 清空指定 domain（如 file_cache / user_vfs_pending）。 */
    clearDomain(sessionId: string, domain: string): Promise<Result<void, AppError>> {
        return this.repos.get(SqliteSessionKkvRepository).clearDomain(sessionId, domain);
    }

    clearSession(sessionId: string): Promise<Result<void, AppError>> {
        return this.repos.get(SqliteSessionKkvRepository).clearSession(sessionId);
    }

    listKeys(sessionId: string, domain: string): Promise<Result<string[], AppError>> {
        return this.repos.get(SqliteSessionKkvRepository).listKeys(sessionId, domain);
    }
}
