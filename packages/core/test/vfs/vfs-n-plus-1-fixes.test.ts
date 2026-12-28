/**
 * VFS N+1 修复验证：T-SC1（grep 批量读 blob）、T-DEL2（递归删前缀批量删）、
 * T-GC2（blob GC 单条 DELETE）。
 *
 * 三个用例共用一套带 SQL 计数的内存库 fixture：open 后用 CountingConnection 包一层，
 * 再 bootstrap + 建 services，这样业务 SQL 全程被计数，写完数据后 clear 再断言。
 *
 * @module test/vfs/vfs-n-plus-1-fixes
 */

import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";

import {  openSqlCountingNovelMasterTestConnection  } from "../helpers/sql-counting-connection.js";
import {  SqliteVfsContentRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-content.repository.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import {  TdbcTemplate  } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";
// 容器行抛出的错误是包侧血缘（harness 装配），身份断言必须用同血缘的 AppErrorOps，同 mcp-manager 修复。
import { AppErrorOps } from "@novel-master/core/common";

/** 带 SQL 计数的测试上下文：conn 是装饰过的，counter 和它一对一。 */
type CountedCtx = Awaited<ReturnType<typeof openSqlCountingNovelMasterTestConnection>>;

let ctx: CountedCtx | undefined;

before(async () => {
    ctx = await openSqlCountingNovelMasterTestConnection();
});

after(async () => {
    if (ctx != null) {
        await ctx.conn.close();
        ctx = undefined;
    }
});

function getCtx(): CountedCtx {
    if (ctx == null) {
        throw new Error(" CountedCtx 未初始化");
    }
    return ctx;
}

// ---------------------------------------------------------------------------
// T-SC1：grep 500 文件 blob SELECT ≤ 2
// ---------------------------------------------------------------------------

describe("T-SC1 grep 批量读 blob", () => {
    it("500 文件 grep 只发 ≤ 2 条 vfs_content_blob SELECT", async () => {
        const c = getCtx();
        const project = unwrap(await c.projects.create("p-sc1"));
        const vfs = c.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace/docs`;

        // 写 500 个内容不同的文件（确保 500 个不同 blob hash），每个都含 needle。
        const N = 500;
        for (let i = 0; i < N; i++) {
            const body = `file-${i}-needle-${Math.random()}`;
            unwrap(await vfs.write(`${root}/f${i}.md`, body));
        }

        // 写入阶段会发大量 SQL，清掉后再 grep，只统计读取路径。
        c.counter.clear();
        const matches = unwrap(await vfs.grep("needle", { pathPrefix: root }));

        // grep 命中全部 500 文件，证明内容批量读正常解出明文。
        assert.equal(matches.length, N);

        // getActiveFiles 走 getByKeys：500 文件一块（≤500）只需 1 条 blob SELECT；
        // 留 ≤ 2 的余量兼容分块边界调整。
        const blobSelects = c.counter.countBySubstring("FROM vfs_content_blob WHERE content_hash IN");
        assert.ok(blobSelects <= 2, `blob SELECT 次数应 ≤ 2，实际 ${blobSelects}`);
    });
});

// ---------------------------------------------------------------------------
// T-DEL2：递归删除前缀 100 文件 DELETE = 1
// ---------------------------------------------------------------------------

describe("T-DEL2 递归删除前缀批量删", () => {
    it("删 100 文件只发 1 条 DELETE FROM vfs_entry", async () => {
        const c = getCtx();
        const project = unwrap(await c.projects.create("p-del2"));
        const vfs = c.projectVfs(project.id);

        const N = 100;
        // 统一路径模型：写入与删除都走同一绝对前缀（项目 workplace 子树）。
        const prefix = `/projects/${project.id}/workplace/tree`;
        for (let i = 0; i < N; i++) {
            unwrap(await vfs.write(`${prefix}/f${i}.md`, `body-${i}`));
        }

        c.counter.clear();
        unwrap(await vfs.rm(prefix, { recursive: true }));

        const entryDeletes = c.counter.countBySubstring("DELETE FROM vfs_entry");
        assert.equal(entryDeletes, 1, `DELETE FROM vfs_entry 次数应为 1，实际 ${entryDeletes}`);

        // 删完后前缀下应空。
        const repo = new SqliteVfsEntryRepository(new TdbcTemplate(c.conn));
        assert.deepEqual(unwrap(await repo.queryByPrefix(prefix)), []);
    });

    it("不存在的路径递归删除报 VFS_NOT_FOUND 且不发 DELETE", async () => {
        const c = getCtx();
        const project = unwrap(await c.projects.create("p-del2-empty"));

        c.counter.clear();
        await rejectsErr(
            () => c.projectVfs(project.id).rm(`/projects/${project.id}/workplace/none`, { recursive: true }),
            (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
            },
        );
        assert.equal(c.counter.countBySubstring("DELETE FROM vfs_entry"), 0);
    });
});

// ---------------------------------------------------------------------------
// T-GC2：blob GC 500 孤立 blob DELETE = 1，且不再全表扫引用集
// ---------------------------------------------------------------------------

describe("T-GC2 blob GC 单条 DELETE", () => {
    it("500 孤立 blob 只发 1 条 DELETE FROM vfs_content_blob", async () => {
        const c = getCtx();
        const store = new SqliteVfsContentRepository(new TdbcTemplate(c.conn));

        // 直接 put 500 个内容不同的孤立 blob（无 entry / revision 引用）。
        const N = 500;
        for (let i = 0; i < N; i++) {
            unwrap(await store.insert(`orphan-blob-${i}-${Math.random()}`));
        }

        c.counter.clear();
        const deleted = unwrap(await new SqliteVfsContentRepository(new TdbcTemplate(c.conn)).deleteUnreferenced());

        // 同库前序用例可能留下别的孤立 blob，只断言至少清扫本次这 N 个。
        assert.ok(deleted >= N, `应至少清扫 ${N} 个孤立 blob，实际 ${deleted}`);

        // gc 的 NOT IN 子查询嵌在同一条 DELETE 里，孤立 blob 清扫只需 1 条 DELETE。
        const blobDeletes = c.counter.countBySubstring("DELETE FROM vfs_content_blob");
        assert.equal(blobDeletes, 1, `DELETE FROM vfs_content_blob 次数应为 1，实际 ${blobDeletes}`);

        // 不应再独立发出「扫 entry / revision 引用集」的 SELECT。
        const standaloneEntrySelects = c.counter.all().filter((r) => r.sql.startsWith("SELECT content_hash FROM vfs_entry")).length;
        const standaloneRevisionSelects = c.counter.all().filter((r) => r.sql.startsWith("SELECT content_hash FROM vfs_revision")).length;
        assert.equal(standaloneEntrySelects, 0, `不应再独立发出 vfs_entry 引用集 SELECT，实际 ${standaloneEntrySelects}`);
        assert.equal(standaloneRevisionSelects, 0, `不应再独立发出 vfs_revision 引用集 SELECT，实际 ${standaloneRevisionSelects}`);
    });
});
