/**
 * 把 adapter 返回的 rows 映射为 TDBC {@link Row} 值。
 *
 * @module tdbc-driver-op-sqlite/row-mapper
 */

import type { OpSqliteResult } from "./adapter.js";
import type { Row, SqlValue } from "@novel-master/core/driver/tdbc";

/**
 * 与 better-sqlite3 的 mapValue 不同：op-sqlite 的 JSI rows 可能是 ArrayBuffer，
 * 这里多一支转换；**不要合并**——合并会把 ArrayBuffer 分支带进 better-sqlite3 的行路径。
 */
function mapValue(value: unknown): SqlValue {
    if (value === null || value === undefined) {
        return null;
    }
    if (
        typeof value === "number" ||
        typeof value === "string" ||
        typeof value === "bigint"
    ) {
        return value;
    }
    if (value instanceof Uint8Array) {
        return value;
    }
    if (value instanceof ArrayBuffer) {
        return new Uint8Array(value);
    }
    if (Buffer.isBuffer(value)) {
        return new Uint8Array(value);
    }
    return String(value);
}

export const RowMapper = {
    /** 从 op-sqlite 结果构建 TDBC rows。 */
    fromResult: (result: OpSqliteResult): Row[] => {
        // op-sqlite 的 rows 是纯数组；也兼容数组形态与旧 `_array` 形态。
        const rows = result.rows;
        let rawRows: unknown[] = [];
        if (Array.isArray(rows)) {
            rawRows = rows;
        } else if (typeof rows === "object" && rows != null && Array.isArray(rows._array)) {
            rawRows = rows._array;
        }
        if (rawRows.length === 0) {
            return [];
        }
        let columnNames: readonly string[] | undefined;
        if (result.columnNames && result.columnNames.length > 0) {
            columnNames = result.columnNames;
        } else if (result.metadata && result.metadata.length > 0) {
            columnNames = result.metadata.map((m) => m.columnName);
        }
        return rawRows.map((record) => {
            if (Array.isArray(record) && columnNames && columnNames.length > 0) {
                const row: Row = {};
                const len = Math.min(columnNames.length, record.length);
                for (let i = 0; i < len; i++) {
                    row[columnNames[i]!] = mapValue(record[i]);
                }
                return row;
            }
            if (record !== null && typeof record === "object" && !Array.isArray(record)) {
                const row: Row = {};
                for (const [key, value] of Object.entries(record as Record<string, unknown>)) {
                    row[key] = mapValue(value);
                }
                return row;
            }
            return {};
        });
    },
} as const;
