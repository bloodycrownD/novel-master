/**
 * TDBC 驱动契约（`@novel-master/core/tdbc`）：异步 SQLite 连接协议，驱动由
 * 调用方独立注册。给驱动包用——better-sqlite3 驱动包经本入口注册驱动，并
 * 依赖 `TdbcError` 做 `instanceof` 判定。
 *
 * 只放行 apps / 兄弟包实际具名引用的符号；`TdbcOpen` / `TdbcTemplate` /
 * `TdbcTransaction` 与其余类型零外部引用，收敛回 internal/infra/tdbc
 * （core 内部与根出口按需取）。
 *
 * @module api/driver/tdbc
 */

export { TdbcError } from "../../internal/infra/tdbc/index.js";
export { AsyncMutex, TdbcBindings, TdbcRegistry } from "../../internal/infra/tdbc/index.js";
export type { TdbcConnection, Row } from "../../internal/infra/tdbc/index.js";
