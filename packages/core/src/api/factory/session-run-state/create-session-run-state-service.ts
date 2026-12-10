/**
 * Session Run State 服务工厂。
 *
 * @module service/session-run-state/create-session-run-state-service
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqliteSessionRunStateRepository } from "@/internal/domain/repo/session-run-state/impl/sqlite-session-run-state.repository.js";
import type { SessionRunStateService } from "@/api/service/session-run-state/port/session-run-state.port.js";
import { SessionRunStateServiceImpl } from "@/api/service/session-run-state/impl/session-run-state.service.js";

/**
 * 创建基于 SQLite `session_run_state` 的 {@link SessionRunStateService}。
 *
 * 工厂只返回服务接口（service-rules §5.4）：实现为
 * {@link SessionRunStateServiceImpl} 真服务类（原内联对象字面量改类，
 * `settle` 按端口契约写入 settled 行并清空 partial 字段，其余方法原样转发）。
 *
 * @param conn - 已 {@link NovelMasterBootstrap.init} 的连接（可为事务连接）
 *
 * nm-style: keep-bare — session/project 两服务事务内按需构造的端口适配器工厂（单文件单函数），p23 重复组与 p24 主体桶均不在收口范围。
 */
export function createSessionRunStateService({ conn }: { readonly conn: TdbcConnection }): SessionRunStateService {
    return new SessionRunStateServiceImpl(new SqliteSessionRunStateRepository(conn));
}
