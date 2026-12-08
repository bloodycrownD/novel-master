import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import {  AppErrorOps  } from "../../src/internal/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  unzipSync, zipSync  } from "fflate";
import { DefaultVfsIoService } from "@/api/service/vfs/impl/vfs-io.service.js";
import {  VfsZipBuild  } from "../../src/internal/domain/component/zip/vfs-zip-build.js";
import {  CHARACTER_CARD_MAX_INPUT_BYTES  } from "../../src/internal/domain/model/character-card/character-card-limits.js";
import {  VFS_ZIP_MAX_ENTRY_COUNT, VFS_ZIP_MAX_UNCOMPRESSED_BYTES  } from "../../src/internal/domain/component/zip/vfs-zip-validate.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  VfsZipIoManager  } from "../../src/internal/domain/manager/vfs/vfs-zip-io.manager.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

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

/** 统一路径模型：io 服务单参请求，targetDir 是全树绝对路径且必须落在六合法根内（§3.6）。 */
async function projectIo(): Promise<{projectRoot: string; io: DefaultVfsIoService}> {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const projectRoot = `/projects/${project.id}/workplace`;
    const io = new DefaultVfsIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn));
    return {projectRoot, io};
}

describe("VfsIoService（统一导入导出入口）", () => {
    it("T-C7: zip 未确认无条件 needs-confirm（损坏字节也不解析）、零写库", async () => {
        const ctx = getNovelMasterTestContext();
        const {projectRoot, io} = await projectIo();
        const vfs = ctx.projectVfs(projectRoot);
        await vfs.write(`${projectRoot}/stay.md`, "stay");

        // 损坏字节未确认：返回待确认而不是解析错误（证明字节未被解析）
        const corrupt = enc("PK\u0003\u0004 definitely not a real zip");
        const first = unwrap(await io.import({format: "zip", targetDir: projectRoot, bytes: corrupt, fileName: "broken.zip", overwriteConfirmed: false}));
        assert.deepEqual(first, {kind: "needs-confirm", conflicts: [], unit: "subtree"});
        assert.equal(unwrap(await vfs.read(`${projectRoot}/stay.md`)).content, "stay");

        // 有效字节未确认：同样待确认、零写库（替换未发生）
        const good = VfsZipBuild.build(new Map([["other.md", "x"]]));
        const second = unwrap(await io.import({format: "zip", targetDir: projectRoot, bytes: good, fileName: "good.zip", overwriteConfirmed: false}));
        assert.deepEqual(second, {kind: "needs-confirm", conflicts: [], unit: "subtree"});
        assert.equal(unwrap(await vfs.read(`${projectRoot}/stay.md`)).content, "stay");
        await rejectsErr(() => vfs.read(`${projectRoot}/other.md`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });
    });

    it("T-C7: zip 确认后同一份字节二次调用写入成功；首调即确认直接写入", async () => {
        const ctx = getNovelMasterTestContext();
        const {projectRoot, io} = await projectIo();
        const vfs = ctx.projectVfs(projectRoot);
        await vfs.write(`${projectRoot}/stay.md`, "stay");

        const good = VfsZipBuild.build(new Map([["new.md", "new"]]));
        const confirmed = unwrap(await io.import({format: "zip", targetDir: projectRoot, bytes: good, fileName: "good.zip", overwriteConfirmed: true}));
        assert.deepEqual(confirmed, {kind: "done", written: 1, skipped: 0});
        assert.equal(unwrap(await vfs.read(`${projectRoot}/new.md`)).content, "new");
        await rejectsErr(() => vfs.read(`${projectRoot}/stay.md`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });

        // 首调即确认：无需先拿 needs-confirm
        const immediate = VfsZipBuild.build(new Map([["immediate.md", "now"]]));
        const direct = unwrap(await io.import({format: "zip", targetDir: projectRoot, bytes: immediate, fileName: "now.zip", overwriteConfirmed: true}));
        assert.deepEqual(direct, {kind: "done", written: 1, skipped: 0});
        assert.equal(unwrap(await vfs.read(`${projectRoot}/immediate.md`)).content, "now");
    });

    it("T-C7: 角色卡未确认无条件 needs-confirm（损坏字节也不解析）；确认后写入成功；首调即确认直接写入", async () => {
        const ctx = getNovelMasterTestContext();
        const {projectRoot, io} = await projectIo();
        const vfs = ctx.projectVfs(projectRoot);
        await vfs.write(`${projectRoot}/stay.md`, "stay");

        const corrupt = enc("this is not a png nor a json card");
        const first = unwrap(await io.import({format: "character-card", targetDir: projectRoot, bytes: corrupt, fileName: "broken.png", overwriteConfirmed: false}));
        assert.deepEqual(first, {kind: "needs-confirm", conflicts: [], unit: "subtree"});
        assert.equal(unwrap(await vfs.read(`${projectRoot}/stay.md`)).content, "stay");

        const card = cardJsonBytes(SAMPLE_CARD);
        const second = unwrap(await io.import({format: "character-card", targetDir: projectRoot, bytes: card, fileName: "card.json", overwriteConfirmed: false}));
        assert.deepEqual(second, {kind: "needs-confirm", conflicts: [], unit: "subtree"});
        assert.equal(unwrap(await vfs.read(`${projectRoot}/stay.md`)).content, "stay");

        const confirmed = unwrap(await io.import({format: "character-card", targetDir: projectRoot, bytes: card, fileName: "card.json", overwriteConfirmed: true}));
        assert.equal(confirmed.kind, "done");
        assert.ok(confirmed.written > 0);
        await rejectsErr(() => vfs.read(`${projectRoot}/stay.md`), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_NOT_FOUND"));
        });

        // 首调即确认
        const entries = unwrap(await vfs.list(projectRoot, {recursive: true}));
        for (const entry of entries.filter((e) => e.kind === "file")) {
            unwrap(await vfs.delete(entry.path, {recursive: true}));
        }
        const direct = unwrap(await io.import({format: "character-card", targetDir: projectRoot, bytes: card, fileName: "card.json", overwriteConfirmed: true}));
        assert.equal(direct.kind, "done");
        assert.ok(direct.written > 0);
    });

    it("T-C8: 单文件同名冲突返回 needs-confirm{unit:'file'}；确认后覆盖成功；无冲突未确认直接写入", async () => {
        const {projectRoot, io} = await projectIo();
        const ctx = getNovelMasterTestContext();
        const vfs = ctx.projectVfs(projectRoot);
        await vfs.write(`${projectRoot}/dir/a.md`, "old");

        const bytes = enc("new-content");
        const first = unwrap(await io.import({format: "file", targetDir: `${projectRoot}/dir`, bytes, fileName: "a.md", overwriteConfirmed: false}));
        assert.deepEqual(first, {kind: "needs-confirm", conflicts: [`${projectRoot}/dir/a.md`], unit: "file"});
        assert.equal(unwrap(await vfs.read(`${projectRoot}/dir/a.md`)).content, "old");

        const applied = unwrap(await io.import({format: "file", targetDir: `${projectRoot}/dir`, bytes, fileName: "a.md", overwriteConfirmed: true}));
        assert.deepEqual(applied, {kind: "done", written: 1, skipped: 0});
        assert.equal(unwrap(await vfs.read(`${projectRoot}/dir/a.md`)).content, "new-content");

        // 无冲突：未确认也直接写入
        const fresh = unwrap(await io.import({format: "file", targetDir: `${projectRoot}/dir`, bytes: enc("b"), fileName: "b.md", overwriteConfirmed: false}));
        assert.deepEqual(fresh, {kind: "done", written: 1, skipped: 0});
        assert.equal(unwrap(await vfs.read(`${projectRoot}/dir/b.md`)).content, "b");
    });

    it("T-C9: ZIP 解压后总量超 32MB → VFS_ZIP_PAYLOAD_TOO_LARGE（确认后的那次调用返回）", async () => {
        const {projectRoot, io} = await projectIo();
        const big = new Uint8Array(VFS_ZIP_MAX_UNCOMPRESSED_BYTES + 1).fill(0x61);
        const zip = zipSync({"big.txt": big});
        const result = await io.import({format: "zip", targetDir: projectRoot, bytes: zip, fileName: "big.zip", overwriteConfirmed: true});
        assert.ok(!result.ok, "解压后超 32MB 应被体积闸拒绝");
        assert.ok(AppErrorOps.is(result.error, "VFS_ZIP_PAYLOAD_TOO_LARGE"));
    });

    it("T-C9: ZIP 条目超 5000 → VFS_ZIP_PAYLOAD_TOO_LARGE", async () => {
        const {projectRoot, io} = await projectIo();
        const entries: Record<string, Uint8Array> = {};
        for (let i = 0; i <= VFS_ZIP_MAX_ENTRY_COUNT; i++) {
            entries[`e${String(i).padStart(5, "0")}.md`] = enc("x");
        }
        const zip = zipSync(entries);
        const result = await io.import({format: "zip", targetDir: projectRoot, bytes: zip, fileName: "many.zip", overwriteConfirmed: true});
        assert.ok(!result.ok, "条目超 5000 应被条数闸拒绝");
        assert.ok(AppErrorOps.is(result.error, "VFS_ZIP_PAYLOAD_TOO_LARGE"));
    });

    it("T-C9: 角色卡原始输入超 48MB 且未确认时先返回 VFS_CHARACTER_CARD_TOO_LARGE", async () => {
        const {projectRoot, io} = await projectIo();
        const oversized = new Uint8Array(CHARACTER_CARD_MAX_INPUT_BYTES + 1);
        const result = await io.import({format: "character-card", targetDir: projectRoot, bytes: oversized, fileName: "big.png", overwriteConfirmed: false});
        assert.ok(!result.ok, "48MB 原始输入闸应先于 needs-confirm 返回");
        assert.ok(AppErrorOps.is(result.error, "VFS_CHARACTER_CARD_TOO_LARGE"));
    });

    it("T-C10: 导出 zip 与单文件的字节与改前一致", async () => {
        const ctx = getNovelMasterTestContext();
        const {projectRoot, io} = await projectIo();
        const vfs = ctx.projectVfs(projectRoot);
        await vfs.write(`${projectRoot}/a/x.md`, "中文内容-x");
        await vfs.write(`${projectRoot}/a/sub/y.md`, "y-内容");

        const zipped = unwrap(await io.export({format: "zip", path: `${projectRoot}/a`}));
        const entries = unzipSync(zipped);
        assert.equal(new TextDecoder().decode(entries["x.md"]!), "中文内容-x");
        assert.equal(new TextDecoder().decode(entries["sub/y.md"]!), "y-内容");

        // 与旧协作对象出口（改前链路）导出的归档内容一致
        const legacy = new VfsZipIoManager(ctx.conn, new SqliteVfsEntryRepository(ctx.conn));
        const legacyEntries = unzipSync(unwrap(await legacy.export({directoryPath: `${projectRoot}/a`})));
        assert.deepEqual(Object.keys(entries).sort(), Object.keys(legacyEntries).sort());
        for (const name of Object.keys(entries)) {
            assert.equal(new TextDecoder().decode(entries[name]!), new TextDecoder().decode(legacyEntries[name]!));
        }

        // 单文件导出：字节即明文 UTF-8
        const single = unwrap(await io.export({format: "file", path: `${projectRoot}/a/x.md`}));
        assert.equal(new TextDecoder().decode(single), "中文内容-x");

        // 目录传给单文件导出 → 报目标非法
        await rejectsErr(() => io.export({format: "file", path: `${projectRoot}/a`}), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_SINGLE_FILE_EXPORT_TARGET_INVALID"));
        });
    });
});
