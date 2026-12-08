import {  unwrap  } from "../helpers/result-unwrap.js";
import {  AppError, AppErrorOps  } from "../../src/internal/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { type VfsService } from "@novel-master/core/service/vfs";
import {  CHARACTER_CARD_MAX_FILE_COUNT, CHARACTER_CARD_MAX_SINGLE_FILE_BYTES  } from "../../src/internal/domain/model/character-card/character-card-limits.js";
import {  CharacterCardToMdTree  } from "../../src/internal/domain/component/character-card/character-card-to-md-tree.js";

import {  WorkplaceServiceFactory  } from "@novel-master/core/factory";
import {  DefaultWorkplaceService  } from "@/api/service/workplace/impl/workplace.service.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  buildBrokenPngBytes, buildPngWithTextChara  } from "./helpers/png-chara-fixture.js";
import {  SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_RULE_SNAPSHOT, SESSION_KKV_DOMAIN_USER_VFS_PENDING  } from "../../src/internal/domain/model/session-kkv/session-kkv-domains.js";
import {  sessionApiPromptTokenCache  } from "../../src/internal/domain/repo/tokenizer/session-api-prompt-token-cache.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteVfsContentStore  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import {  SqliteWorkplaceRepository  } from "../../src/internal/domain/repo/workplace/impl/sqlite-workplace.repository.js";
import type { WorkplaceDirRule } from "../../src/internal/domain/model/workplace/workplace-types.js";
import type { WorkplaceRepository } from "../../src/internal/domain/repo/workplace/port/workplace.port.js";
import {  CharacterCardImportManager  } from "../../src/internal/domain/manager/vfs/character-card-import.manager.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import { LogFactory } from "@novel-master/core/common";
import type { LogRecord } from "@novel-master/core/common";
import {  tCore  } from "../helpers/core-i18n.js";

novelMasterTestFixture();

function parseTree(input: Uint8Array | string): ReadonlyMap<string, string> {
    const result = CharacterCardToMdTree.parse(input);
    if (!result.ok) {
        throw result.error;
    }
    return result.value;
}

