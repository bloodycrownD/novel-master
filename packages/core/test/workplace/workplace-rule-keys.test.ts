/**
 * T-WP1①：规则读写在新键形（dir_path / path 主键，与 vfs_entry 同一绝对路径坐标系）
 * 下的往返一致 + WorkplacePort 绑定工作区根的服务面（变更点 35）。
 *
 * 自建内存库直驱（checkpoint-db 形态），不走 novel-master-fixture（G-34 挡面）。
 *
 * @module test/workplace/workplace-rule-keys
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  openCheckpointDb, checkpointTestId  } from "../helpers/checkpoint-db.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteWorkplaceRepository  } from "../../src/internal/domain/repository/workplace/impl/sqlite-workplace.repository.js";
import {  WorkplaceManager  } from "../../src/internal/domain/manager/workplace/workplace.manager.js";
import {  getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import {  boundWorkplace  } from "../helpers/bound-workplace.js";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import { Transactional } from "../../src/internal/infra/tdbc/transactional.js";

/** di 测试改道（对象装配拍板②）：WorkplaceManager 零参只收 rootPath 数据参数，vfs / workplace
 * 仓储改经 repos 行取——登记按仓储类拦截的假 repos（实例绑本用例 checkpoint 库连接），其余转投真 repos。 */
function wireRepos(conn: TdbcConnection): void {
    const vfsRepo = new SqliteVfsEntryRepository(conn);
    const workplaceRepo = new SqliteWorkplaceRepository(conn);
    const realRepos = getInternalRow("repos");
    registerInternalRow("repos", {
        get: (ctor: abstract new (...args: never[]) => unknown, ...rest: never[]) => ctor === SqliteVfsEntryRepository ? (vfsRepo as never) : ctor === SqliteWorkplaceRepository ? (workplaceRepo as never) : realRepos.get(ctor as never, ...rest),
        execute: (fn: never) => Transactional.execute(fn),
    } as typeof realRepos);
}

