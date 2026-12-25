/**
 * 推送链 core 层测试（workspace-push spec Step 2）：
 * - T-WP1 整树覆盖：project 有 A/B、session 有 B'/C → push 后 project 为 B'/C（A 被删）
 * - T-WP2 目录规则覆盖：push 后 project 规则 = session 版本（copyRules 覆盖语义）
 * - T-WP3 blob 无孤儿（pushSessionTemplate 载体，镜像 vfs-gc-trigger T-G2 模式）
 * - T-WP4 会话不存在抛 CHAT_NOT_FOUND；事务失败回滚不留半态
 *
 * T-WP5（既有 pull/template 测试不回归）由同目录既有测试文件守护，本文件不重复。
 *
 * 统一路径模型：推送 = `/projects/{pid}/sessions/{sid}/workplace` →
 * `/projects/{pid}/workplace` 同树前缀替换（变更点 16）。
 *
 * @module test/service/template/push-session-workspace
 */

import {  unwrap  } from "../../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  freshCore, getInternalRow  } from "../../helpers/fresh-core.js";
import { SqliteVfsEntryRepository } from "../../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import { TdbcTemplate } from "../../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { VfsRuleCodec } from "../../../src/internal/domain/component/vfs/vfs-rule-codec.js";
import type { VfsEntryRule } from "../../../src/api/model/vfs/vfs-entry-meta.js";
import { Transactional } from "../../../src/internal/infra/tdbc/transactional.js";
import {  AppErrorOps  } from "../../../src/api/common/errors/app-error.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** 从条目行取规则对象（仓储只给原文，解析经 VfsRuleCodec）。 */
async function ruleAt(entryRepo: SqliteVfsEntryRepository, path: string): Promise<VfsEntryRule> {
    const entry = unwrap(await entryRepo.queryByPath(path));
    if (entry == null) {
        assert.fail(`条目不存在：${path}`);
    }
    return unwrap(VfsRuleCodec.parse(entry.entryKind, entry.ruleJson));
}

