/**
 * VfsService.delete 带 cleanupRules 的同事务规则清理（变更点 35 键形：规则行与
 * VFS 行同一绝对路径坐标系，按被删路径前缀清理，无 scope 键）。
 *
 * 原 ruleScope 形态的用例（T-C5/T-C6）语义平移到 cleanupRules；自建内存库直驱
 * （checkpoint-db 形态），不走 novel-master-fixture（G-34 挡面）。
 *
 * @module test/vfs/vfs-delete-rule-scope
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import {  Result  } from "../../src/api/common/errors/either.js";
import {  AppError  } from "../../src/api/common/errors/app-error.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  VfsManager  } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import {  RevisionAwareVfsService  } from "../../src/internal/domain/manager/vfs/revision-aware.manager.js";
import {  SqliteWorkplaceRepository  } from "../../src/internal/domain/repo/workplace/impl/sqlite-workplace.repository.js";
import {  WorkplaceServiceFactory  } from "../../src/api/factory/workplace/create-workplace-service.js";
import type {  WorkplaceRepository  } from "../../src/internal/domain/repo/workplace/port/workplace.port.js";
import {  openCheckpointDb, checkpointTestId  } from "../helpers/checkpoint-db.js";

describe("VfsService.delete 带 cleanupRules 的同事务规则清理", () => {
    it("T-C5：删除目录时其前缀下的规则行随删除消失，其它子树的规则不受影响", async () => {
        const db = await openCheckpointDb();
        const projectId = checkpointTestId("proj");
        const sessionId = checkpointTestId("sess");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);
        const root = `/projects/${projectId}/sessions/${sessionId}/workplace`;
        await db.writeWorkplaceFile(projectId, sessionId, "dirs/子/a.md", "a");

        const wt = WorkplaceServiceFactory.create(db.conn, root);
        unwrap(await wt.setDirRule({ dirPath: `${root}/dirs/子`, ruleEnabled: true }));
        unwrap(await wt.setFileRule({ path: `${root}/dirs/子/a.md`, inclusionMode: "hide" }));
        // 别的子树规则：清理不得越界
        unwrap(await wt.setFileRule({ path: `${root}/别处.md`, inclusionMode: "show" }));

        const repo = new SqliteWorkplaceRepository(db.conn);
        assert.ok(unwrap(await repo.findDirRule(`${root}/dirs/子`)) != null, "删除前目录规则行应存在");
        assert.ok(unwrap(await repo.findFileRule(`${root}/dirs/子/a.md`)) != null, "删除前文件规则行应存在");

        unwrap(await db.vfs.delete(`${root}/dirs/子`, { recursive: true, cleanupRules: true }));

        assert.equal(unwrapErr(await db.vfs.read(`${root}/dirs/子/a.md`)).key, "VFS_NOT_FOUND", "vfs_entry 行应已删除");
        assert.equal(unwrap(await repo.findDirRule(`${root}/dirs/子`)), null, "目录规则行应随删除消失");
        assert.equal(unwrap(await repo.findFileRule(`${root}/dirs/子/a.md`)), null, "文件规则行应随删除消失");
        assert.ok(unwrap(await repo.findFileRule(`${root}/别处.md`)) != null, "前缀外规则行不受影响");
    });

    it("T-C5：规则清理失败时整个删除回滚——vfs_entry 行仍在、返回 Result.err、规则行仍在", async () => {
        const db = await openCheckpointDb();
        const projectId = checkpointTestId("proj");
        const sessionId = checkpointTestId("sess");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);
        const root = `/projects/${projectId}/sessions/${sessionId}/workplace`;
        await db.writeWorkplaceFile(projectId, sessionId, "dirs/子/a.md", "a");

        const wt = WorkplaceServiceFactory.create(db.conn, root);
        unwrap(await wt.setFileRule({ path: `${root}/dirs/子/a.md`, inclusionMode: "hide" }));

        // delete 链测试钩子（照 zip 链 createWorkplaceRepo 先例）：规则清理必失败
        const failingVfs = new RevisionAwareVfsService(db.conn, new VfsManager(new SqliteVfsEntryRepository(db.conn)), {
            testHook: {
                createWorkplaceRepo: (_tx) =>
                    ({
                        deleteRulesUnderPrefix: async () => Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "boom-rule-delete" })),
                    } as unknown as WorkplaceRepository),
            },
        });
        const failed = unwrapErr(await failingVfs.delete(`${root}/dirs/子`, { recursive: true, cleanupRules: true }));
        assert.equal(failed.key, "INFRA_UNEXPECTED_ERROR");
        assert.match(failed.message, /boom-rule-delete/);

        // 回滚验证：文件与规则行都在
        const read = unwrap(await db.vfs.read(`${root}/dirs/子/a.md`));
        assert.equal(read.content, "a");
        const repo = new SqliteWorkplaceRepository(db.conn);
        assert.ok(unwrap(await repo.findFileRule(`${root}/dirs/子/a.md`)) != null, "规则清理失败应整体回滚，规则行保留");
    });

    it("T-C5：路径不存在 + recursive 的早退分支也清掉幽灵规则", async () => {
        const db = await openCheckpointDb();
        const projectId = checkpointTestId("proj");
        const sessionId = checkpointTestId("sess");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);
        const root = `/projects/${projectId}/sessions/${sessionId}/workplace`;
        const wt = WorkplaceServiceFactory.create(db.conn, root);
        // 幽灵规则：VFS 条目早已不存在，只剩规则行
        unwrap(await wt.setDirRule({ dirPath: `${root}/幽灵`, ruleEnabled: true }));
        unwrap(await wt.setFileRule({ path: `${root}/幽灵/a.md`, inclusionMode: "show" }));

        const repo = new SqliteWorkplaceRepository(db.conn);
        assert.ok(unwrap(await repo.findDirRule(`${root}/幽灵`)) != null);

        unwrap(await db.vfs.delete(`${root}/幽灵`, { recursive: true, cleanupRules: true }));

        assert.equal(unwrap(await repo.findDirRule(`${root}/幽灵`)), null, "早退分支也应清掉幽灵目录规则");
        assert.equal(unwrap(await repo.findFileRule(`${root}/幽灵/a.md`)), null, "早退分支也应清掉幽灵文件规则");
    });

    it("T-C6：deleteRulesUnderPrefix 用 tx 构造的 repo 实例在外层事务内执行，不抛 NESTED_TRANSACTION", async () => {
        const db = await openCheckpointDb();
        const projectId = checkpointTestId("proj");
        const sessionId = checkpointTestId("sess");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);
        const root = `/projects/${projectId}/sessions/${sessionId}/workplace`;
        const wt = WorkplaceServiceFactory.create(db.conn, root);
        unwrap(await wt.setFileRule({ path: `${root}/x/a.md`, inclusionMode: "hide" }));

        // 生产 delete 链的形态：外层事务内以 tx 构造 repo 调 deleteRulesUnderPrefix。
        // 若自开事务，TDBC 会抛 NESTED_TRANSACTION，此用例即红。
        await db.conn.transaction(async (tx) => {
            const repo = new SqliteWorkplaceRepository(tx);
            const deleted = await repo.deleteRulesUnderPrefix(`${root}/x`);
            assert.ok(deleted.ok, "tx 内执行 deleteRulesUnderPrefix 不应抛 NESTED_TRANSACTION");
        });

        const repo = new SqliteWorkplaceRepository(db.conn);
        assert.equal(unwrap(await repo.findFileRule(`${root}/x/a.md`)), null, "事务内 deleteRulesUnderPrefix 应已生效");
    });
});