describe("WorkplaceRepository 新键形往返（T-WP1①）", () => {
    it("dir_rule 以 dir_path 为主键 upsert/find/list 往返一致，ON CONFLICT 覆盖不新增行", async () => {
        const db = await openCheckpointDb();
        const repo = new SqliteWorkplaceRepository(db.conn);
        const key = `/projects/p1/workplace/目录A`;
        unwrap(await repo.upsertDirRule({ dirPath: key, ruleEnabled: true, sortField: "name", sortOrder: "asc", headCount: 2, tailCount: 5, fillPolicy: "header" }));
        // 同键二次 upsert：覆盖（headCount 变化）且不新增行
        unwrap(await repo.upsertDirRule({ dirPath: key, ruleEnabled: true, sortField: "updated", sortOrder: "desc", headCount: 9, tailCount: 5, fillPolicy: "header" }));
        const found = unwrap(await repo.findDirRule(key));
        assert.ok(found != null);
        assert.equal(found.dirPath, key, "行键 = dir_path 绝对路径");
        assert.equal(found.sortField, "updated");
        assert.equal(found.headCount, 9);
        const listed = await repo.listDirRulesUnderPrefix("/projects/p1/workplace");
        assert.equal(listed.filter((r) => r.dirPath === key).length, 1, "同键 upsert 后表内仍恰一行");
        assert.equal(unwrap(await repo.findDirRule("/projects/p1/workplace/不存在")), null);
    });

    it("file_rule 以 path 为主键 upsert/find 往返一致，inclusionMode 覆盖生效", async () => {
        const db = await openCheckpointDb();
        const repo = new SqliteWorkplaceRepository(db.conn);
        const key = `/projects/p1/workplace/目录A/f.md`;
        unwrap(await repo.upsertFileRule({ path: key, inclusionMode: "hide" }));
        unwrap(await repo.upsertFileRule({ path: key, inclusionMode: "show" }));
        const found = unwrap(await repo.findFileRule(key));
        assert.ok(found != null);
        assert.equal(found.path, key, "行键 = path 绝对路径");
        assert.equal(found.inclusionMode, "show");
        assert.equal(unwrap(await repo.findFileRule("/projects/p1/workplace/目录A/g.md")), null);
    });

    it("listDirRulesUnderPrefix / listFileRulesUnderPrefix 只返回前缀子树（含前缀根自身），前缀外不串", async () => {
        const db = await openCheckpointDb();
        const repo = new SqliteWorkplaceRepository(db.conn);
        const root = "/projects/p2/workplace";
        const sibling = "/projects/p22/workplace";
        unwrap(await repo.upsertDirRule({ dirPath: root, ruleEnabled: true, sortField: "name", sortOrder: "asc", headCount: 0, tailCount: 0, fillPolicy: "header" }));
        unwrap(await repo.upsertDirRule({ dirPath: `${root}/子`, ruleEnabled: true, sortField: "name", sortOrder: "asc", headCount: 1, tailCount: 1, fillPolicy: "header" }));
        unwrap(await repo.upsertDirRule({ dirPath: sibling, ruleEnabled: true, sortField: "name", sortOrder: "asc", headCount: 2, tailCount: 2, fillPolicy: "header" }));
        unwrap(await repo.upsertFileRule({ path: `${root}/f.md`, inclusionMode: "hide" }));
        unwrap(await repo.upsertFileRule({ path: `${sibling}/f.md`, inclusionMode: "hide" }));

        const dirs = (await repo.listDirRulesUnderPrefix(root)).map((r) => r.dirPath);
        assert.deepEqual(dirs.sort(), [root, `${root}/子`], "兄弟前缀（p22）不得混入 p2 的子树读");
        const files = (await repo.listFileRulesUnderPrefix(root)).map((r) => r.path);
        assert.deepEqual(files, [`${root}/f.md`]);
    });

    it("renameRulesUnderPrefix 含根自身等值分支：dir/file 两表子树整体改写到新前缀", async () => {
        const db = await openCheckpointDb();
        const repo = new SqliteWorkplaceRepository(db.conn);
        const oldRoot = "/projects/p3/workplace/旧目录";
        const newRoot = "/projects/p3/workplace/新目录";
        unwrap(await repo.upsertDirRule({ dirPath: oldRoot, ruleEnabled: true, sortField: "name", sortOrder: "asc", headCount: 1, tailCount: 1, fillPolicy: "header" }));
        unwrap(await repo.upsertDirRule({ dirPath: `${oldRoot}/子`, ruleEnabled: true, sortField: "smart", sortOrder: "desc", headCount: 3, tailCount: 4, fillPolicy: "full" }));
        unwrap(await repo.upsertFileRule({ path: oldRoot, inclusionMode: "hide" }));
        unwrap(await repo.upsertFileRule({ path: `${oldRoot}/子/f.md`, inclusionMode: "show" }));

        unwrap(await repo.renameRulesUnderPrefix(oldRoot, newRoot));

        assert.equal(unwrap(await repo.findDirRule(oldRoot)), null, "旧前缀根行应已改写");
        assert.equal(unwrap(await repo.findFileRule(oldRoot)), null, "旧前缀根的 file 规则（等值分支）应已改写");
        const renamedDir = unwrap(await repo.findDirRule(newRoot));
        assert.ok(renamedDir != null && renamedDir.headCount === 1, "根自身规则行内容随改写保留");
        const renamedSub = unwrap(await repo.findDirRule(`${newRoot}/子`));
        assert.ok(renamedSub != null && renamedSub.sortField === "smart", "子行内容随改写保留");
        const renamedFile = unwrap(await repo.findFileRule(newRoot));
        assert.ok(renamedFile != null && renamedFile.inclusionMode === "hide");
        const renamedSubFile = unwrap(await repo.findFileRule(`${newRoot}/子/f.md`));
        assert.ok(renamedSubFile != null && renamedSubFile.inclusionMode === "show");
        assert.equal(unwrap(await repo.findDirRule(`${oldRoot}/子`)), null);
    });

    it("deleteRulesUnderPrefix 清空子树（含根自身），前缀外行保留", async () => {
        const db = await openCheckpointDb();
        const repo = new SqliteWorkplaceRepository(db.conn);
        const root = "/projects/p4/workplace";
        unwrap(await repo.upsertDirRule({ dirPath: root, ruleEnabled: true, sortField: "name", sortOrder: "asc", headCount: 0, tailCount: 0, fillPolicy: "header" }));
        unwrap(await repo.upsertFileRule({ path: `${root}/f.md`, inclusionMode: "auto" }));
        unwrap(await repo.upsertFileRule({ path: "/workplace/别处.md", inclusionMode: "auto" }));

        unwrap(await repo.deleteRulesUnderPrefix(root));

        assert.equal(unwrap(await repo.findDirRule(root)), null);
        assert.equal(unwrap(await repo.findFileRule(`${root}/f.md`)), null);
        assert.ok(unwrap(await repo.findFileRule("/workplace/别处.md")) != null, "前缀外规则不受影响");
    });
});

