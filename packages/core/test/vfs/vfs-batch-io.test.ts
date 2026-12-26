/**
 * 批量文件导入导出（VfsIoService.importFiles / exportFiles）验收。
 *
 * 导入：目标是目录下的相对路径拼成的文件树；目标已有同名文件且未确认覆盖时返回
 * needs-confirm 且零写入；无效 UTF-8 进 skippedBinary；空目录条目建目录节点。
 * 导出：文件项带「相对选中路径的父目录」的 relativePath，目录项另列 directoryPaths；
 * 重叠选中按绝对路径去重。
 *
 * @module test/vfs/vfs-batch-io
 */

import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";
// 容器行抛出的错误是包侧血缘（harness 装配），身份断言必须用同血缘的 AppErrorOps，同 mcp-manager 修复。
import { AppErrorOps } from "@novel-master/core/common";
import { DefaultVfsIoService } from "../../src/api/service/vfs/impl/vfs-io.service.js";
import type { VfsImportFileEntry } from "../../src/api/model/vfs/vfs-io.js";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

function enc(s: string): Uint8Array {
    return new TextEncoder().encode(s);
}

describe("VfsIoService 批量文件导入导出", () => {
    let io: DefaultVfsIoService;
    before(() => {
        io = new DefaultVfsIoService();
    });
    after(() => {
        io = undefined as unknown as DefaultVfsIoService;
    });

    /** 条目表与正文表各自的行数：零写入断言用。 */
    async function rowCounts(conn: TdbcConnection): Promise<{ entries: number; blobs: number }> {
        const entries = await conn.query<{ n: number }>("SELECT COUNT(*) AS n FROM vfs_entry", []);
        const blobs = await conn.query<{ n: number }>("SELECT COUNT(*) AS n FROM vfs_content_blob", []);
        return { entries: Number(entries[0]!.n), blobs: Number(blobs[0]!.n) };
    }

    async function newWorkplace() {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        return { root: `/projects/${project.id}/workplace`, vfs: ctx.projectVfs(project.id) };
    }

    it("T-B1: ingest two files into /chap keeps siblings", async () => {
        const { root, vfs } = await newWorkplace();
        unwrap(await vfs.write(`${root}/keep.md`, "keep"));

        const outcome = unwrap(await io.importFiles({ targetDir: `${root}/chap`, overwriteConfirmed: false, entries: [
            { kind: "file", relativePath: "a.md", bytes: enc("A") },
            { kind: "file", relativePath: "b.md", bytes: enc("B") },
        ] }));

        assert.equal(outcome.kind, "done");
        if (outcome.kind !== "done") {
            return;
        }
        assert.deepEqual([...outcome.written].sort(), [`${root}/chap/a.md`, `${root}/chap/b.md`]);
        assert.deepEqual(outcome.skippedBinary, []);
        assert.equal(unwrap(await vfs.read(`${root}/keep.md`)).content, "keep");
        assert.equal(unwrap(await vfs.read(`${root}/chap/a.md`)).content, "A");
    });

    it("T-B2: conflicts without confirm → needs-confirm 且零写入", async () => {
        const { root, vfs } = await newWorkplace();
        unwrap(await vfs.write(`${root}/chap/a.md`, "old"));

        const outcome = unwrap(await io.importFiles({ targetDir: `${root}/chap`, overwriteConfirmed: false, entries: [
            { kind: "file", relativePath: "a.md", bytes: enc("new") },
        ] }));

        assert.equal(outcome.kind, "needs-confirm");
        if (outcome.kind !== "needs-confirm") {
            return;
        }
        assert.deepEqual(outcome.conflicts, [`${root}/chap/a.md`]);
        assert.equal(unwrap(await vfs.read(`${root}/chap/a.md`)).content, "old");
    });

    it("T-B2b: 确认覆盖后写入新内容", async () => {
        const { root, vfs } = await newWorkplace();
        unwrap(await vfs.write(`${root}/chap/a.md`, "old"));

        const outcome = unwrap(await io.importFiles({ targetDir: `${root}/chap`, overwriteConfirmed: true, entries: [
            { kind: "file", relativePath: "a.md", bytes: enc("new") },
        ] }));

        assert.equal(outcome.kind, "done");
        if (outcome.kind !== "done") {
            return;
        }
        assert.deepEqual(outcome.written, [`${root}/chap/a.md`]);
        assert.equal(unwrap(await vfs.read(`${root}/chap/a.md`)).content, "new");
    });

    it("T-B3: invalid UTF-8 goes to skippedBinary, not written", async () => {
        const { root, vfs } = await newWorkplace();

        const bad = new Uint8Array([0xff, 0xfe, 0xfd]);
        const outcome = unwrap(await io.importFiles({ targetDir: root, overwriteConfirmed: false, entries: [
            { kind: "file", relativePath: "bad.bin", bytes: bad },
            { kind: "file", relativePath: "ok.md", bytes: enc("ok") },
        ] }));

        assert.equal(outcome.kind, "done");
        if (outcome.kind !== "done") {
            return;
        }
        assert.deepEqual(outcome.written, [`${root}/ok.md`]);
        assert.deepEqual(outcome.skippedBinary, ["bad.bin"]);
        await rejectsErr(() => vfs.read(`${root}/bad.bin`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
    });

    it("T-B4: empty directory entry creates directory node", async () => {
        const { root, vfs } = await newWorkplace();

        const outcome = unwrap(await io.importFiles({ targetDir: root, overwriteConfirmed: false, entries: [
            { kind: "directory", relativePath: "empty" },
        ] }));

        assert.equal(outcome.kind, "done");
        assert.deepEqual(outcome.kind === "done" ? outcome.written : [], []);
        const listed = unwrap(await vfs.ls(root));
        const empty = listed.find((e) => e.path === `${root}/empty`);
        assert.ok(empty);
        assert.equal(empty.kind, "directory");
    });

    it("T-B5: export relativePath 相对选中路径的父目录，保留结构", async () => {
        const { root, vfs } = await newWorkplace();
        unwrap(await vfs.write(`${root}/chap/a.md`, "A"));
        unwrap(await vfs.write(`${root}/chap/sub/b.md`, "B"));

        const exported = unwrap(await io.exportFiles({ paths: [`${root}/chap`] }));
        const rels = exported.files.map((f) => f.relativePath).sort();
        assert.deepEqual(rels, ["chap/a.md", "chap/sub/b.md"]);
        assert.deepEqual(exported.directoryPaths, [`${root}/chap`, `${root}/chap/sub`], "目录项含选中的目录自身与其下子树");
    });

    it("T-B10: 多选两个同名文件（不同父目录）都导出，靠 path 区分（relativePath 各相对自己的父目录）", async () => {
        const { root, vfs } = await newWorkplace();
        unwrap(await vfs.write(`${root}/卷一/第一章.md`, "A"));
        unwrap(await vfs.write(`${root}/卷二/第一章.md`, "B"));

        const exported = unwrap(await io.exportFiles({ paths: [`${root}/卷一/第一章.md`, `${root}/卷二/第一章.md`] }));
        assert.equal(exported.files.length, 2);
        assert.deepEqual(exported.files.map((f) => f.path).sort(), [`${root}/卷一/第一章.md`, `${root}/卷二/第一章.md`].sort());
        assert.deepEqual(exported.files.map((f) => f.relativePath), ["第一章.md", "第一章.md"], "各自相对自己父目录");
        assert.equal(exported.files.find((f) => f.path === `${root}/卷一/第一章.md`)!.content, "A");
        assert.equal(exported.files.find((f) => f.path === `${root}/卷二/第一章.md`)!.content, "B");
    });

    it("T-B11: 单选一个文件仍导出该文件（裸名，防锚点取自身丢掉）", async () => {
        const { root, vfs } = await newWorkplace();
        unwrap(await vfs.write(`${root}/卷一/第一章.md`, "A"));

        const exported = unwrap(await io.exportFiles({ paths: [`${root}/卷一/第一章.md`] }));
        assert.equal(exported.files.length, 1);
        assert.equal(exported.files[0]!.relativePath, "第一章.md");
        assert.deepEqual(exported.directoryPaths, []);
    });

    it("T-B12: 目录与其子文件同时选中：文件按绝对路径只导出一次", async () => {
        const { root, vfs } = await newWorkplace();
        unwrap(await vfs.write(`${root}/卷一/a.md`, "单文件"));
        unwrap(await vfs.write(`${root}/卷一/子/b.md`, "目录里的"));

        const exported = unwrap(await io.exportFiles({ paths: [`${root}/卷一/a.md`, `${root}/卷一`] }));
        const paths = exported.files.map((f) => f.path);
        assert.equal(new Set(paths).size, paths.length, "files 不得含重复项");
        assert.deepEqual([...paths].sort(), [`${root}/卷一/a.md`, `${root}/卷一/子/b.md`].sort());
    });

    it("T-B7: 同路径同时给文件与目录条目 → 业务错误码拒绝且零写入", async () => {
        const { root, vfs } = await newWorkplace();
        const ctx = getNovelMasterTestContext();
        const entries: VfsImportFileEntry[] = [
            { kind: "file", relativePath: "foo", bytes: enc("file") },
            { kind: "directory", relativePath: "foo" },
        ];
        const before = await rowCounts(ctx.conn);
        const result = await io.importFiles({ targetDir: root, overwriteConfirmed: false, entries });
        assert.equal(result.ok, false, "同路径既文件又是目录应被拒");
        if (result.ok) {
            return;
        }
        // 应然行为：业务错误码（VFS_ 段），不是数据库 UNIQUE 撞出来的基础设施错。
        assert.ok(result.error.key.startsWith("VFS_"), `应是 VFS_ 业务错误码，实际 ${result.error.key}`);
        assert.notEqual(result.error.key, "INFRA_UNEXPECTED_ERROR");
        assert.deepEqual(await rowCounts(ctx.conn), before, "被拒的导入不写任何条目与正文");
        await rejectsErr(() => vfs.read(`${root}/foo`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
    });

    it("T-B9: 文件作为另一文件父路径 → 业务错误码拒绝且零写入", async () => {
        const { root, vfs } = await newWorkplace();
        const ctx = getNovelMasterTestContext();
        const entries: VfsImportFileEntry[] = [
            { kind: "file", relativePath: "foo", bytes: enc("parent") },
            { kind: "file", relativePath: "foo/bar.txt", bytes: enc("child") },
        ];
        const before = await rowCounts(ctx.conn);
        const result = await io.importFiles({ targetDir: root, overwriteConfirmed: false, entries });
        assert.equal(result.ok, false, "文件被当作另一文件的父路径应被拒");
        if (result.ok) {
            return;
        }
        assert.ok(result.error.key.startsWith("VFS_"), `应是 VFS_ 业务错误码，实际 ${result.error.key}`);
        assert.notEqual(result.error.key, "INFRA_UNEXPECTED_ERROR");
        assert.deepEqual(await rowCounts(ctx.conn), before, "被拒的导入不写任何条目与正文");
        await rejectsErr(() => vfs.read(`${root}/foo/bar.txt`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
    });
});
