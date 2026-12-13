import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  SqlTemplateParser  } from "../../../src/internal/infra/sql-template/index.js";
import type { TdbcConnection, Row } from "../../../src/api/driver/tdbc.js";
import {  TdbcTemplate  } from "../../../src/internal/infra/tdbc/logic/template-helper.js";

describe("template-helper", () => {
    const parser = new SqlTemplateParser();

    it("executeTemplate forwards parse result", async () => {
        let capturedSql = "";
        let capturedParams: readonly unknown[] | undefined;
        const connection: TdbcConnection = {
            execute: async (sql, parameters) => {
                capturedSql = sql;
                capturedParams = parameters;
                return { changes: 1, lastInsertRowid: 42 };
            },
            query: async () => [],
            batch: async () => ({ totalChanges: 0, count: 0 }),
            transaction: async (fn) => fn(connection),
            close: async () => {},
        };

        const result = await TdbcTemplate.execute(
            connection,
            parser,
            "INSERT INTO t (a) VALUES (#{a})",
            { a: 7 },
        );

        assert.equal(result.changes, 1);
        assert.match(capturedSql, /INSERT INTO t/);
        assert.deepEqual(capturedParams, [7]);
    });

    it("queryTemplate forwards parse result", async () => {
        const connection: TdbcConnection = {
            execute: async () => ({ changes: 0, lastInsertRowid: 0 }),
            query: async <T extends Row = Row>(sql: string, parameters?: readonly unknown[]): Promise<T[]> => {
                assert.match(sql, /SELECT/);
                assert.deepEqual(parameters, [1]);
                // 假件返回罐头行，与调用方的行类型参数无关；泛型端口下字面量行经 unknown 落到 T[]
                return [{ id: 1 }] as unknown as T[];
            },
            batch: async () => ({ totalChanges: 0, count: 0 }),
            transaction: async (fn) => fn(connection),
            close: async () => {},
        };

        const rows = await TdbcTemplate.query(
            connection,
            parser,
            "SELECT * FROM t WHERE id = #{id}",
            { id: 1 },
        );
        assert.deepEqual(rows, [{ id: 1 }]);
    });
});
