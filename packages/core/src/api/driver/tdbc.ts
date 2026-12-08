/**
 * TDBC 驱动契约（`@novel-master/core/driver/tdbc`）：异步 SQLite 连接协议，
 * 驱动由调用方独立注册。给驱动包用——better-sqlite3 驱动包经本入口注册驱动，
 * 并依赖 `TdbcError` 做 `instanceof` 判定；apps 的连接面类型（conn/row/结果）
 * 也从本入口取（layer-exports-plan §3.1 根出口表 drv 段）。
 *
 * @module api/driver/tdbc
 */

export { TdbcError, TdbcOpen, AsyncMutex, TdbcBindings, TdbcRegistry } from "../../internal/infra/tdbc/index.js";
export type {
    TdbcConnection,
    TdbcDriver,
    SqlValue,
    Row,
    ExecuteResult,
    BatchResult,
    OpenOptions,
} from "../../internal/infra/tdbc/index.js";
