import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { VfsService } from "@novel-master/core/service/vfs";
import type { VfsEntryMeta } from "../../src/api/model/vfs/vfs-entry-meta.js";

import { unwrap } from "../helpers/result-unwrap.js";
import { freshCore } from "../helpers/fresh-core.js";
import { boundWorkplace } from "../helpers/bound-workplace.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { buildBrokenPngBytes } from "./helpers/png-chara-fixture.js";
import { AppError } from "../../src/api/common/errors/app-error.js";

novelMasterTestFixture();

async function listFilePaths(vfs: VfsService, dir = "/"): Promise<string[]> {
    const entries = unwrap(await vfs.tree(dir));
    return entries.filter((entry) => entry.kind === "file").map((entry) => entry.path).sort();
}

/** 目录自身的条目元信息（含规则）：从父目录的列表里按路径找。 */
async function dirMeta(vfs: VfsService, dir: string): Promise<VfsEntryMeta> {
    const parent = dir.slice(0, dir.lastIndexOf("/")) || "/";
    const entry = unwrap(await vfs.ls(parent)).find((candidate) => candidate.path === dir);
    assert.ok(entry != null, `${dir} 应在父目录 ${parent} 下`);
    return entry;
}

const SAMPLE_V2 = {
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

const SAMPLE_V2_BYTES = new TextEncoder().encode(JSON.stringify(SAMPLE_V2));

describe("VfsIoService.importCharacterCard", () => {
    it("T-C7: 目标 角色子树覆盖且同级 大纲子树保留", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc7-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
        unwrap(await ctx.sessionVfs(project.id, session.id).write(`${wp}/角色/旧文件.md`, "old"));
        unwrap(await ctx.sessionVfs(project.id, session.id).write(`${wp}/大纲/保留.md`, "outline"));
        const vfs = ctx.sessionVfs(project.id, session.id);

        const io = freshCore(ctx.conn).get("vfsIoService");
        const outcome = unwrap(await io.importCharacterCard({ bytes: SAMPLE_V2_BYTES, targetPath: `${wp}/角色`, overwriteConfirmed: true }));

        assert.deepEqual(outcome, { status: "applied", written: 3 });
        assert.equal((unwrap(await vfs.read(`${wp}/角色/角色描述.md`))).content, "导入描述");
        assert.equal((unwrap(await vfs.read(`${wp}/角色/开场/开场001.md`))).content, "开场一");
        assert.ok((unwrap(await vfs.read(`${wp}/角色/世界书/设定.md`))).content.includes("世界书正文"));
        const staleOld = await vfs.read(`${wp}/角色/旧文件.md`);
        assert.ok(!staleOld.ok, "被覆盖的旧文件应走 Err 通道");
        assert.equal((unwrap(await vfs.read(`${wp}/大纲/保留.md`))).content, "outline");
    });

    it("T-C8: 目标下已有文件且未确认覆盖 → needs-confirm，子树不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc8-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
        unwrap(await vfs.write(`${wp}/角色/stay.md`, "stay"));

        const io = freshCore(ctx.conn).get("vfsIoService");
        const outcome = unwrap(await io.importCharacterCard({ bytes: SAMPLE_V2_BYTES, targetPath: `${wp}/角色` }));
        assert.equal(outcome.status, "needs-confirm");
        if (outcome.status === "needs-confirm") {
            assert.deepEqual([...outcome.conflicts], [`${wp}/角色/stay.md`]);
        }
        assert.equal((unwrap(await vfs.read(`${wp}/角色/stay.md`))).content, "stay");
        assert.deepEqual(await listFilePaths(vfs, `${wp}/角色`), [`${wp}/角色/stay.md`]);
    });

    it("T-C9: 角色卡解析失败 → VFS_CHARACTER_CARD_UNRECOGNIZED，子树不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc9-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
        unwrap(await vfs.write(`${wp}/角色/stay.md`, "stay-bytes"));

        const io = freshCore(ctx.conn).get("vfsIoService");
        const broken = await io.importCharacterCard({ bytes: buildBrokenPngBytes(), targetPath: `${wp}/角色`, overwriteConfirmed: true });
        assert.ok(!broken.ok, "解析失败应走 Err 通道");
        if (!broken.ok) {
            assert.ok(broken.error instanceof AppError);
            assert.equal(broken.error.key, "VFS_CHARACTER_CARD_UNRECOGNIZED");
        }
        assert.deepEqual(await listFilePaths(vfs, `${wp}/角色`), [`${wp}/角色/stay.md`]);
        assert.equal((unwrap(await vfs.read(`${wp}/角色/stay.md`))).content, "stay-bytes");
    });

    it("T-I1: 导入角色卡后，目标下各级目录读出的都是默认目录规则并参与文件树裁剪", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-ti1-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);

        const io = freshCore(ctx.conn).get("vfsIoService");
        unwrap(await io.importCharacterCard({ bytes: SAMPLE_V2_BYTES, targetPath: `${wp}/角色`, overwriteConfirmed: true }));

        // 规则是条目元信息：没设过的目录读出来就是默认规则（启用、名字升序、取尾 1000、只显示标题头）。
        for (const dir of [`${wp}/角色`, `${wp}/角色/开场`, `${wp}/角色/世界书`]) {
            const meta = await dirMeta(vfs, dir);
            assert.equal(meta.kind, "directory");
            assert.deepEqual(meta.rule, {kind: "directory", enabled: true, sortField: "name", sortOrder: "asc", headCount: 0, tailCount: 1000, fillPolicy: "header"}, `${dir} 应读出默认目录规则`);
        }

        // 文件树视图确认导入目录参与裁剪。
        const wt = boundWorkplace(freshCore(ctx.conn).get("workplaceManager"), wp);
        const view = unwrap(await wt.materializeLiveView(wp));
        assert.ok(view.filetreeDisplay.includes("设定.md"));
        assert.ok(view.filetreeDisplay.includes("开场001.md"));
    });
});
