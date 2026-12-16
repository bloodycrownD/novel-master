/**
 * T-WP1②：workplace.copyRules 同树前缀复制（变更点 35）。
 *
 * 原 copyScope（scopeKey + mapLogicalPath 回调）随规则表键形改形退役：规则行与
 * VFS 行同一绝对路径坐标系，复制 = 清空 toPrefix 子树 + fromPrefix 子树规则按
 * 前缀改写批量 upsert（同构目录两侧行路径形状一致）。
 *
 * 批量纪律保留自原 copyScope（修复发现 5）：收集两组规则后各调一次 batchUpsert*，
 * 整体 SQL 语句数收敛到 DELETE = 2（前置子树清空）、INSERT = 2（两个 batch）。
 * 计数口径（SPEC P2-NEW-A）：统计 copyRules 整体执行的 SQL 语句数，含前置清空。
 *
 * @module test/workplace/workplace-copy-scope-batch
 */

import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";

import { TdbcOpen } from "@novel-master/core/common";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import {  NovelMasterBootstrap  } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";

import {  SqliteWorkplaceRepository  } from "@/internal/domain/repository/workplace/impl/sqlite-workplace.repository.js";
import type {
    WorkplaceDirRule,
    WorkplaceFileRule,
} from "@/api/model/workplace/workplace-types.js";

import {  CountingTdbcConnection, SqlCounter  } from "../helpers/sql-counting-connection.js";

interface CountedCtx {
    readonly conn: TdbcConnection;
    readonly counter: SqlCounter;
    readonly repo: SqliteWorkplaceRepository;
}

async function openCountedCtx(): Promise<CountedCtx> {
    BetterSqlite3Register.register();
    const rawConn = await TdbcOpen.open("tdbc:sqlite:file::memory:", {
        driver: BETTER_SQLITE3_DRIVER_NAME,
        filename: ":memory:",
    });
    const counter = new SqlCounter();
    const conn: TdbcConnection = new CountingTdbcConnection(rawConn, counter);
    await NovelMasterBootstrap.init(conn);
    return { conn, counter, repo: new SqliteWorkplaceRepository(conn) };
}

let ctx: CountedCtx | undefined;

before(async () => {
    ctx = await openCountedCtx();
});

after(async () => {
    if (ctx != null) {
        await ctx.conn.close();
        ctx = undefined;
    }
});

function getCtx(): CountedCtx {
    if (ctx == null) {
        throw new Error("CountedCtx 未初始化");
    }
    return ctx;
}

const FROM_PREFIX = "/projects/p-copy/workplace";
const TO_PREFIX = "/projects/p-copy/sessions/s-copy/workplace";

function dirRule(dirPath: string, i: number): WorkplaceDirRule {
    return { dirPath, ruleEnabled: i % 2 === 0, sortField: "name", sortOrder: "asc", headCount: i, tailCount: 50 - i, fillPolicy: "header" };
}

function fileRule(path: string, i: number): WorkplaceFileRule {
    return { path, inclusionMode: i % 3 === 0 ? "show" : i % 3 === 1 ? "hide" : "auto" };
}

