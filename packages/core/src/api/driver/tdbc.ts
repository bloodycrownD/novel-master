/**
 * TDBC 驱动契约（`@novel-master/core/driver/tdbc`）：异步 SQLite 连接协议，
 * 驱动由调用方独立注册。给驱动包用——better-sqlite3 驱动包经本入口注册驱动，
 * 并依赖 `TdbcError` 做 `instanceof` 判定；apps 的连接面类型（conn/row/结果）
 * 也从本入口取（layer-exports-plan §3.1 根出口表 drv 段）。
 *
 * 端口、类型、错误类与登记表直接住本文件，不从内部转出（driver-system spec
 * A.1/A.2）：`TdbcConnection` 自 internal/infra/tdbc/ports/connection.port.ts、
 * `TdbcDriver` 自 ports/driver.port.ts、值/结果类型自 types.ts、`TdbcRegistry`
 * 自 logic/registry.ts 逐字搬入；`TdbcError`/`TdbcErrorCode` 定义体原在
 * api/common/errors/tdbc-error.ts（service-rules 一轮平移），随出口归属整改
 * 逐字搬入本文件（A.1：端口、错误类、登记表直接写在 api/driver/<种类>.ts）。
 * 本文件只引用 api/common。
 *
 * @module api/driver/tdbc
 */

import { createDriverRegistry } from "@/internal/infra/driver-registry.js";

// —— 值与结果类型（自 internal/infra/tdbc/types.ts 逐字搬入）——

/** SQLite column values as represented in JavaScript. */
export type SqlValue = null | number | string | bigint | Uint8Array;

/** A single result row keyed by column name. */
export type Row = Record<string, SqlValue>;

/** Result metadata from a write or generic execute. */
export interface ExecuteResult {
    /** sqlite3_changes() */
    changes: number;
    /** sqlite3_last_insert_rowid(); 0 when no row was inserted. */
    lastInsertRowid: number | bigint;
}

/** Aggregated outcome of a {@link TdbcConnection.batch} call. */
export interface BatchResult {
    /** Sum of changes across all parameter sets. */
    totalChanges: number;
    /** Number of parameter sets executed. */
    count: number;
}

/** Options for {@link open} and driver-specific open hooks. */
export interface OpenOptions {
    /** Overrides the path from the URL (e.g. `:memory:`). */
    filename?: string;
    /** Open the database read-only. */
    readOnly?: boolean;
    /** Explicit driver name; takes precedence over URL-based inference. */
    driver?: string;
}

// —— 错误类（定义体自 api/common/errors/tdbc-error.ts 逐字搬入本文件：service-rules
// 一轮平移至此原址，出口归属整改按 A.1 归位驱动出口，与 sksp/nmtp 错误类同居驱动面）——

/** Discriminant codes for {@link TdbcError}. */
export type TdbcErrorCode = "UNKNOWN_DRIVER" | "INVALID_URL" | "CONNECTION_CLOSED" | "SQLITE_ERROR" | "BATCH_FAILED" | "NESTED_TRANSACTION";

/**
 * Unified error for TDBC protocol, registry, and driver operations.
 */
export class TdbcError extends Error {
    readonly code: TdbcErrorCode;
    readonly driver?: string;
    readonly sqliteCode?: number;
    declare readonly cause?: unknown;

    constructor(code: TdbcErrorCode, message: string, options?: { driver?: string; sqliteCode?: number; cause?: unknown }) {
        super(message, { cause: options?.cause });
        this.name = "TdbcError";
        this.code = code;
        this.driver = options?.driver;
        this.sqliteCode = options?.sqliteCode;
    }
}

// —— 连接端口（自 internal/infra/tdbc/ports/connection.port.ts 逐字搬入）——

/**
 * Async database connection. Implementations must reject with
 * {@link TdbcError} `CONNECTION_CLOSED` after {@link close}.
 */
export interface TdbcConnection {
    /**
   * Runs a statement that does not return rows (INSERT, UPDATE, DELETE, DDL).
   */
    execute(sql: string, parameters?: readonly unknown[]): Promise<ExecuteResult>;

    /**
   * Runs a SELECT (or similar) and returns all rows.
   */
    query<T extends Row = Row>(
        sql: string,
        parameters?: readonly unknown[]
    ): Promise<T[]>;

    /**
   * Executes the same SQL for each parameter set inside one transaction.
   * Any failure rolls back the entire batch.
   */
    batch(
        sql: string,
        parametersList: readonly (readonly unknown[])[]
    ): Promise<BatchResult>;

    /**
   * Runs `fn` inside a transaction. Nested calls throw `NESTED_TRANSACTION`.
   */
    transaction<T>(fn: (tx: TdbcConnection) => Promise<T>): Promise<T>;

    /** Idempotent close; further operations throw `CONNECTION_CLOSED`. */
    close(): Promise<void>;
}

// —— 驱动端口（自 internal/infra/tdbc/ports/driver.port.ts 逐字搬入）——

/** Pluggable backend that materializes {@link TdbcConnection} instances. */
export interface TdbcDriver {
    readonly name: string;
    open(options: OpenOptions & { url?: string }): Promise<TdbcConnection>;
}

// —— 登记入口（自 internal/infra/tdbc/logic/registry.ts 逐字搬入；
// @invariant Driver names are unique; last registration wins.）——

/** TDBC driver registry. */
export const TdbcRegistry = createDriverRegistry<TdbcDriver>({ label: "TDBC" });
