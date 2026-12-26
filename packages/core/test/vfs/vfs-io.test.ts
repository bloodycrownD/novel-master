/**
 * VFS 导入导出入口（VfsIoService）：zip / 角色卡整树替换导入、批量文件导入、
 * zip / 文件导出；目标范围校验、覆盖确认、体积上限。
 *
 * 导入流程：目标前置检查 → 解析字节 → 目标下已有文件且未确认覆盖时返回
 * needs-confirm（冲突列表为目标下已有文件的绝对路径）且零写入；确认后整棵替换。
 *
 * @module test/vfs/vfs-io
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  unzipSync, zipSync  } from "fflate";
import { ZipBuild } from "@novel-master/core/common";
import { DefaultVfsIoService } from "../../src/api/service/vfs/impl/vfs-io.service.js";
import {  CHARACTER_CARD_MAX_INPUT_BYTES  } from "../../src/api/model/vfs/character-card-limits.js";
import {  ZIP_MAX_ENTRY_COUNT, ZIP_MAX_UNCOMPRESSED_BYTES  } from "../../src/api/common/zip/zip-limits.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";
// 本文件混着两种血缘：io 服务是 src 直构（错误 src 血缘），容器行经 harness 装配（错误包侧血缘），
// instanceof 型 is() 必有一边假阴性——统一改用血缘无关的错误键断言。
function isErrorKey(error: unknown, key: string): boolean {
    return error instanceof Error && (error as { key?: string }).key === key;
}

novelMasterTestFixture();

function enc(s: string): Uint8Array {
    return new TextEncoder().encode(s);
}

function cardJsonBytes(tree: unknown): Uint8Array {
    return enc(JSON.stringify(tree));
}

const SAMPLE_CARD = {
    spec: "chara_card_v2",
    data: {
        description: "导入描述",
        first_mes: "开场一",
        character_book: {
            entries: [
                { comment: "设定", keys: ["k1"], content: "世界书正文" },
            ],
        },
    },
};

/** 统一路径模型：targetPath 是全树绝对路径且必须落在六合法根内。 */
async function projectIo(): Promise<{ projectRoot: string; io: DefaultVfsIoService }> {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const projectRoot = `/projects/${project.id}/workplace`;
    const io = new DefaultVfsIoService();
    return { projectRoot, io };
}