async function listFilePaths(vfs: VfsService, dir = "/"): Promise<string[]> {
    const entries = unwrap(await vfs.list(dir, { recursive: true }));
    return entries
        .filter((entry) => entry.kind === "file")
        .map((entry) => entry.path)
        .sort();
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

describe("CharacterCardImportService", () => {
    it("T-C7: 目标 角色子树覆盖且同级 大纲子树保留", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc7-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
        unwrap(await vfs.write(`${wp}/角色/旧文件.md`, "old"));
        unwrap(await vfs.write(`${wp}/大纲/保留.md`, "outline"));

        const svc = new CharacterCardImportManager(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const tree = parseTree(JSON.stringify(SAMPLE_V2));
        await svc.import(tree, {
            confirmed: true,
            directoryPath: `${wp}/角色`,
        });

        assert.equal((unwrap(await vfs.read(`${wp}/角色/角色描述.md`))).content, "导入描述");
        assert.equal((unwrap(await vfs.read(`${wp}/角色/开场/开场001.md`))).content, "开场一");
        assert.ok(
            (unwrap(await vfs.read(`${wp}/角色/世界书/设定.md`))).content.includes("世界书正文"),
        );
        const staleOld = await vfs.read(`${wp}/角色/旧文件.md`);
        assert.ok(!staleOld.ok, "被覆盖的旧文件应走 Err 通道");
        assert.equal((unwrap(await vfs.read(`${wp}/大纲/保留.md`))).content, "outline");
    });

    /**
   * L1-1 / core1-C-2（OQ3 乙案）blob 口径牙齿：角色卡导入替换链跑完后，
   * **被替换掉的独有内容**不得留下 `ref_count <= 0` 的 blob 行
   * （blob 触发器计数 + 提交后安排的 blob-gc 是保留面）。
   */
    it("T-CARD-GC-RESIDUE: 卡片导入替换后无 ref_count<=0 的 blob 残留行", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-cardgc-${suffix}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const oldBody = `card-gc-residue-old-${suffix}`;
        unwrap(await vfs.write(`${wp}/角色/独有旧文件.md`, oldBody));
        const oldHash = await new SqliteVfsContentStore(ctx.conn).put(oldBody);

        const svc = new CharacterCardImportManager(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const tree = parseTree(JSON.stringify(SAMPLE_V2));
        await svc.import(tree, { confirmed: true, directoryPath: `${wp}/角色` });

        const staleReplaced = await vfs.read(`${wp}/角色/独有旧文件.md`);
        assert.ok(!staleReplaced.ok, "被替换的旧文件应走 Err 通道");
        const residue = await ctx.conn.query<{ n: number }>(
            `SELECT COUNT(*) AS n
    FROM vfs_content_blob
    WHERE content_hash = ? AND ref_count <= 0`,
            [oldHash],
        );
        assert.equal(
            Number(residue[0]!.n),
            0,
            "角色卡导入替换后不应残留 ref_count<=0 的 blob 行",
        );
    });

    it("T-C8: confirmed:false → NOT_CONFIRMED，子树不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc8-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
        unwrap(await vfs.write(`${wp}/角色/stay.md`, "stay"));

        const svc = new CharacterCardImportManager(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const tree = parseTree(JSON.stringify(SAMPLE_V2));
        const unconfirmed = await svc.import(tree, {
            confirmed: false,
            directoryPath: `${wp}/角色`,
        });
        assert.ok(!unconfirmed.ok, "未确认应走 Err 通道");
        if (!unconfirmed.ok) {
            assert.ok(unconfirmed.error instanceof AppError);
            assert.equal(unconfirmed.error.key, "VFS_CHARACTER_CARD_NOT_CONFIRMED");
        }
        assert.equal((unwrap(await vfs.read(`${wp}/角色/stay.md`))).content, "stay");
    });

    // CS-05 分片提交后的新语义（对齐 ZIP Z5）：失败片回滚 + 补偿把半棵新树清掉，
    // 但**不恢复旧内容**——旧内容在段 B0 就已删除。用例名按新口径改写，否则
    // 后来者会按「整事务回滚」的名字误判语义。
    it("G-1/Z5: Phase B insert 失败 → 原始 Error 抛出、半棵新树被补偿删除、旧内容不恢复", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-g1-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
        // 对齐 ZIP Z5：目标子树先写旧文件，insert 钩子失败后应被补偿清掉
        unwrap(await vfs.write(`${wp}/角色/旧文件.md`, "old"));

        const svc = new CharacterCardImportManager(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), {
            sessionKkv: ctx.sessionKkv,
            testHook: { throwOnInsertLogical: `${wp}/角色/角色描述.md` },
        });
        const tree = parseTree(JSON.stringify(SAMPLE_V2));
        // 测试钩子直抛分支绕过 IMPORT_FAILED 包装 ⇒ 抛出的是原始 Error。
        await assert.rejects(
            () =>
                svc.import(tree, {
                    confirmed: true,
                    directoryPath: `${wp}/角色`,
                }),
            (e: unknown) => e instanceof Error && e.message === "test import failure"
        );

        const compensated = await vfs.read(`${wp}/角色/角色描述.md`);
        assert.ok(!compensated.ok, "补偿后半棵新树应走 Err 通道");
        // 补偿把目标前缀清空 ⇒ 旧内容不再存在。
        const goneOld = await vfs.read(`${wp}/角色/旧文件.md`);
        assert.ok(!goneOld.ok, "补偿后旧文件应走 Err 通道");
        if (!goneOld.ok) assert.ok(AppErrorOps.is(goneOld.error, "VFS_NOT_FOUND"));
    });

    it("T-C9: importFromBytes 解析失败 → 子树不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc9-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
        unwrap(await vfs.write(`${wp}/角色/stay.md`, "stay-bytes"));

        let deleteReached = false;
        const hooked = new CharacterCardImportManager(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), {
            sessionKkv: ctx.sessionKkv,
            testHook: {
                onBeforeDeletePrefix: () => {
                    deleteReached = true;
                },
            },
        });
        const broken = await hooked.importFromBytes(buildBrokenPngBytes(), {
            confirmed: true,
            directoryPath: `${wp}/角色`,
        });
        assert.ok(!broken.ok, "解析失败应走 Err 通道");
        if (!broken.ok) {
            assert.ok(broken.error instanceof AppError);
            assert.equal(broken.error.key, "VFS_CHARACTER_CARD_UNRECOGNIZED");
        }
        assert.equal(deleteReached, false);
        assert.equal((unwrap(await vfs.read(`${wp}/角色/stay.md`))).content, "stay-bytes");
    });

    it("T-C15: 导入成功后已有规则行（自定义 headCount 与 rule_off）不被覆盖", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc15-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
        unwrap(await vfs.mkdir(`${wp}/角色`));
        unwrap(await vfs.write(`${wp}/角色/旧.md`, "old"));

        const wt = WorkplaceServiceFactory.create(ctx.conn, wp);
        unwrap(await wt.setDirRule({
            dirPath: `${wp}/角色`,
            sortField: "name",
            sortOrder: "asc",
            headCount: 7,
            tailCount: 1,
            fillPolicy: "filename",
        }));
        // 预置一条 rule_off 行：导入重建同名目录后也不得被覆盖为默认开启
        unwrap(await wt.setDirRule({ dirPath: `${wp}/角色/世界书`, ruleEnabled: false }));
        const before = unwrap(await wt.getDirRule(`${wp}/角色`));
        assert.ok(before);
        assert.equal(before.headCount, 7);

        const svc = new CharacterCardImportManager(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        await svc.importFromBytes(
            new TextEncoder().encode(JSON.stringify(SAMPLE_V2)),
            { confirmed: true, directoryPath: `${wp}/角色` },
        );

        // 行为契约（替代原源码正则断言）：已有行原样保留
        const after = unwrap(await wt.getDirRule(`${wp}/角色`));
        assert.ok(after);
        assert.equal(after.headCount, 7);
        assert.equal(after.sortField, "name");
        assert.equal(after.fillPolicy, "filename");
        const worldbook = unwrap(await wt.getDirRule(`${wp}/角色/世界书`));
        assert.ok(worldbook);
        assert.equal(worldbook.ruleEnabled, false);
        assert.equal(worldbook.headCount, 0);
        assert.equal(worldbook.tailCount, 1000);
    });

    it("T-I1: 导入含多层嵌套目录的角色卡后，前缀下全部目录默认启用并参与文件树裁剪", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-ti1-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const svc = new CharacterCardImportManager(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const tree = new Map([
            ["角色描述.md", "描述"],
            ["开场/开场001.md", "开场"],
            ["世界书/章节/深层/设定.md", "深层设定"],
        ]);
        await svc.import(tree, {
            confirmed: true,
            directoryPath: `${wp}/角色`,
        });

        // 前缀下全部目录（含目标自身与任意深度嵌套）都有默认启用规则行
        const wt = WorkplaceServiceFactory.create(ctx.conn, wp);
        for (const dir of [
            `${wp}/角色`,
            `${wp}/角色/开场`,
            `${wp}/角色/世界书`,
            `${wp}/角色/世界书/章节`,
            `${wp}/角色/世界书/章节/深层`,
        ]) {
            const rule = unwrap(await wt.getDirRule(dir));
            assert.ok(rule, `${dir} 应有默认规则行`);
            assert.equal(rule.ruleEnabled, true, `${dir} 应默认启用`);
            assert.equal(rule.sortField, "name");
            assert.equal(rule.sortOrder, "asc");
            assert.equal(rule.headCount, 0);
            assert.equal(rule.tailCount, 1000);
            assert.equal(rule.fillPolicy, "header");
        }

        // 经 WorkplaceService 文件树视图确认导入目录参与裁剪（PRD 验收第 5 条）；
        // materializeLiveView 已降为实现内部函数，断言打实现类。
        const view = unwrap(await (wt as DefaultWorkplaceService).materializeLiveView());
        assert.ok(view.filetreeDisplay.includes("设定.md"));
        assert.ok(view.filetreeDisplay.includes("开场001.md"));
    });
});
