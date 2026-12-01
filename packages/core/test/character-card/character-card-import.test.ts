import {  unwrap  } from "../helpers/result-unwrap.js";
import {  AppError, AppErrorOps  } from "../../src/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  type VfsService  } from "@novel-master/core/vfs";
import {  CHARACTER_CARD_MAX_FILE_COUNT, CHARACTER_CARD_MAX_SINGLE_FILE_BYTES  } from "../../src/domain/character-card/logic/character-card-limits.js";
import {  CharacterCardToMdTree  } from "../../src/domain/character-card/logic/character-card-to-md-tree.js";

import {  WorkplaceServiceFactory  } from "@novel-master/core/workplace";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  buildBrokenPngBytes, buildPngWithTextChara  } from "./helpers/png-chara-fixture.js";
import {  SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_RULE_SNAPSHOT, SESSION_KKV_DOMAIN_USER_VFS_PENDING  } from "../../src/domain/session-kkv/model/session-kkv-domains.js";
import {  sessionApiPromptTokenCache  } from "../../src/infra/tokenizer/logic/session-api-prompt-token-cache.js";
import {  SqliteVfsEntryRepository  } from "../../src/domain/vfs/repositories/impl/sqlite-vfs-entry.repository.js";
import {  SqliteVfsContentStore  } from "../../src/domain/vfs/content-store/impl/sqlite-vfs-content-store.js";
import {  SqliteWorkplaceRepository  } from "../../src/domain/workplace/repositories/impl/sqlite-workplace.repository.js";
import type { WorkplaceDirRule } from "../../src/domain/workplace/model/workplace-types.js";
import type { WorkplaceRepository } from "../../src/domain/workplace/repositories/workplace.port.js";
import {  DefaultCharacterCardImportService  } from "../../src/service/vfs/impl/character-card-import.service.js";
import {  createMemorySessionKkv  } from "../helpers/prompt-layout-test-helpers.js";
import {  LogFactory  } from "@novel-master/core/log";
import type { LogRecord } from "@novel-master/core/log";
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
    it("T-C7: 目标 /角色 覆盖且同级 /大纲 保留", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc7-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        unwrap(await vfs.write("/角色/旧文件.md", "old"));
        unwrap(await vfs.write("/大纲/保留.md", "outline"));

        const svc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const tree = parseTree(JSON.stringify(SAMPLE_V2));
        await svc.import(scope, tree, {
            confirmed: true,
            directoryPath: "/角色",
        });

        assert.equal((unwrap(await vfs.read("/角色/角色描述.md"))).content, "导入描述");
        assert.equal((unwrap(await vfs.read("/角色/开场/开场001.md"))).content, "开场一");
        assert.ok(
            (unwrap(await vfs.read("/角色/世界书/设定.md"))).content.includes("世界书正文"),
        );
        const staleOld = await vfs.read("/角色/旧文件.md");
        assert.ok(!staleOld.ok, "被覆盖的旧文件应走 Err 通道");
        assert.equal((unwrap(await vfs.read("/大纲/保留.md"))).content, "outline");
    });

    /**
   * L1-1 / core1-C-2（OQ3 乙案）blob 口径牙齿：角色卡导入替换链跑完后，
   * **被替换掉的独有内容**不得留下 `ref_count <= 0` 的 blob 行。
   *
   * 机理同 zip 链（见 `vfs-tree-copy.ts` `sweepRevisionsUnderScope` 的
   * @remarks）：CS-06/CS-07 的守卫触发器让 sweep 后旧 blob 计数落 0、行留着，
   * 而 `vfs_entry` 零触发器 ⇒ 残留只能靠 `DeferredBlobGc.run` 收，本链**从不调**
   * 它。**红了就是该升方案甲（补 gc）**。
   */
    it("T-CARD-GC-RESIDUE: 卡片导入替换后无 ref_count<=0 的 blob 残留行", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-cardgc-${suffix}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        const oldBody = `card-gc-residue-old-${suffix}`;
        unwrap(await vfs.write("/角色/独有旧文件.md", oldBody));
        const oldHash = await new SqliteVfsContentStore(ctx.conn).put(oldBody);

        const svc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const tree = parseTree(JSON.stringify(SAMPLE_V2));
        await svc.import(scope, tree, { confirmed: true, directoryPath: "/角色" });

        const staleReplaced = await vfs.read("/角色/独有旧文件.md");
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
            "角色卡导入替换后不应残留 ref_count<=0 的 blob 行（本链不调 DeferredBlobGc.run）",
        );
    });

    it("T-C8: confirmed:false → NOT_CONFIRMED，子树不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc8-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        unwrap(await vfs.write("/角色/stay.md", "stay"));

        const svc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const tree = parseTree(JSON.stringify(SAMPLE_V2));
        const unconfirmed = await svc.import(scope, tree, {
            confirmed: false,
            directoryPath: "/角色",
        });
        assert.ok(!unconfirmed.ok, "未确认应走 Err 通道");
        if (!unconfirmed.ok) {
            assert.ok(unconfirmed.error instanceof AppError);
            assert.equal(unconfirmed.error.key, "VFS_CHARACTER_CARD_NOT_CONFIRMED");
        }
        assert.equal((unwrap(await vfs.read("/角色/stay.md"))).content, "stay");
    });

    // CS-05 分片提交后的新语义（对齐 ZIP Z5）：失败片回滚 + 补偿把半棵新树清掉，
    // 但**不恢复旧内容**——旧内容在段 B0 就已删除。用例名按新口径改写，否则
    // 后来者会按「整事务回滚」的名字误判语义。
    it("G-1/Z5: Phase B insert 失败 → 原始 Error 抛出、半棵新树被补偿删除、旧内容不恢复", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-g1-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        // 对齐 ZIP Z5：目标子树先写旧文件，insert 钩子失败后应被补偿清掉
        unwrap(await vfs.write("/角色/旧文件.md", "old"));

        const svc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), {
            sessionKkv: ctx.sessionKkv,
            testHook: { throwOnInsertLogical: "/角色/角色描述.md" },
        });
        const tree = parseTree(JSON.stringify(SAMPLE_V2));
        // 测试钩子直抛分支绕过 IMPORT_FAILED 包装 ⇒ 抛出的是原始 Error。
        await assert.rejects(
            () =>
                svc.import(scope, tree, {
                    confirmed: true,
                    directoryPath: "/角色",
                }),
            (e: unknown) => e instanceof Error && e.message === "test import failure"
        );

        const compensated = await vfs.read("/角色/角色描述.md");
        assert.ok(!compensated.ok, "补偿后半棵新树应走 Err 通道");
        // 补偿把目标前缀清空（releaseAndDeleteVfsPrefix）⇒ 旧内容不再存在。
        const goneOld = await vfs.read("/角色/旧文件.md");
        assert.ok(!goneOld.ok, "补偿后旧文件应走 Err 通道");
        if (!goneOld.ok) assert.ok(AppErrorOps.is(goneOld.error, "VFS_NOT_FOUND"));
    });

    it("T-C9: importFromBytes 解析失败 → 子树不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc9-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        unwrap(await vfs.write("/角色/stay.md", "stay-bytes"));

        let deleteReached = false;
        const hooked = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), {
            sessionKkv: ctx.sessionKkv,
            testHook: {
                onBeforeDeletePrefix: () => {
                    deleteReached = true;
                },
            },
        });
        const broken = await hooked.importFromBytes(scope, buildBrokenPngBytes(), {
            confirmed: true,
            directoryPath: "/角色",
        });
        assert.ok(!broken.ok, "解析失败应走 Err 通道");
        if (!broken.ok) {
            assert.ok(broken.error instanceof AppError);
            assert.equal(broken.error.key, "VFS_CHARACTER_CARD_UNRECOGNIZED");
        }
        assert.equal(deleteReached, false);
        assert.equal((unwrap(await vfs.read("/角色/stay.md"))).content, "stay-bytes");
    });

    it("T-C15: 导入成功后已有规则行（自定义 headCount 与 rule_off）不被覆盖", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tc15-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        unwrap(await vfs.mkdir("/角色"));
        unwrap(await vfs.write("/角色/旧.md", "old"));

        const wt = WorkplaceServiceFactory.create(ctx.conn, scope);
        unwrap(await wt.setDirRule({
            logicalPath: "/角色",
            sortField: "name",
            sortOrder: "asc",
            headCount: 7,
            tailCount: 1,
            fillPolicy: "filename",
        }));
        // 预置一条 rule_off 行：导入重建同名目录后也不得被覆盖为默认开启
        unwrap(await wt.setDirRule({ logicalPath: "/角色/世界书", ruleEnabled: false }));
        const before = unwrap(await wt.getDirRule("/角色"));
        assert.ok(before);
        assert.equal(before.headCount, 7);

        const svc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        await svc.importFromBytes(
            scope,
            new TextEncoder().encode(JSON.stringify(SAMPLE_V2)),
            { confirmed: true, directoryPath: "/角色" },
        );

        // 行为契约（替代原源码正则断言）：已有行原样保留
        const after = unwrap(await wt.getDirRule("/角色"));
        assert.ok(after);
        assert.equal(after.headCount, 7);
        assert.equal(after.sortField, "name");
        assert.equal(after.fillPolicy, "filename");
        const worldbook = unwrap(await wt.getDirRule("/角色/世界书"));
        assert.ok(worldbook);
        assert.equal(worldbook.ruleEnabled, false);
        assert.equal(worldbook.headCount, 0);
        assert.equal(worldbook.tailCount, 1000);
    });

    it("T-I1: 导入含多层嵌套目录的角色卡后，前缀下全部目录默认启用并参与文件树裁剪", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-ti1-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };

        const svc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const tree = new Map([
            ["角色描述.md", "描述"],
            ["开场/开场001.md", "开场"],
            ["世界书/章节/深层/设定.md", "深层设定"],
        ]);
        await svc.import(scope, tree, {
            confirmed: true,
            directoryPath: "/角色",
        });

        // 前缀下全部目录（含目标自身与任意深度嵌套）都有默认启用规则行
        const wt = WorkplaceServiceFactory.create(ctx.conn, scope);
        for (const dir of [
            "/角色",
            "/角色/开场",
            "/角色/世界书",
            "/角色/世界书/章节",
            "/角色/世界书/章节/深层",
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

        // 经 WorkplaceService 文件树视图确认导入目录参与裁剪（PRD 验收第 5 条）
        const view = unwrap(await wt.materializeLiveView());
        assert.ok(view.filetreeDisplay.includes("设定.md"));
        assert.ok(view.filetreeDisplay.includes("开场001.md"));
    });

    it("T-I4: 补入行的 scope_key 落在 workplace 键空间（session:${sessionId}）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-ti4-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };

        const svc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        await svc.import(
            scope,
            new Map([["开场/开场001.md", "开场"]]),
            { confirmed: true, directoryPath: "/角色" },
        );

        const repo = new SqliteWorkplaceRepository(ctx.conn);
        // workplace 键空间有补入行，且行内 scopeKey 字段一致
        const rules = await repo.listDirRules(`session:${session.id}`);
        assert.ok(rules.length >= 2);
        for (const rule of rules) {
            assert.equal(rule.scopeKey, `session:${session.id}`);
        }
        // vfs 键空间（session:${projectId}:${sessionId}）下没有规则行，防止误用 vfs sk
        assert.deepEqual(
            await repo.listDirRules(`session:${project.id}:${session.id}`),
            [],
        );
    });

    it("T-I5: 补规则行语句真失败时不影响导入整体成功，导入仍成功且文件完整", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-ti5-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };

        // 故障注入：upsertDirRule 执行一条必失败的 SQL（表不存在），
        // 验证语句级失败不自动 ROLLBACK，导入事务照常提交
        const svc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), {
            sessionKkv: ctx.sessionKkv,
            testHook: {
                createWorkplaceRepo: (tx) =>
                    ({
                        listDirRules: (scopeKey: string) =>
                            new SqliteWorkplaceRepository(tx).listDirRules(scopeKey),
                        upsertDirRule: async () => {
                            await tx.execute("INSERT INTO no_such_table_boom (id) VALUES (1)");
                        },
                    }) as unknown as WorkplaceRepository,
            },
        });
        const tree = new Map([
            ["角色描述.md", "描述"],
            ["世界书/章节/深层/设定.md", "深层设定"],
        ]);
        unwrap(await svc.import(scope, tree, { confirmed: true, directoryPath: "/角色" }));

        // 已写文件完整保留
        assert.equal((unwrap(await vfs.read("/角色/角色描述.md"))).content, "描述");
        assert.equal(
            (unwrap(await vfs.read("/角色/世界书/章节/深层/设定.md"))).content,
            "深层设定",
        );
        // 补行失败后 workplace 表无残留行（best-effort，不阻断也不留脏数据）
        const repo = new SqliteWorkplaceRepository(ctx.conn);
        assert.deepEqual(
            await repo.listDirRules(`session:${session.id}`),
            [],
        );
    });

    it("T-I7: 导入到根——前缀下子目录补默认启用行、根自身 / 无规则行", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-ti7-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };

        // directoryPath 缺省即根：CLI --path / desktop resolveDirectoryPath 的主场景
        const svc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const tree = new Map([
            ["角色描述.md", "描述"],
            ["世界书/章节/深层/设定.md", "深层设定"],
        ]);
        await svc.import(scope, tree, {
            confirmed: true,
            directoryPath: "/",
        });

        const wt = WorkplaceServiceFactory.create(ctx.conn, scope);
        for (const dir of ["/世界书", "/世界书/章节", "/世界书/章节/深层"]) {
            const rule = unwrap(await wt.getDirRule(dir));
            assert.ok(rule, `${dir} 应有默认规则行`);
            assert.equal(rule.ruleEnabled, true, `${dir} 应默认启用`);
            assert.equal(rule.headCount, 0);
            assert.equal(rule.tailCount, 1000);
            assert.equal(rule.fillPolicy, "header");
        }
        // 根自身 / 不补规则行
        assert.equal(unwrap(await wt.getDirRule("/")), undefined);
        assert.equal((unwrap(await vfs.read("/角色描述.md"))).content, "描述");
        assert.equal(
            (unwrap(await vfs.read("/世界书/章节/深层/设定.md"))).content,
            "深层设定",
        );
    });

    it("T-I8: 补规则行中途失败——已补目录保留、失败之后的目录仍补、导入整体成功", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-ti8-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };

        // 故障注入：仅 /角色/世界书 这一条补行抛错（目录全集按 path 排序，
        // 它之前是 /角色，之后是 章节链），验证逐目录容错不阻断剩余补行
        const svc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), {
            sessionKkv: ctx.sessionKkv,
            testHook: {
                createWorkplaceRepo: (tx) =>
                    ({
                        listDirRules: (scopeKey: string) =>
                            new SqliteWorkplaceRepository(tx).listDirRules(scopeKey),
                        upsertDirRule: async (rule: WorkplaceDirRule) => {
                            if (rule.logicalPath === "/角色/世界书") {
                                throw new Error("boom-on-worldbook");
                            }
                            await new SqliteWorkplaceRepository(tx).upsertDirRule(rule);
                        },
                    }) as unknown as WorkplaceRepository,
            },
        });
        const tree = new Map([
            ["角色描述.md", "描述"],
            ["世界书/章节/深层/设定.md", "深层设定"],
        ]);
        const records: LogRecord[] = [];
        LogFactory.setDefaultSink({ write: (record) => records.push(record) });
        try {
            unwrap(await svc.import(scope, tree, { confirmed: true, directoryPath: "/角色" }));
        } finally {
            LogFactory.restoreDefaultSink();
        }

        // 仅失败目录触发一次 warn，导入整体成功
        const warns = records.filter((record) => record.level === "warn");
        assert.equal(warns.length, 1);
        assert.equal(warns[0]!.scope, "vfs.import-dir-rules");
        assert.match(warns[0]!.message, /directory=\/角色\/世界书/);
        assert.equal((unwrap(await vfs.read("/角色/角色描述.md"))).content, "描述");
        assert.equal(
            (unwrap(await vfs.read("/角色/世界书/章节/深层/设定.md"))).content,
            "深层设定",
        );

        // 失败之前的 /角色 与之后的章节链都有默认启用行，失败目录自身无行
        const wt = WorkplaceServiceFactory.create(ctx.conn, scope);
        for (const dir of [
            "/角色",
            "/角色/世界书/章节",
            "/角色/世界书/章节/深层",
        ]) {
            const rule = unwrap(await wt.getDirRule(dir));
            assert.ok(rule, `${dir} 应有默认规则行`);
            assert.equal(rule.ruleEnabled, true, `${dir} 应默认启用`);
        }
        assert.equal(unwrap(await wt.getDirRule("/角色/世界书")), undefined);
    });

    it("T-C16: fixture PNG 经 importFromBytes 落盘子树", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(
            `P-tc16-${testIsolationSuffix()}`,
        ));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        unwrap(await vfs.mkdir("/角色"));

        const bytes = buildPngWithTextChara({
            spec: "chara_card_v2",
            data: { description: "PNG落盘" },
        });
        const expected = parseTree(bytes);
        const svc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        await svc.importFromBytes(scope, bytes, {
            confirmed: true,
            directoryPath: "/角色",
        });

        for (const [rel, content] of expected) {
            const logical = `/角色/${rel}`;
            assert.equal((unwrap(await vfs.read(logical))).content, content);
        }
        const files = await listFilePaths(vfs, "/角色");
        assert.deepEqual(
            files,
            [...expected.keys()].map((k) => `/角色/${k}`).sort(),
        );
    });

    it("合成树首段为开场/世界书时不因目标 basename 误杀", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(
            `P-basename-${testIsolationSuffix()}`,
        ));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        // 目标目录名与合成树首段无关；即使叫「开场」也不应套 ZIP basename 前缀规则
        unwrap(await vfs.mkdir("/开场"));

        const svc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const tree = parseTree(
            JSON.stringify({
                spec: "chara_card_v2",
                data: {
                    description: "d",
                    first_mes: "hi",
                },
            }),
        );
        await svc.import(scope, tree, {
            confirmed: true,
            directoryPath: "/开场",
        });
        assert.equal((unwrap(await vfs.read("/开场/角色描述.md"))).content, "d");
        assert.equal((unwrap(await vfs.read("/开场/开场/开场001.md"))).content, "hi");
    });

    it("导入后删无关文件再 capture 不抛 Revision not found", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(
            `P-rev-seed-${testIsolationSuffix()}`,
        ));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };

        const svc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const tree = parseTree(
            JSON.stringify({
                spec: "chara_card_v2",
                data: {
                    description: "角色正文",
                    first_mes: "开场一",
                    character_book: {
                        entries: [
                            { comment: "世界观", keys: ["k1"], content: "世界书正文" },
                        ],
                    },
                },
            }),
        );
        await svc.import(scope, tree, {
            confirmed: true,
            directoryPath: "/角色",
        });

        assert.equal(
            (unwrap(await vfs.read("/角色/世界书/世界观.md"))).content.includes("世界书正文"),
            true,
        );

        // 删无关文件（模拟用户删 状态栏/开场），保留世界书
        unwrap(await vfs.delete("/角色/开场/开场001.md"));

        const user = unwrap(await ctx.messages.append(session.id, "user", {
            blocks: [{ type: "text", text: "你好" }],
        }));
        await assert.doesNotReject(() =>
            ctx.messageCheckpoint.capture(session.id, project.id, user.id),
        );

        // 再导入后再次 capture（回滚清空后再导入的场景）
        await svc.import(scope, tree, {
            confirmed: true,
            directoryPath: "/角色",
        });
        const user2 = unwrap(await ctx.messages.append(session.id, "user", {
            blocks: [{ type: "text", text: "再问" }],
        }));
        await assert.doesNotReject(() =>
            ctx.messageCheckpoint.capture(session.id, project.id, user2.id),
        );
    });

    it("T-IC1: session scope 导入后清空 rule_snapshot/file_cache 并失效 token cache", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tic1-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };

        // 预置脏数据：两域 + pending + token cache
        await ctx.sessionKkv.set(
            session.id,
            SESSION_KKV_DOMAIN_RULE_SNAPSHOT,
            "canon",
            "snap",
        );
        await ctx.sessionKkv.set(
            session.id,
            SESSION_KKV_DOMAIN_FILE_CACHE,
            "full:/a.md",
            "a",
        );
        await ctx.sessionKkv.set(
            session.id,
            SESSION_KKV_DOMAIN_USER_VFS_PENDING,
            "queue",
            "[]",
        );
        sessionApiPromptTokenCache.set(session.id, {
            promptTokens: 99,
            updatedAt: Date.now(),
        });

        const svc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const tree = parseTree(JSON.stringify(SAMPLE_V2));
        await svc.import(scope, tree, {
            confirmed: true,
            directoryPath: "/角色",
        });

        // 导入本体已落库
        assert.equal((unwrap(await vfs.read("/角色/角色描述.md"))).content, "导入描述");
        // 三件套对齐：两域清空 + token cache 失效；pending 保留
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT),
            [],
        );
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_FILE_CACHE),
            [],
        );
        assert.equal(
            unwrap(await ctx.sessionKkv.get(
                session.id,
                SESSION_KKV_DOMAIN_USER_VFS_PENDING,
                "queue",
            )),
            "[]",
        );
        assert.equal(sessionApiPromptTokenCache.get(session.id), undefined);
    });

    it("T-IC3: project scope 导入后 session KKV 与 token cache 均不动", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tic3-${testIsolationSuffix()}`));
        // session 仅用来埋脏数据，验证导入走 project scope 时三件套不触发
        const session = unwrap(await ctx.sessions.create(project.id));
        const pvfs = ctx.projectVfs(project.id);

        await ctx.sessionKkv.set(
            session.id,
            SESSION_KKV_DOMAIN_RULE_SNAPSHOT,
            "canon",
            "snap",
        );
        await ctx.sessionKkv.set(
            session.id,
            SESSION_KKV_DOMAIN_FILE_CACHE,
            "full:/a.md",
            "a",
        );
        sessionApiPromptTokenCache.set(session.id, {
            promptTokens: 11,
            updatedAt: Date.now(),
        });

        const svc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const tree = parseTree(JSON.stringify(SAMPLE_V2));
        await svc.import(
            { kind: "project", projectId: project.id },
            tree,
            { confirmed: true, directoryPath: "/角色" },
        );

        assert.equal((unwrap(await pvfs.read("/角色/角色描述.md"))).content, "导入描述");
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT),
            ["canon"],
        );
        assert.deepEqual(
            await ctx.sessionKkv.listKeys(session.id, SESSION_KKV_DOMAIN_FILE_CACHE),
            ["full:/a.md"],
        );
        assert.ok(sessionApiPromptTokenCache.get(session.id) != null);
    });

    it("T-IC4: sessionKkv 清空抛错时导入仍成功不抛（best-effort 吞错）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-tic4-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };

        const throwingKkv = Object.assign(createMemorySessionKkv(), {
            clearDomain: async (): Promise<void> => {
                throw new Error("kkv-boom");
            },
        });
        const svc = new DefaultCharacterCardImportService(
            ctx.conn,
            new SqliteVfsEntryRepository(ctx.conn),
            { sessionKkv: throwingKkv },
        );

        const records: LogRecord[] = [];
        LogFactory.setDefaultSink({ write: (record) => records.push(record) });
        try {
            const tree = parseTree(JSON.stringify(SAMPLE_V2));
            unwrap(await svc.import(scope, tree, {
                confirmed: true,
                directoryPath: "/角色",
            }));
        } finally {
            LogFactory.restoreDefaultSink();
        }

        // 导入本体已落库，缓存对齐失败仅 warn 留痕
        assert.equal((unwrap(await vfs.read("/角色/角色描述.md"))).content, "导入描述");
        assert.ok(records.some((record) => record.level === "warn"));
    });

    it("体积闸门：importFromBytes 输入超上限走 Err 通道（TOO_LARGE）且零写库", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-toolarge-in-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        unwrap(await vfs.write("/角色/stay.md", "stay"));

        const svc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        // 48MB + 1 字节的任意内容：闸门在解析之前拦截，无需合法 PNG/JSON
        const oversized = new Uint8Array(48 * 1024 * 1024 + 1);
        // 输入闸门沿 Result.err 通道（错误通道迁移），按 Err 断言
        const gated = await svc.importFromBytes(scope, oversized, {
            confirmed: true,
            directoryPath: "/角色",
        });
        assert.ok(!gated.ok, "输入闸门应走 Err 通道");
        if (!gated.ok) {
            assert.ok(gated.error instanceof AppError);
            assert.equal(gated.error.key, "VFS_CHARACTER_CARD_TOO_LARGE");
            assert.ok(renderError(gated.error).includes("48"));
        }
        // 零写库：子树原样保留
        assert.equal((unwrap(await vfs.read("/角色/stay.md"))).content, "stay");
        const entries = unwrap(await vfs.list("/角色", { recursive: true }));
        assert.equal(entries.filter((entry) => entry.kind === "file").length, 1);
    });

    it("体积闸门：md 树单文件超上限抛 TOO_LARGE 且零写库", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-toolarge-file-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        unwrap(await vfs.write("/角色/stay.md", "stay"));

        const svc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        // 直接走 import（桌面/CLI 的公开入口）验证树闸门：单文件 8MiB + 1 字节
        const tree = new Map([[
            "巨型设定.md",
            "x".repeat(8 * 1024 * 1024 + 1),
        ]]);
        const singleFileGated = await svc.import(scope, tree, {
            confirmed: true,
            directoryPath: "/角色",
        });
        assert.ok(!singleFileGated.ok, "单文件超限应走 Err 通道");
        if (!singleFileGated.ok) {
            assert.ok(singleFileGated.error instanceof AppError);
            assert.equal(singleFileGated.error.key, "VFS_CHARACTER_CARD_TOO_LARGE");
            assert.ok(renderError(singleFileGated.error).includes("单文件上限"));
        }
        // 零写库：子树原样保留
        assert.equal((unwrap(await vfs.read("/角色/stay.md"))).content, "stay");
    });

    it("体积闸门：md 树条目数超上限走 Err 通道（TOO_LARGE）且零写库", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-toolarge-count-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        unwrap(await vfs.write("/角色/stay.md", "stay"));

        const tree = new Map<string, string>();
        for (let i = 0; i <= CHARACTER_CARD_MAX_FILE_COUNT; i++) {
            tree.set(`f${i}.md`, "x");
        }
        const svc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const countGated = await svc.import(scope, tree, {
            confirmed: true,
            directoryPath: "/角色",
        });
        assert.ok(!countGated.ok, "条目数超限应走 Err 通道");
        if (!countGated.ok) {
            assert.ok(countGated.error instanceof AppError);
            assert.equal(countGated.error.key, "VFS_CHARACTER_CARD_TOO_LARGE");
            assert.ok(renderError(countGated.error).includes("条目数上限"));
        }
        assert.equal((unwrap(await vfs.read("/角色/stay.md"))).content, "stay");
    });

    it("体积闸门：md 树总量超上限走 Err 通道（TOO_LARGE）且零写库", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-toolarge-total-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const scope = {
            kind: "session" as const,
            projectId: project.id,
            sessionId: session.id,
        };
        unwrap(await vfs.write("/角色/stay.md", "stay"));

        // 每条略低于单文件闸，5 条累加超过总量闸。
        const chunk = "x".repeat(Math.floor(CHARACTER_CARD_MAX_SINGLE_FILE_BYTES * 0.9));
        const tree = new Map<string, string>();
        for (let i = 0; i < 5; i++) {
            tree.set(`part${i}.md`, chunk);
        }
        const svc = new DefaultCharacterCardImportService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn), { sessionKkv: ctx.sessionKkv });
        const totalGated = await svc.import(scope, tree, {
            confirmed: true,
            directoryPath: "/角色",
        });
        assert.ok(!totalGated.ok, "总量超限应走 Err 通道");
        if (!totalGated.ok) {
            assert.ok(totalGated.error instanceof AppError);
            assert.equal(totalGated.error.key, "VFS_CHARACTER_CARD_TOO_LARGE");
            assert.ok(renderError(totalGated.error).includes("总量上限"));
        }
        assert.equal((unwrap(await vfs.read("/角色/stay.md"))).content, "stay");
    });
});

/** 错误用户可见文案：带 messageKey 时经 tCore 渲染（G1-G3 descriptor 契约），否则回退 message。 */
function renderError(error: unknown): string {
    const e = error as {message: string; messageKey?: string; messageParams?: Record<string, unknown>};
    return textOf(error);
}

/** 含 cause 链（ToolError 包装 AppError 时 messageKey 在 cause 上）。 */
function textOf(error: unknown): string {
    const e = error as {message: string; messageKey?: string; messageParams?: Record<string, unknown>; cause?: unknown};
    if (e.messageKey != null) return tCore({key: e.messageKey as never, params: e.messageParams as never});
    if (e.cause != null && typeof e.cause === "object") return textOf(e.cause);
    return e.message;
}
