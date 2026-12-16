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
import {  freshCore  } from "../../helpers/fresh-core.js";
import {  boundWorkplace  } from "../../helpers/bound-workplace.js";
import {  DefaultTemplatePullService  } from "../../../src/internal/domain/manager/template/template-pull.manager.js";
import {  SqliteWorkplaceRepository  } from "../../../src/internal/domain/repository/workplace/impl/sqlite-workplace.repository.js";
import {  AppErrorOps  } from "../../../src/api/common/errors/app-error.js";
import {  SessionWorkspacePush  } from "../../../src/internal/domain/manager/template/push-session-workspace.manager.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../../helpers/novel-master-fixture.js";

novelMasterTestFixture();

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
        unwrap(await svfs.delete(`${sessionRoot}/a.md`));
        unwrap(await svfs.write(`${sessionRoot}/b.md`, `B-new-${suffix}`));
        unwrap(await svfs.write(`${sessionRoot}/sub/c.md`, `C-${suffix}`));

        await new DefaultTemplatePullService(ctx.conn).pushSessionTemplate(session.id);

        // project 树 == session 快照：b'/c 在，a 被删
        const paths = unwrap(await pvfs.list(projectRoot, { recursive: true }))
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
        const sPaths = unwrap(await svfs.list(sessionRoot, { recursive: true }))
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
        const pwt = boundWorkplace(freshCore(ctx.conn).get("workplaceService"), projectRoot);
        unwrap(await pwt.setDirRule({ dirPath: projectRoot, ruleEnabled: true, headCount: 3 }));
        unwrap(await pwt.setFileRule({ path: `${projectRoot}/b.md`, inclusionMode: "hide" }));

        // session 侧规则：根 headCount=5 + /c.md show
        const svfs = ctx.sessionVfs(project.id, session.id);
        unwrap(await svfs.write(`${sessionRoot}/c.md`, `C-${suffix}`));
        const swt = boundWorkplace(freshCore(ctx.conn).get("workplaceService"), sessionRoot);
        unwrap(await swt.setDirRule({ dirPath: sessionRoot, ruleEnabled: true, headCount: 5 }));
        unwrap(await swt.setFileRule({ path: `${sessionRoot}/c.md`, inclusionMode: "show" }));

        await new DefaultTemplatePullService(ctx.conn).pushSessionTemplate(session.id);

        // push 后：project 规则 == session 版本（headCount=5），session 没有的规则被清除
        const projectDirRule = unwrap(await pwt.getDirRule(projectRoot));
        assert.ok(projectDirRule != null, "project workplace 根目录规则应存在");
        assert.equal(projectDirRule.headCount, 5, "project 根 headCount 应为 session 版本");
        // 规则层直接查 repository：session 没有的 /b.md hide 规则应被 copyRules 覆盖清除
        const wtRepo = new SqliteWorkplaceRepository(ctx.conn);
        assert.equal(
            unwrap(await wtRepo.findFileRule(`${projectRoot}/b.md`)),
            null,
            "session 没有的 /b.md 文件规则应被清除",
        );
        const shownC = unwrap(await wtRepo.findFileRule(`${projectRoot}/c.md`));
        assert.ok(shownC != null, "/c.md 文件规则应随推送落 project");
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

        await new DefaultTemplatePullService(ctx.conn).pushSessionTemplate(session.id);

        assert.equal(
            unwrap(await pvfs.read(`${projectRoot}/a.md`)).content,
            `A2-${suffix}`,
            "project /a.md 应为 session 推送版本",
        );

        // 推送链后：所有 vfs_content_blob 行必须被某 revision 引用（无孤儿）
        const orphanRows = await ctx.conn.query<{ n: number }>(
            `SELECT COUNT(*) AS n
    FROM vfs_content_blob b
    WHERE NOT EXISTS ( SELECT 1
    FROM vfs_revision r
    WHERE r.content_hash = b.content_hash )`,
        );
        assert.equal(
            Number(orphanRows[0]!.n),
            0,
            "pushSessionTemplate 后不应有 orphan blob",
        );
    });

    it("T-WP4a: 会话不存在走 Err 通道（CHAT_NOT_FOUND）", async () => {
        const ctx = getNovelMasterTestContext();
        const suffix = testIsolationSuffix();
        const pushed = await new DefaultTemplatePullService(ctx.conn).pushSessionTemplate(`missing-${suffix}`);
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

        // 事务内推送（真在写库），随后人为抛错回滚
        await assert.rejects(
            ctx.conn.transaction(async (tx) => {
                // di 测试改道（对象装配方案「测试」节）：SessionWorkspacePush 原静态对象补成类
                //（无依赖、无内存状态），静态调用改实例方法；push 首参改收事务取件口
                // TxRepositories——按 RepositoryManager 事务视图同形（get(仓储类) → new 类(tx)）
                // 给驱动事务句柄包一层适配。人为抛错回滚的断言口径不变。
                const txRepos = {
                    get: (ctor: new (conn: unknown) => unknown) => new ctor(tx),
                } as never;
                await new SessionWorkspacePush().push(txRepos, project.id, session.id);
                throw new Error("boom");
            }),
            /boom/,
        );

        // 回滚后：project 保持推送前原样（/keep.md 仍在、/pushed.md 未混入）
        const paths = unwrap(await pvfs.list(projectRoot, { recursive: true }))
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
