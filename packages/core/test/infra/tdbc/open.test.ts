import assert from "node:assert/strict";
import {  describe, it, beforeEach  } from "node:test";
import {  AssertionError  } from "@/api/common/assert.js";
import {  TdbcError  } from "@/internal/infra/tdbc/errors.js";
import {  TdbcOpen  } from "@/internal/infra/tdbc/logic/open.js";
import {  TdbcRegistry  } from "@/internal/infra/tdbc/logic/registry.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { TdbcDriver } from "@/internal/infra/tdbc/ports/driver.port.js";

function mockDriver(name: string, connection: TdbcConnection): TdbcDriver {
    return {
        name,
        open: async () => connection,
    };
}

/** 注册一个捕获 open 请求的 driver，返回捕获槽；断言传给 driver 的解析结果。 */
async function openCapturing(url: string): Promise<{ url?: string; filename?: string }> {
    let captured: { url?: string; filename?: string } | undefined;
    const conn: TdbcConnection = {
        execute: async () => ({ changes: 0, lastInsertRowid: 0 }),
        query: async () => [],
        batch: async () => ({ totalChanges: 0, count: 0 }),
        transaction: async (fn) => fn(conn),
        close: async () => {},
    };
    TdbcRegistry.register({
        name: "capturing",
        open: async (options) => {
            captured = { url: options.url, filename: options.filename };
            return conn;
        },
    });
    const c = await TdbcOpen.open(url);
    await c.close();
    if (!captured) assert.fail("driver was not invoked");
    return captured;
}

describe("open", () => {
    beforeEach(() => TdbcRegistry.clear());

    it("parses file path into driver filename", async () => {
        const received = await openCapturing("tdbc:sqlite:./data/app.db");
        assert.deepEqual(received, { url: "tdbc:sqlite:./data/app.db", filename: "./data/app.db" });
    });

    it("parses memory URL into driver filename", async () => {
        const received = await openCapturing("tdbc:sqlite:file::memory:");
        assert.deepEqual(received, { url: "tdbc:sqlite:file::memory:", filename: ":memory:" });
    });

    it("rejects invalid scheme", async () => {
        await assert.rejects(
            () => TdbcOpen.open("http:sqlite:x"),
            (e: unknown) => {
                assert.ok(e instanceof TdbcError);
                assert.equal(e.code, "INVALID_URL");
                return true;
            },
        );
    });

    it("throws AssertionError when none registered", async () => {
        await assert.rejects(
            () => TdbcOpen.open("tdbc:sqlite:file::memory:"),
            (e: unknown) => {
                assert.ok(e instanceof AssertionError);
                assert.ok(e.message.includes("TDBC: no driver registered"));
                return true;
            },
        );
    });

    it("uses explicit driver option", async () => {
        const closed = { closed: false };
        const conn: TdbcConnection = {
            execute: async () => ({ changes: 0, lastInsertRowid: 0 }),
            query: async () => [],
            batch: async () => ({ totalChanges: 0, count: 0 }),
            transaction: async (fn) => fn(conn),
            close: async () => {
                closed.closed = true;
            },
        };
        TdbcRegistry.register(mockDriver("better-sqlite3", conn));
        TdbcRegistry.register(mockDriver("rn", conn));

        const c = await TdbcOpen.open("tdbc:sqlite:file::memory:", {
            driver: "better-sqlite3",
        });
        await c.close();
        assert.equal(closed.closed, true);
    });
});
