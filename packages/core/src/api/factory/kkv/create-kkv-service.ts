/**
 * KKV service factory.
 *
 * @module service/kkv/create-kkv-service
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqliteKkvRepository } from "@/internal/domain/repo/kkv/impl/sqlite-kkv.repository.js";
import { DefaultKkvService } from "@/api/service/kkv/impl/kkv.service.js";
import type { KkvService } from "@/internal/domain/model/kkv/kkv.js";

/**
 * Creates a {@link KkvService} backed by SQLite `kkv_entry` storage.
 *
 * @param conn - Open connection after {@link NovelMasterBootstrap.init}
 *
 * nm-style: keep-bare — compaction/provider/persistent-state/persistent-preferences 四域共用的 KKV 存取工厂（单文件单函数、跨域多点消费），p23 重复组与 p24 主体桶均不在收口范围。
 */
export function createKkvService({ conn }: { readonly conn: TdbcConnection }): KkvService {
    const repo = new SqliteKkvRepository(conn);
    return new DefaultKkvService(repo);
}