describe("push-session-workspace（session → project 整树推送）", () => {
    it("T-WP1: 整树覆盖——project 孤儿文件被删、内容取 session 版本", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-${suffix}`));
        const projectRoot = `/projects/${project.id}/workplace`;
        const pvfs = ctx.projectVfs(project.id);
        unwrap(await pvfs.write(`${projectRoot}/a.md`, `A-${suffix}`));
        unwrap(await pvfs.write(`${projectRoot}/b.md`, `B-old-${suffix}`));

        const session = unwrap(await ctx.sessions.create(project.id));
        const sessionRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const svfs = ctx.sessionVfs(project.id, session.id);
        // session 侧：改写 b + 新增 c（a 已删——先在 session 删掉 a）
        unwrap(await svfs.rm(`${sessionRoot}/a.md`));
        unwrap(await svfs.write(`${sessionRoot}/b.md`, `B-new-${suffix}`));
        unwrap(await svfs.write(`${sessionRoot}/sub/c.md`, `C-${suffix}`));

        unwrap(await getInternalRow("templateService").pushSessionTemplate(session.id));

        // project 树 == session 快照：b'/c 在，a 被删
        const paths = unwrap(await pvfs.tree(projectRoot))
            .filter((e) => e.kind === "file")
            .map((e) => e.path)
            .sort();
        assert.deepEqual(
            paths,
            [`${projectRoot}/b.md`, `${projectRoot}/sub/c.md`],
            "project 应为 session 版 B'/C（A 删除）",
        );
        assert.equal(
            unwrap(await pvfs.read(`${projectRoot}/b.md`)).content,
            `B-new-${suffix}`,
            "project /b.md 内容应为 session 版本",
        );
        assert.equal(
            unwrap(await pvfs.read(`${projectRoot}/sub/c.md`)).content,
            `C-${suffix}`,
            "session 新增子目录文件应推入 project",
        );

        // 推送不回写 session：session 树保持推送前状态
        const sPaths = unwrap(await svfs.tree(sessionRoot))
            .filter((e) => e.kind === "file")
            .map((e) => e.path)
            .sort();
        assert.deepEqual(sPaths, [`${sessionRoot}/b.md`, `${sessionRoot}/sub/c.md`]);
    });

    it("T-WP2: 目录规则覆盖——push 后 project 规则 = session 版本", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-${suffix}`));
        const projectRoot = `/projects/${project.id}/workplace`;
        const pvfs = ctx.projectVfs(project.id);
        unwrap(await pvfs.write(`${projectRoot}/b.md`, `B-old-${suffix}`));

        const session = unwrap(await ctx.sessions.create(project.id));
        const sessionRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;
        // create 之后才在 project 侧设独有规则（create 时会把 project 规则镜像进
        // session，放在 create 前就不再是「project 独有」了）。
        // 规则是条目元信息：改规则唯一入口 vfsMetaService.update（整份覆盖，kind 须与条目类型一致）
        const meta = freshCore(ctx.conn).get("vfsMetaService");
        const entryRepo = new SqliteVfsEntryRepository(new TdbcTemplate(ctx.conn));
        const projectRootRule = await ruleAt(entryRepo, projectRoot);
        if (projectRootRule.kind !== "directory") {
            assert.fail("project workplace 根应是带目录规则的目录");
        }
        unwrap(await meta.update(projectRoot, { ...projectRootRule, enabled: true, headCount: 3 }));
        unwrap(await meta.update(`${projectRoot}/b.md`, { kind: "file", inclusionMode: "hide" }));

        // session 侧规则：根 headCount=5 + /c.md show
        const svfs = ctx.sessionVfs(project.id, session.id);
        unwrap(await svfs.write(`${sessionRoot}/c.md`, `C-${suffix}`));
        const sessionRootRule = await ruleAt(entryRepo, sessionRoot);
        if (sessionRootRule.kind !== "directory") {
            assert.fail("session workplace 根应是带目录规则的目录");
        }
        unwrap(await meta.update(sessionRoot, { ...sessionRootRule, enabled: true, headCount: 5 }));
        unwrap(await meta.update(`${sessionRoot}/c.md`, { kind: "file", inclusionMode: "show" }));

        unwrap(await getInternalRow("templateService").pushSessionTemplate(session.id));

        // push 后：project 规则 == session 版本（headCount=5）
        const projectDirRule = await ruleAt(entryRepo, projectRoot);
        if (projectDirRule.kind !== "directory") {
            assert.fail("project workplace 根目录规则应存在且为目录规则");
        }
        assert.equal(projectDirRule.headCount, 5, "project 根 headCount 应为 session 版本");
        // /b.md 在 session 里是一份没设规则的文件：project 侧原来的 hide 规则被整树替换成默认规则
        const projectB = await ruleAt(entryRepo, `${projectRoot}/b.md`);
        const defaultFileRule = VfsRuleCodec.defaultRule("file");
        if (projectB.kind !== "file" || defaultFileRule.kind !== "file") {
            assert.fail("/b.md 应随 session 版本留在 project 且带文件规则");
        }
        assert.equal(projectB.inclusionMode, defaultFileRule.inclusionMode, "project 独有的 /b.md hide 规则应被 session 版本（默认规则）覆盖");
        const shownC = await ruleAt(entryRepo, `${projectRoot}/c.md`);
        if (shownC.kind !== "file") {
            assert.fail("/c.md 文件规则应随推送落 project");
        }
        assert.equal(shownC.inclusionMode, "show");
    });

    it("T-WP3: 推送链后无 orphan blob（deferred GC 路径）", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-${suffix}`));
        const projectRoot = `/projects/${project.id}/workplace`;
        const pvfs = ctx.projectVfs(project.id);
        unwrap(await pvfs.write(`${projectRoot}/a.md`, `A-${suffix}`));

        const session = unwrap(await ctx.sessions.create(project.id));
        const sessionRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const svfs = ctx.sessionVfs(project.id, session.id);
        // session 改写 a + 新增文件，project 侧旧 blob 在推送替换后应被 sweep/GC 回收
        unwrap(await svfs.write(`${sessionRoot}/a.md`, `A2-${suffix}`));
        unwrap(await svfs.write(`${sessionRoot}/new.md`, `NEW-${suffix}`));

        unwrap(await getInternalRow("templateService").pushSessionTemplate(session.id));

        assert.equal(
            unwrap(await pvfs.read(`${projectRoot}/a.md`)).content,
            `A2-${suffix}`,
            "project /a.md 应为 session 推送版本",
        );

        // 推送链后：所有 vfs_content_blob 行必须被某 entry 头或 revision 引用（无孤儿）。
        // 条目头直接引用 blob、不再每次写入都记版本，引用集与内容仓储 gc 的口径一致。
        const orphanRows = await ctx.conn.query<{ n: number }>(
            `SELECT COUNT(*) AS n
    FROM vfs_content_blob b
    WHERE b.content_hash NOT IN (
        SELECT content_hash FROM vfs_entry WHERE content_hash IS NOT NULL
        UNION
        SELECT content_hash FROM vfs_revision WHERE content_hash IS NOT NULL )`,
        );
        assert.equal(
            Number(orphanRows[0]!.n),
            0,
            "pushSessionTemplate 后不应有 orphan blob",
        );
    });

    it("T-WP4a: 会话不存在走 Err 通道（CHAT_NOT_FOUND）", async () => {
        const suffix = testIsolationSuffix();
        const pushed = await getInternalRow("templateService").pushSessionTemplate(`missing-${suffix}`);
        assert.ok(!pushed.ok, "会话不存在应走 Err 通道");
        if (!pushed.ok) {
            assert.ok(AppErrorOps.is(pushed.error, "CHAT_NOT_FOUND"), "应为 CHAT_NOT_FOUND");
        }
    });

    it("T-WP4b: 事务失败回滚——project 不留半态", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const project = unwrap(await ctx.projects.create(`P-${suffix}`));
        const projectRoot = `/projects/${project.id}/workplace`;
        const pvfs = ctx.projectVfs(project.id);
        unwrap(await pvfs.write(`${projectRoot}/keep.md`, `KEEP-${suffix}`));

        const session = unwrap(await ctx.sessions.create(project.id));
        const sessionRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const svfs = ctx.sessionVfs(project.id, session.id);
        unwrap(await svfs.write(`${sessionRoot}/pushed.md`, `PUSHED-${suffix}`));

        // 外层事务里取事务内实例推送（真在写库），随后人为抛错回滚。
        // 现行 Transactional.execute 以 Result 收口（Outcome 已退役）：回调抛错 → Result.err，
        // 非域内错误包 INFRA_UNEXPECTED_ERROR，原抛错挂 cause 链；事务已整体回滚。
        const rolled = await Transactional.execute(async (scope) => {
            unwrap(await scope.get("templateManager").push(project.id, session.id));
            throw new Error("boom");
        });
        assert.ok(!rolled.ok, "人为抛错必须走 Err 收口（整体回滚）");
        if (!rolled.ok) {
            assert.ok(AppErrorOps.is(rolled.error, "INFRA_UNEXPECTED_ERROR"), "非域内抛错应包成 INFRA_UNEXPECTED_ERROR");
            let boomFound = false;
            let cur: unknown = rolled.error;
            while (typeof cur === "object" && cur !== null) {
                if (cur instanceof Error && /boom/.test(cur.message)) { boomFound = true; break; }
                cur = (cur as { cause?: unknown }).cause;
            }
            assert.ok(boomFound, "收口错误链上必须能找到原抛错消息");
        }

        // 回滚后：project 保持推送前原样（/keep.md 仍在、/pushed.md 未混入）
        const paths = unwrap(await pvfs.tree(projectRoot))
            .filter((e) => e.kind === "file")
            .map((e) => e.path)
            .sort();
        assert.deepEqual(paths, [`${projectRoot}/keep.md`], "回滚后 project 不应残留推送半态");
        assert.equal(
            unwrap(await pvfs.read(`${projectRoot}/keep.md`)).content,
            `KEEP-${suffix}`,
            "回滚后原文件内容不变",
        );
    });
});