describe("VfsIoService（统一导入导出入口）", () => {
    it("T-C7: zip 目标已有文件且未确认 → needs-confirm、零写库；确认后整棵替换", async () => {
        const ctx = getNovelMasterTestContext();
        const { projectRoot, io } = await projectIo();
        const projectVfs = ctx.projectVfs(projectRoot.split("/")[2]!);
        unwrap(await projectVfs.write(`${projectRoot}/stay.md`, "stay"));

        // 损坏字节先于覆盖确认被解析：报归档错误、零写库。
        const corrupt = enc("PK\u0003\u0004 definitely not a real zip");
        await rejectsErr(
            () => io.importZip({ bytes: corrupt, targetPath: projectRoot, overwriteConfirmed: false }),
            (e: unknown) => {
                assert.ok(isErrorKey(e, "VFS_ZIP_INVALID_ARCHIVE"));
            },
        );
        assert.equal(unwrap(await projectVfs.read(`${projectRoot}/stay.md`)).content, "stay");

        // 有效字节未确认：返回 needs-confirm，冲突列出目标下已有文件；零写库。
        const good = ZipBuild.build(new Map([["other.md", "x"]]), []);
        const pending = unwrap(await io.importZip({ bytes: good, targetPath: projectRoot, overwriteConfirmed: false }));
        assert.deepEqual(pending, { status: "needs-confirm", conflicts: [`${projectRoot}/stay.md`] });
        assert.equal(unwrap(await projectVfs.read(`${projectRoot}/stay.md`)).content, "stay");
        await rejectsErr(() => projectVfs.read(`${projectRoot}/other.md`), (e: unknown) => {
            assert.ok(isErrorKey(e, "VFS_NOT_FOUND"));
        });

        // 确认后整棵替换：新文件写入、旧文件不在。
        const applied = unwrap(await io.importZip({ bytes: good, targetPath: projectRoot, overwriteConfirmed: true }));
        assert.deepEqual(applied, { status: "applied", written: 1 });
        assert.equal(unwrap(await projectVfs.read(`${projectRoot}/other.md`)).content, "x");
        await rejectsErr(() => projectVfs.read(`${projectRoot}/stay.md`), (e: unknown) => {
            assert.ok(isErrorKey(e, "VFS_NOT_FOUND"));
        });
    });

    it("T-C7: zip 确认后同一份字节二次调用写入成功；首调即确认直接写入", async () => {
        const ctx = getNovelMasterTestContext();
        const { projectRoot, io } = await projectIo();
        const projectId = projectRoot.split("/")[2]!;
        const vfs = ctx.projectVfs(projectId);
        unwrap(await vfs.write(`${projectRoot}/stay.md`, "stay"));

        const good = ZipBuild.build(new Map([["new.md", "new"]]), []);
        const confirmed = unwrap(await io.importZip({ bytes: good, targetPath: projectRoot, overwriteConfirmed: true }));
        assert.deepEqual(confirmed, { status: "applied", written: 1 });
        assert.equal(unwrap(await vfs.read(`${projectRoot}/new.md`)).content, "new");
        await rejectsErr(() => vfs.read(`${projectRoot}/stay.md`), (e: unknown) => {
            assert.ok(isErrorKey(e, "VFS_NOT_FOUND"));
        });

        // 首调即确认：无需先拿 needs-confirm
        const immediate = ZipBuild.build(new Map([["immediate.md", "now"]]), []);
        const direct = unwrap(await io.importZip({ bytes: immediate, targetPath: projectRoot, overwriteConfirmed: true }));
        assert.deepEqual(direct, { status: "applied", written: 1 });
        assert.equal(unwrap(await vfs.read(`${projectRoot}/immediate.md`)).content, "now");
    });

    it("T-C7: 角色卡导入——已有文件未确认返回 needs-confirm；确认后写入树；首调即确认直接写入", async () => {
        const ctx = getNovelMasterTestContext();
        const { projectRoot, io } = await projectIo();
        const projectId = projectRoot.split("/")[2]!;
        const vfs = ctx.projectVfs(projectId);
        unwrap(await vfs.write(`${projectRoot}/stay.md`, "stay"));

        const card = cardJsonBytes(SAMPLE_CARD);
        const pending = unwrap(await io.importCharacterCard({ bytes: card, targetPath: projectRoot, overwriteConfirmed: false }));
        assert.deepEqual(pending, { status: "needs-confirm", conflicts: [`${projectRoot}/stay.md`] });
        assert.equal(unwrap(await vfs.read(`${projectRoot}/stay.md`)).content, "stay");

        const confirmed = unwrap(await io.importCharacterCard({ bytes: card, targetPath: projectRoot, overwriteConfirmed: true }));
        assert.equal(confirmed.status, "applied");
        if (confirmed.status !== "applied") {
            return;
        }
        assert.ok(confirmed.written > 0);
        await rejectsErr(() => vfs.read(`${projectRoot}/stay.md`), (e: unknown) => {
            assert.ok(isErrorKey(e, "VFS_NOT_FOUND"));
        });

        // 首调即确认：目标是空目录 → 无需确认直接写入。
        const emptyRoot = `${projectRoot}/fresh`;
        const direct = unwrap(await io.importCharacterCard({ bytes: card, targetPath: emptyRoot, overwriteConfirmed: true }));
        assert.equal(direct.status, "applied");
    });

    it("T-C8: 批量文件同名冲突返回 needs-confirm；确认后覆盖成功；无冲突未确认直接写入", async () => {
        const { projectRoot, io } = await projectIo();
        const ctx = getNovelMasterTestContext();
        const vfs = ctx.projectVfs(projectRoot.split("/")[2]!);
        unwrap(await vfs.write(`${projectRoot}/dir/a.md`, "old"));

        const bytes = enc("new-content");
        const first = unwrap(await io.importFiles({ targetDir: `${projectRoot}/dir`, overwriteConfirmed: false, entries: [
            { kind: "file", relativePath: "a.md", bytes },
        ] }));
        assert.deepEqual(first, { kind: "needs-confirm", conflicts: [`${projectRoot}/dir/a.md`] });
        assert.equal(unwrap(await vfs.read(`${projectRoot}/dir/a.md`)).content, "old");

        const applied = unwrap(await io.importFiles({ targetDir: `${projectRoot}/dir`, overwriteConfirmed: true, entries: [
            { kind: "file", relativePath: "a.md", bytes },
        ] }));
        assert.deepEqual(applied, { kind: "done", written: [`${projectRoot}/dir/a.md`], skippedBinary: [] });
        assert.equal(unwrap(await vfs.read(`${projectRoot}/dir/a.md`)).content, "new-content");

        // 无冲突：未确认也直接写入
        const fresh = unwrap(await io.importFiles({ targetDir: `${projectRoot}/dir`, overwriteConfirmed: false, entries: [
            { kind: "file", relativePath: "b.md", bytes: enc("b") },
        ] }));
        assert.deepEqual(fresh, { kind: "done", written: [`${projectRoot}/dir/b.md`], skippedBinary: [] });
        assert.equal(unwrap(await vfs.read(`${projectRoot}/dir/b.md`)).content, "b");
    });

    it("T-C9: ZIP 解压后总量超 32MB → VFS_ZIP_PAYLOAD_TOO_LARGE", async () => {
        const { projectRoot, io } = await projectIo();
        const big = new Uint8Array(ZIP_MAX_UNCOMPRESSED_BYTES + 1).fill(0x61);
        const zip = zipSync({ "big.txt": big });
        const result = await io.importZip({ bytes: zip, targetPath: projectRoot, overwriteConfirmed: true });
        assert.ok(!result.ok, "解压后超 32MB 应被体积闸拒绝");
        assert.ok(!result.ok && isErrorKey(result.error, "VFS_ZIP_PAYLOAD_TOO_LARGE"));
    });

    it("T-C9: ZIP 条目超 5000 → VFS_ZIP_PAYLOAD_TOO_LARGE", async () => {
        const { projectRoot, io } = await projectIo();
        const entries: Record<string, Uint8Array> = {};
        for (let i = 0; i <= ZIP_MAX_ENTRY_COUNT; i++) {
            entries[`e${String(i).padStart(5, "0")}.md`] = enc("x");
        }
        const zip = zipSync(entries);
        const result = await io.importZip({ bytes: zip, targetPath: projectRoot, overwriteConfirmed: true });
        assert.ok(!result.ok, "条目超 5000 应被条数闸拒绝");
        assert.ok(!result.ok && isErrorKey(result.error, "VFS_ZIP_PAYLOAD_TOO_LARGE"));
    });

    it("T-C9: 角色卡原始输入超 48MB 且未确认时先返回 VFS_CHARACTER_CARD_TOO_LARGE", async () => {
        const { projectRoot, io } = await projectIo();
        const oversized = new Uint8Array(CHARACTER_CARD_MAX_INPUT_BYTES + 1);
        const result = await io.importCharacterCard({ bytes: oversized, targetPath: projectRoot, overwriteConfirmed: false });
        assert.ok(!result.ok, "48MB 原始输入闸应先于 needs-confirm 返回");
        assert.ok(!result.ok && isErrorKey(result.error, "VFS_CHARACTER_CARD_TOO_LARGE"));
    });

    it("目标路径不在合法根 / 是文件 / 是根目录时按新错误码拒绝", async () => {
        const { projectRoot, io } = await projectIo();
        const ctx = getNovelMasterTestContext();
        const vfs = ctx.projectVfs(projectRoot.split("/")[2]!);
        unwrap(await vfs.write(`${projectRoot}/file.md`, "x"));

        const outside = await io.importZip({ bytes: ZipBuild.build(new Map([["a.md", "a"]]), []), targetPath: "/elsewhere", overwriteConfirmed: true });
        assert.ok(!outside.ok && isErrorKey(outside.error, "VFS_FORBIDDEN"));

        const rootTarget = await io.importZip({ bytes: ZipBuild.build(new Map([["a.md", "a"]]), []), targetPath: "/", overwriteConfirmed: true });
        assert.ok(!rootTarget.ok && isErrorKey(rootTarget.error, "VFS_INVALID_PATH"));

        const fileTarget = await io.importZip({ bytes: ZipBuild.build(new Map([["a.md", "a"]]), []), targetPath: `${projectRoot}/file.md`, overwriteConfirmed: true });
        assert.ok(!fileTarget.ok && isErrorKey(fileTarget.error, "VFS_NOT_A_DIRECTORY"));
    });

    it("T-C10: 导出 zip 与单文件的字节与改前一致", async () => {
        const ctx = getNovelMasterTestContext();
        const { projectRoot, io } = await projectIo();
        const vfs = ctx.projectVfs(projectRoot.split("/")[2]!);
        unwrap(await vfs.write(`${projectRoot}/a/x.md`, "中文内容-x"));
        unwrap(await vfs.write(`${projectRoot}/a/sub/y.md`, "y-内容"));

        const zipped = unwrap(await io.exportZip({ baseDirectory: `${projectRoot}/a`, paths: [`${projectRoot}/a`] }));
        const entries = unzipSync(zipped);
        assert.deepEqual(Object.keys(entries).sort(), ["sub/", "sub/y.md", "x.md"]);
        assert.equal(new TextDecoder().decode(entries["x.md"]!), "中文内容-x");
        assert.equal(new TextDecoder().decode(entries["sub/y.md"]!), "y-内容");

        // 单文件导出：字节即明文 UTF-8
        const exported = unwrap(await io.exportFiles({ paths: [`${projectRoot}/a/x.md`] }));
        assert.equal(exported.files.length, 1);
        assert.equal(exported.files[0]!.content, "中文内容-x");
        assert.equal(new TextDecoder().decode(new TextEncoder().encode(exported.files[0]!.content)), "中文内容-x");

        // 基准目录自己是文件 → 报 VFS_ZIP_INVALID_PATH
        await rejectsErr(
            () => io.exportZip({ baseDirectory: `${projectRoot}/a/x.md`, paths: [`${projectRoot}/a/x.md`] }),
            (e: unknown) => {
                assert.ok(isErrorKey(e, "VFS_ZIP_INVALID_PATH"));
            },
        );
    });
});