describe("WorkplacePort 绑定工作区根（T-WP1① 服务面）", () => {
    it("setDirRule/getDirRule/listDirRules/setFileRule 在根子树内往返；根规则禁用被锁", async () => {
        const db = await openCheckpointDb();
        const projectId = checkpointTestId("proj");
        const sessionId = checkpointTestId("sess");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);
        const root = `/projects/${projectId}/sessions/${sessionId}/workplace`;
        wireRepos(db.conn);
        const wt = boundWorkplace(new WorkplaceManager(), root);

        // 往返：子目录规则全字段落库
        const dir = `${root}/故事`;
        unwrap(await wt.setDirRule({ dirPath: dir, ruleEnabled: true, sortField: "updated", sortOrder: "desc", headCount: 3, tailCount: 7, fillPolicy: "filename" }));
        const rule = unwrap(await wt.getDirRule(dir));
        assert.ok(rule != null);
        assert.equal(rule.dirPath, dir);
        assert.deepEqual([rule.sortField, rule.sortOrder, rule.headCount, rule.tailCount, rule.fillPolicy, rule.ruleEnabled], ["updated", "desc", 3, 7, "filename", true]);

        // 文件规则：file_rule 以 path 为键
        unwrap(await wt.setFileRule({ path: `${dir}/第一章.md`, inclusionMode: "show" }));
        const dirRules = await wt.listDirRules();
        assert.ok(dirRules.some((r) => r.dirPath === dir), "listDirRules 应含根子树内规则行");

        // 根规则不可禁用（WORKPLACE_ROOT_RULE_LOCKED），子目录规则可禁用
        const locked = await wt.setDirRule({ dirPath: root, ruleEnabled: false });
        assert.ok(!locked.ok && locked.error.key === "WORKPLACE_ROOT_RULE_LOCKED");
        unwrap(await wt.setDirRule({ dirPath: dir, ruleEnabled: false }));
        const disabled = unwrap(await wt.getDirRule(dir));
        assert.ok(disabled != null && disabled.ruleEnabled === false);

        // 清理：deleteRules 按前缀删（含根自身）
        unwrap(await wt.deleteRules(dir));
        assert.equal(unwrap(await wt.getDirRule(dir)), undefined);
    });

    it("renameRules 随目录改名整体改写子树规则（含前缀根自身）", async () => {
        const db = await openCheckpointDb();
        const projectId = checkpointTestId("proj");
        const sessionId = checkpointTestId("sess");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);
        const root = `/projects/${projectId}/sessions/${sessionId}/workplace`;
        wireRepos(db.conn);
        const wt = boundWorkplace(new WorkplaceManager(), root);
        const oldDir = `${root}/旧名`;
        const newDir = `${root}/新名`;
        unwrap(await wt.setDirRule({ dirPath: oldDir, headCount: 4 }));
        unwrap(await wt.setFileRule({ path: `${oldDir}/a.md`, inclusionMode: "hide" }));

        unwrap(await wt.renameRules(oldDir, newDir));

        const moved = unwrap(await wt.getDirRule(newDir));
        assert.ok(moved != null && moved.headCount === 4, "目录规则应改写到新前缀");
        const movedFile = unwrap((await (new SqliteWorkplaceRepository(db.conn)).findFileRule(`${newDir}/a.md`)));
        assert.ok(movedFile != null && movedFile.inclusionMode === "hide", "文件规则应随目录改名改写");
        assert.equal(unwrap(await wt.getDirRule(oldDir)), undefined);
    });

    it("listDir 根合法、文件行报 VFS_NOT_A_DIRECTORY、幽灵路径报 VFS_NOT_FOUND", async () => {
        const db = await openCheckpointDb();
        const projectId = checkpointTestId("proj");
        const sessionId = checkpointTestId("sess");
        await db.createProject(projectId);
        await db.createSession(projectId, sessionId);
        const root = `/projects/${projectId}/sessions/${sessionId}/workplace`;
        wireRepos(db.conn);
        const wt = boundWorkplace(new WorkplaceManager(), root);
        await db.writeWorkplaceFile(projectId, sessionId, "故事/第一章.md", "正文");

        const rootListing = unwrap(await wt.listDir(root));
        assert.ok(rootListing.some((e) => e.kind === "dir" && e.path === `${root}/故事`), "根列目录应含真实子目录");
        const storyListing = unwrap(await wt.listDir(`${root}/故事`));
        assert.ok(storyListing.some((e) => e.kind === "file" && e.path === `${root}/故事/第一章.md`));
        const asFile = await wt.listDir(`${root}/故事/第一章.md`);
        assert.ok(!asFile.ok && asFile.error.key === "VFS_NOT_A_DIRECTORY");
        const ghost = await wt.listDir(`${root}/不存在的目录`);
        assert.ok(!ghost.ok && ghost.error.key === "VFS_NOT_FOUND");
    });
});
