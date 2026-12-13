/**
 * Maps better-sqlite3 row objects to TDBC {@link Row} values.
 *
 * @module tdbc-driver-better-sqlite3/row-mapper
 */

import type { Row } from "@novel-master/core/driver/tdbc";

/** 单值映射判据已内联进 map 循环（唯一引用处）：null/undefined → null；number/string/bigint/Uint8Array 原样；Buffer 转 Uint8Array；其余 String()。 */
export const RowMapper = {
    map: (record: Record<string, unknown>): Row => {
        const row: Row = {};
        for (const [key, value] of Object.entries(record)) {
            if (value === null || value === undefined) {
                row[key] = null;
                continue;
            }
            if (typeof value === "number" || typeof value === "string" || typeof value === "bigint" || value instanceof Uint8Array) {
                row[key] = value;
                continue;
            }
            row[key] = Buffer.isBuffer(value) ? new Uint8Array(value) : String(value);
        }
        return row;
    },
} as const;
