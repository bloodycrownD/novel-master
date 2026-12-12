/**
 * Session KKV 端口适配器（repo → 端口的装配本体；CoreInternalRows `sessionKkv` 行体）。
 *
 * 逻辑逐字搬自 create-session-kkv-service.ts（工厂随对象装配方案红线「不许工厂函数
 * 造对象」退役，本类即方案行表「sessionKkv 行改 new SqliteSessionKkv」的落点）。
 * 端口适配器（调用方依赖注入的接缝）：仓储按连接现造——conn 经 CoreInternal 取值
 * 属性取、每次用到仓储时 new SqliteSessionKkvRepository（仓储无状态，行为与工厂
 * 造一次复用一致）；仓储条目只在 `get` 处解包为 `string | null`，`delete` 按端口
 * 契约丢弃 bool 结果，其余方法原样转发。
 *
 * @module domain/repo/session-kkv/sqlite-session-kkv
 */

import { CoreInternal } from "@/api/registry/core-internal.js";
import { SqliteSessionKkvRepository } from "./impl/sqlite-session-kkv.repository.js";
import type { SessionKkvPort } from "./port/session-kkv.port.js";

/** SQLite `session_kkv_entry` 端口适配器（行体 `sessionKkv: () => new SqliteSessionKkv()`）。 */
export class SqliteSessionKkv implements SessionKkvPort {
    /** 仓储按连接现造（conn 经 CoreInternal 取值属性取；仓储无状态，行为与工厂造一次复用一致）。 */
    private get repo() { return new SqliteSessionKkvRepository(CoreInternal.get("conn")); }

    /** 缺失返回 `null`（不抛错），便于 assemble 判断空快照。 */
    async get(sessionId: string, domain: string, key: string): Promise<string | null> {
        return (await this.repo.get(sessionId, domain, key))?.value ?? null;
    }

    /** 批量按键读值（miss 键不进结果）：N 键消费方读链收敛到常数条 IN 查询。 */
    getMany(sessionId: string, domain: string, keys: readonly string[]): Promise<Map<string, string>> {
        return this.repo.getMany(sessionId, domain, keys);
    }

    set(sessionId: string, domain: string, key: string, value: string): Promise<void> {
        return this.repo.set(sessionId, domain, key, value);
    }

    /** 端口契约：丢弃仓储的 bool 结果（与原工厂同形）。 */
    async delete(sessionId: string, domain: string, key: string): Promise<void> {
        await this.repo.delete(sessionId, domain, key);
    }

    /** 清空指定 domain（如 file_cache / user_vfs_pending）。 */
    clearDomain(sessionId: string, domain: string): Promise<void> {
        return this.repo.clearDomain(sessionId, domain);
    }

    clearSession(sessionId: string): Promise<void> {
        return this.repo.clearSession(sessionId);
    }

    listKeys(sessionId: string, domain: string): Promise<string[]> {
        return this.repo.listKeys(sessionId, domain);
    }
}