describe("T-WP1 copyRules 同树前缀复制", () => {
    it("50 dir + 50 file：DELETE ≤ 2 + INSERT ≤ 2，两侧行路径形状一致", async () => {
        const c = getCtx();

        // 在源前缀造 50 条 dir rule + 50 条 file rule（绝对路径键）。
        const N = 50;
        for (let i = 0; i < N; i++) {
            await c.repo.upsertDirRule(dirRule(`${FROM_PREFIX}/dir-${i}`, i));
            await c.repo.upsertFileRule(fileRule(`${FROM_PREFIX}/dir-${i}/file-${i}.md`, i));
        }

        // 计数窗口：只统计 copyRules 本身发出的 SQL（含前置子树清空）。
        c.counter.clear();
        const copied = await c.repo.copyRules(FROM_PREFIX, TO_PREFIX);
        assert.ok(copied.ok);

        const dirDeletes = c.counter.countBySubstring("DELETE FROM workplace_dir_rule");
        const fileDeletes = c.counter.countBySubstring("DELETE FROM workplace_file_rule");
        const dirInserts = c.counter.countBySubstring("INSERT INTO workplace_dir_rule");
        const fileInserts = c.counter.countBySubstring("INSERT INTO workplace_file_rule");
        assert.ok(dirDeletes + fileDeletes <= 2, `DELETE 次数应 ≤ 2，实际 ${dirDeletes + fileDeletes}`);
        assert.ok(dirInserts + fileInserts <= 2, `INSERT 次数应 ≤ 2，实际 ${dirInserts + fileInserts}`);

        // 正确性：目标前缀应有完整的 50 + 50 条，行路径 = 源路径前缀改写（形状一致）。
        const toDirs = await c.repo.listDirRulesUnderPrefix(TO_PREFIX);
        const toFiles = await c.repo.listFileRulesUnderPrefix(TO_PREFIX);
        assert.equal(toDirs.length, N, "目标子树 dir rule 数应为 50");
        assert.equal(toFiles.length, N, "目标子树 file rule 数应为 50");
        for (let i = 0; i < N; i++) {
            const fromDir = dirRule(`${FROM_PREFIX}/dir-${i}`, i);
            const toDir = toDirs.find((d) => d.dirPath === `${TO_PREFIX}/dir-${i}`);
            assert.ok(toDir != null, `目标应有 ${TO_PREFIX}/dir-${i}`);
            assert.deepEqual(toDir, { ...fromDir, dirPath: `${TO_PREFIX}/dir-${i}` }, "dir 行除前缀外逐字段一致");
            const toFile = toFiles.find((f) => f.path === `${TO_PREFIX}/dir-${i}/file-${i}.md`);
            assert.ok(toFile != null, `目标应有 file rule ${TO_PREFIX}/dir-${i}/file-${i}.md`);
            assert.equal(toFile.inclusionMode, fileRule(`${FROM_PREFIX}/dir-${i}/file-${i}.md`, i).inclusionMode);
        }

        // 源子树不应被 copyRules 改动。
        const fromDirs = await c.repo.listDirRulesUnderPrefix(FROM_PREFIX);
        assert.equal(fromDirs.length, N, "源子树 dir rule 不应被 copyRules 改动");
    });

    it("目标子树既有独有规则被清空覆盖；前缀外规则不受影响；源子树规则保留", async () => {
        const c = getCtx();
        const from2 = "/projects/p2/workplace";
        const to2 = "/projects/p2/sessions/s2/workplace";
        await c.repo.upsertDirRule(dirRule(`${from2}/保留`, 1));
        await c.repo.upsertFileRule(fileRule(`${from2}/保留/f.md`, 0));
        // 目标子树的独有规则（源里没有）→ 应被前置清空清掉
        await c.repo.upsertFileRule(fileRule(`${to2}/孤儿.md`, 1));
        // 前缀外规则（另一棵树）→ 不受影响
        await c.repo.upsertDirRule(dirRule("/workplace/别的树", 0));

        const copied = await c.repo.copyRules(from2, to2);
        assert.ok(copied.ok);

        const cleared = await c.repo.findFileRule(`${to2}/孤儿.md`);
        assert.equal(unwrap(cleared), null, "目标子树独有规则应被覆盖清除");
        const copiedFile = unwrap(await c.repo.findFileRule(`${to2}/保留/f.md`));
        assert.ok(copiedFile != null, "源子树文件规则应复制到目标前缀");
        const copiedDir = unwrap(await c.repo.findDirRule(`${to2}/保留`));
        assert.ok(copiedDir != null && copiedDir.dirPath === `${to2}/保留`);
        const sourceDir = unwrap(await c.repo.findDirRule(`${from2}/保留`));
        assert.ok(sourceDir != null, "源子树规则保留");
        const outsider = unwrap(await c.repo.findDirRule("/workplace/别的树"));
        assert.ok(outsider != null, "前缀外规则不受影响");
    });

    it("源子树为空时不发 INSERT，仅前置清空的 2 条 DELETE", async () => {
        const c = getCtx();
        const emptyFrom = "/projects/p-empty/workplace";
        const emptyTo = "/projects/p-empty/sessions/s-empty/workplace";

        c.counter.clear();
        const copied = await c.repo.copyRules(emptyFrom, emptyTo);
        assert.ok(copied.ok);

        const dirInserts = c.counter.countBySubstring("INSERT INTO workplace_dir_rule");
        const fileInserts = c.counter.countBySubstring("INSERT INTO workplace_file_rule");
        assert.equal(dirInserts, 0, "源为空时不应发 dir rule INSERT");
        assert.equal(fileInserts, 0, "源为空时不应发 file rule INSERT");
        const totalDeletes = c.counter.countBySubstring("DELETE FROM workplace_dir_rule") + c.counter.countBySubstring("DELETE FROM workplace_file_rule");
        assert.equal(totalDeletes, 2, "子树清空仍应发 2 条 DELETE");
    });
});
