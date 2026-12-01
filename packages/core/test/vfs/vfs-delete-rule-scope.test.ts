import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  Result  } from "@/errors/either.js";
import {  AppError  } from "@/errors/app-error.js";
import {  SqliteVfsEntryRepository  } from "@/domain/vfs/repositories/impl/sqlite-vfs-entry.repository.js";
import {  DefaultVfsService  } from "@/service/vfs/impl/vfs.service.js";
import {  RevisionAwareVfsService  } from "@/service/vfs/impl/revision-aware-vfs.service.js";
import {  ScopedVfsService  } from "@/service/vfs/impl/scoped-vfs.service.js";
import {  SqliteWorkplaceRepository  } from "@/domain/workplace/repositories/impl/sqlite-workplace.repository.js";
import {  WorkplaceServiceFactory  } from "@/service/workplace/create-workplace-service.js";
import type {  WorkplaceRepository  } from "@/domain/workplace/repositories/workplace.port.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

describe("VfsService.delete 带 ruleScope 的同事务规则清理", () => {
    it("T-C5：project 域删除目录时规则行随删除消失", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        await pvfs.write("/dirs/子/a.md", "a", { versionCheck: false });

        const scope = { kind: "project" as const, projectId: project.id };
        const wt = WorkplaceServiceFactory.create(ctx.conn, scope);
        unwrap(await wt.setDirRule({ logicalPath: "/dirs/子", ruleEnabled: true }));
        unwrap(await wt.setFileRule({ logicalPath: "/dirs/子/a.md", inclusionMode: "hide" }));

        const repo = new SqliteWorkplaceRepository(ctx.conn);
        const ruleKey = `project:${project.id}`;
        assert.ok(unwrap(await repo.findDirRule(ruleKey, "/dirs/子")) != null, "删除前目录规则行应存在");
        assert.ok(unwrap(await repo.findFileRule(ruleKey, "/dirs/子/a.md")) != null, "删除前文件规则行应存在");

        unwrap(await pvfs.delete("/dirs/子", { recursive: true, ruleScope: scope }));

        const read = unwrapErr(await pvfs.read("/dirs/子/a.md"));
        assert.equal(read.key, "VFS_NOT_FOUND", "vfs_entry 行应已删除");
        assert.equal(unwrap(await repo.findDirRule(ruleKey, "/dirs/子")), null, "目录规则行应随删除消失");
        assert.equal(unwrap(await repo.findFileRule(ruleKey, "/dirs/子/a.md")), null, "文件规则行应随删除消失");
    });

    it("T-C5：session 域删除时规则 key 取自 ruleScope（session:{sessionId}，非 VFS 的 session:{pid}:{sid}）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        await svfs.write("/dirs/子/a.md", "a", { versionCheck: false });

        const scope = { kind: "session" as const, projectId: project.id, sessionId: session.id };
        const wt = WorkplaceServiceFactory.create(ctx.conn, scope);
        unwrap(await wt.setDirRule({ logicalPath: "/dirs/子", ruleEnabled: true }));
        unwrap(await wt.setFileRule({ logicalPath: "/dirs/子/a.md", inclusionMode: "show" }));

        const repo = new SqliteWorkplaceRepository(ctx.conn);
        const ruleKey = `session:${session.id}`;
        assert.ok(unwrap(await repo.findFileRule(ruleKey, "/dirs/子/a.md")) != null, "删除前规则行应落在 session:{sessionId} key 下");

        unwrap(await svfs.delete("/dirs/子", { recursive: true, ruleScope: scope }));

        assert.equal(unwrap(await repo.findDirRule(ruleKey, "/dirs/子")), null);
        assert.equal(unwrap(await repo.findFileRule(ruleKey, "/dirs/子/a.md")), null);
    });

    it("T-C5：规则清理失败时整个删除回滚——vfs_entry 行仍在、返回 Result.err、规则行仍在", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        await pvfs.write("/dirs/子/a.md", "a", { versionCheck: false });

        const scope = { kind: "project" as const, projectId: project.id };
        const wt = WorkplaceServiceFactory.create(ctx.conn, scope);
        unwrap(await wt.setFileRule({ logicalPath: "/dirs/子/a.md", inclusionMode: "hide" }));

        // delete 链测试钩子（照 zip 链 createWorkplaceRepo 先例）：规则清理必失败
        const failingVfs = new RevisionAwareVfsService(ctx.conn, new DefaultVfsService(new SqliteVfsEntryRepository(ctx.conn)), {
            testHook: {
                createWorkplaceRepo: (_tx) =>
                    ({
                        deleteRules: async () => Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "boom-rule-delete" })),
                    } as unknown as WorkplaceRepository),
            },
        });
        const scoped = new ScopedVfsService(failingVfs, scope);
        const failed = unwrapErr(await scoped.delete("/dirs/子", { recursive: true, ruleScope: scope }));
        assert.equal(failed.key, "INFRA_UNEXPECTED_ERROR");
        assert.match(failed.message, /boom-rule-delete/);

        // 回滚验证：文件与规则行都在
        const read = unwrap(await pvfs.read("/dirs/子/a.md"));
        assert.equal(read.content, "a");
        const repo = new SqliteWorkplaceRepository(ctx.conn);
        assert.ok(unwrap(await repo.findFileRule(`project:${project.id}`, "/dirs/子/a.md")) != null, "规则清理失败应整体回滚，规则行保留");
    });

    it("T-C5：路径不存在 + recursive 的早退分支也清掉幽灵规则", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const scope = { kind: "project" as const, projectId: project.id };
        const wt = WorkplaceServiceFactory.create(ctx.conn, scope);
        // 幽灵规则：VFS 条目早已不存在，只剩规则行
        unwrap(await wt.setDirRule({ logicalPath: "/幽灵", ruleEnabled: true }));
        unwrap(await wt.setFileRule({ logicalPath: "/幽灵/a.md", inclusionMode: "show" }));

        const repo = new SqliteWorkplaceRepository(ctx.conn);
        const ruleKey = `project:${project.id}`;
        assert.ok(unwrap(await repo.findDirRule(ruleKey, "/幽灵")) != null);

        const pvfs = ctx.projectVfs(project.id);
        unwrap(await pvfs.delete("/幽灵", { recursive: true, ruleScope: scope }));

        assert.equal(unwrap(await repo.findDirRule(ruleKey, "/幽灵")), null, "早退分支也应清掉幽灵目录规则");
        assert.equal(unwrap(await repo.findFileRule(ruleKey, "/幽灵/a.md")), null, "早退分支也应清掉幽灵文件规则");
    });

    it("T-C6：deleteRules 用 tx 构造的 repo 实例在外层事务内执行，不抛 NESTED_TRANSACTION", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const scope = { kind: "project" as const, projectId: project.id };
        const wt = WorkplaceServiceFactory.create(ctx.conn, scope);
        unwrap(await wt.setFileRule({ logicalPath: "/x/a.md", inclusionMode: "hide" }));
        const ruleKey = `project:${project.id}`;

        // 生产 delete 链的形态：外层事务内以 tx 构造 repo 调 deleteRules。
        // 若 deleteRules 自开事务，TDBC 会抛 NESTED_TRANSACTION，此用例即红。
        await ctx.conn.transaction(async (tx) => {
            const repo = new SqliteWorkplaceRepository(tx);
            const deleted = await repo.deleteRules(ruleKey, "/x");
            assert.ok(deleted.ok, "tx 内执行 deleteRules 不应抛 NESTED_TRANSACTION");
        });

        const repo = new SqliteWorkplaceRepository(ctx.conn);
        assert.equal(unwrap(await repo.findFileRule(ruleKey, "/x/a.md")), null, "事务内 deleteRules 应已生效");
    });
});
