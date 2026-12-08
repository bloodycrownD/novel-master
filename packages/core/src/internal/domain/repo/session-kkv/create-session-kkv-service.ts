/**
 * Session KKV 服务适配器（repo → 端口的装配本体）。
 *
 * 原 SessionKkvServiceFactory.create 本体（bootstrap 工厂改单行转发）：
 * manager 不能引 api/factory，manager 层消费方（message / session / rollback /
 * template-pull）改引本落点。端口适配器（调用方依赖注入的接缝）：仓储条目只在
 * `get` 处解包为 `string | null`，`delete` 按端口契约丢弃 bool 结果，其余方法原样转发。
 *
 * @module domain/repo/session-kkv/create-session-kkv-service
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repo/session-kkv/impl/sqlite-session-kkv.repository.js";
import type { SessionKkvService } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";

// nm-style: keep-bare — SessionKkvServiceFactory.create 本体下沉（manager 不能引
// api/factory），bootstrap 工厂保留单行转发；签名与原工厂方法一致，名称入豁免账。
/**
 * 创建基于 SQLite `session_kkv_entry` 的 {@link SessionKkvService}。
 *
 * @param conn - 已 {@link NovelMasterBootstrap.init} 的连接（可为事务连接）
 */
// nm-style: keep-bare — SessionKkvServiceFactory.create 本体下沉（manager 不能引 api/factory），签名与原工厂方法一致。
export function createSessionKkvService(conn: TdbcConnection): SessionKkvService {
    const repo = new SqliteSessionKkvRepository(conn);
    return {
        get: async (sessionId, domain, key) => (await repo.get(sessionId, domain, key))?.value ?? null,
        getMany: repo.getMany.bind(repo),
        set: repo.set.bind(repo),
        delete: async (sessionId, domain, key) => {
            await repo.delete(sessionId, domain, key);
        },
        clearDomain: repo.clearDomain.bind(repo),
        clearSession: repo.clearSession.bind(repo),
        listKeys: repo.listKeys.bind(repo),
    };
}
