/**
 * T-DEL1：vfs.delete 递归删大目录的 SQL 次数回归（→ Step 4 / 发现 8）。
 *
 * 旧模型防的是探测阶段 N+1（逐文件 scanContents + findByPath）；统一路径重做后
 * 删除本身要为每个被删文件发一条墓碑版本行（变更点 15：删除也是版本），
 * INSERT 数 = 文件数是语义要求、不再参与上限。保留牙齿的口径是**读侧**：
 * 探测圈定（listFileHeadsUnderPrefix 范围扫描）+ 全局发号（MAX(version)）合计
 * 个位数 SELECT，退化成逐文件点查时这里会涨到 N 条以上。
 *
 * @module test/vfs/vfs-delete-batch
 */

import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";

import {  openSqlCountingNovelMasterTestConnection  } from "../helpers/sql-counting-connection.js";
import type { NovelMasterTestContext } from "../helpers/novel-master.js";
import {  testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";

type CountingCtx = NovelMasterTestContext & {
    readonly counter: import("../helpers/sql-counting-connection.js").SqlCounter;
};

let ctx: CountingCtx | undefined;

before(async () => {
    ctx = (await openSqlCountingNovelMasterTestConnection()) as CountingCtx;
});
after(async () => {
    if (ctx != null) {
        await ctx.conn.close();
        ctx = undefined;
    }
});

function getCtx(): CountingCtx {
    if (ctx == null) {
        throw new Error("before hook did not run");
    }
    return ctx;
}

const FILE_COUNT = 100;
// 读侧（SELECT）上限：探测圈定 1 条 + 全局发号 MAX 1 条 + 删除入口点查 1 条，
// 留 1 条余量；探测退化成逐文件 findByPath / scanContents 时会到 N 条以上。
const SELECT_UPPER_BOUND = 4;

describe("T-DEL1 vfs.delete 递归删除批量化", () => {
    it(`删 ${FILE_COUNT} 文件目录：读侧 SELECT ≤ ${SELECT_UPPER_BOUND}、墓碑 INSERT = 文件数`, async () => {
        const c = getCtx();
        const project = await c.projects.create(`P-${testIsolationSuffix()}`);
        const vfs = c.projectVfs(project.id);

        // 准备阶段：写 100 个文件（这部分 SQL 不计入统计）。
        await vfs.mkdir("/tree");
        for (let i = 0; i < FILE_COUNT; i++) {
            await vfs.write(`/tree/f${i}.md`, `body-${i}`);
        }

        // 清掉准备阶段的 SQL，只统计 delete 这一段。
        c.counter.clear();

        await vfs.delete("/tree", { recursive: true });

        const selects = c.counter.countByKind("SELECT");
        if (selects > SELECT_UPPER_BOUND) {
            for (const r of c.counter.all()) {
                if (r.kind === "SELECT") console.log(`[${r.via}] ${r.sql.slice(0, 120)}`);
            }
        }
        assert.ok(
            selects <= SELECT_UPPER_BOUND,
            `删除链 SELECT 数应不随文件数增长（≤${SELECT_UPPER_BOUND}），实际 ${selects}`,
        );
        // 每个被删文件恰好一条墓碑版本行（变更点 15：删除也是版本）。
        const tombstoneInserts = c.counter.countBySubstring("INSERT INTO vfs_revision");
        assert.ok(
            tombstoneInserts >= FILE_COUNT,
            `墓碑版本行应至少 ${FILE_COUNT} 条，实际 ${tombstoneInserts}`,
        );
    });

    it("正确性：每个子文件都留下 deleted 墓碑、前缀下无 active 残留且 entry 整树删除", async () => {
        const c = getCtx();
        const project = await c.projects.create(`P-${testIsolationSuffix()}`);
        const vfs = c.projectVfs(project.id);

        await vfs.mkdir("/tree2");
        for (let i = 0; i < FILE_COUNT; i++) {
            await vfs.write(`/tree2/g${i}.md`, `body-${i}`);
        }
        await vfs.delete("/tree2", { recursive: true });

        // 墓碑数量 = 文件数，且 path 落在被删前缀下（按路径记历史的回归锁）。
        const tombstones = await c.conn.query<{ c: number }>(
            `SELECT COUNT(*) AS c FROM vfs_revision WHERE status = 'deleted' AND path LIKE '/tree2/%'`,
        );
        // 版本行是 append-only 历史：删除只追加墓碑，删除前的 active 行必须原样保留
        // （每文件恰好一条——这正是文件历史能看到「何时删、删前内容」的数据面）。
        const activeHistory = await c.conn.query<{ c: number }>(
            `SELECT COUNT(*) AS c FROM vfs_revision WHERE path LIKE '/tree2/%' AND status = 'active'`,
        );
        // entry 行由删除链整树清掉（无残留半删态）。
        const entryLeft = await c.conn.query<{ c: number }>(
            `SELECT COUNT(*) AS c FROM vfs_entry WHERE path LIKE '/tree2/%'`,
        );

        assert.equal(
            Number(tombstones[0]!.c),
            FILE_COUNT,
            `deleted 墓碑应恰好 ${FILE_COUNT} 条（每文件一条、path 落前缀下），实际 ${tombstones[0]!.c}`,
        );
        assert.equal(
            Number(activeHistory[0]!.c),
            FILE_COUNT,
            "删除前的 active 版本行是历史，必须原样保留（每文件一条）",
        );
        assert.equal(
            Number(entryLeft[0]!.c),
            0,
            "被删前缀下不应残留 entry 行",
        );
    });

    it("可见性：删除后子文件不可读", async () => {
        const c = getCtx();
        const project = await c.projects.create(`P-${testIsolationSuffix()}`);
        const vfs = c.projectVfs(project.id);

        await vfs.mkdir("/tree3");
        await vfs.write("/tree3/a.md", "A");
        await vfs.write("/tree3/b.md", "B");
        await vfs.delete("/tree3", { recursive: true });

        await rejectsErr(() => vfs.read("/tree3/a.md"), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
        await rejectsErr(() => vfs.read("/tree3/b.md"), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
    });
});
