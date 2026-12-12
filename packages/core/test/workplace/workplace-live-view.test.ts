import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import type { VfsEntryRepository } from "../../src/internal/domain/repo/vfs/port/vfs-entry.port.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteWorkplaceRepository  } from "../../src/internal/domain/repo/workplace/impl/sqlite-workplace.repository.js";
import {  WorkplaceManager  } from "../../src/internal/domain/manager/workplace/workplace.manager.js";
import {  DEFAULT_WORKPLACE_DIR_RULE  } from "../../src/api/model/workplace/default-dir-rule.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import {  boundWorkplace  } from "../helpers/bound-workplace.js";
import type { TdbcConnection } from "../../src/internal/infra/tdbc/ports/connection.port.js";

/** di 测试改道（对象装配拍板②）：WorkplaceManager 零参收 rootPath，vfs / workplace 仓储改经 repos
 * 行取——登记按仓储类拦截的假 repos（实例绑本用例连接），其余转投真 repos。恒返回 true 便于原位替换。 */
function wireWorkplaceRepos(conn: TdbcConnection, rootPath: string, vfs: VfsEntryRepository, workplaceRepo: SqliteWorkplaceRepository): boolean {
    const realRepos = getInternalRow("repos");
    registerInternalRow("repos", {
        get: (ctor: abstract new (...args: never[]) => unknown, ...rest: never[]) => ctor === SqliteVfsEntryRepository ? (vfs as never) : ctor === SqliteWorkplaceRepository ? (workplaceRepo as never) : realRepos.get(ctor as never, ...rest),
        execute: (fn: never) => realRepos.execute(fn),
    } as typeof realRepos);
    return true;
}


function createSpyingWorkplaceService(
    conn: import("@novel-master/core").TdbcConnection,
    projectId: string,
) {
    const baseRepo = new SqliteVfsEntryRepository(conn);
    const calls = {
        listFileMetaUnderPrefix: 0,
    };

    const vfs: VfsEntryRepository = {
        list: (...args) => baseRepo.list(...args),
        findByPath: (...args) => baseRepo.findByPath(...args),
        findContentHash: (...args) => baseRepo.findContentHash(...args),
        insert: (...args) => baseRepo.insert(...args),
        insertWithContentHash: (...args) => baseRepo.insertWithContentHash(...args),
        insertAtVersion: (...args) => baseRepo.insertAtVersion(...args),
        insertDirectory: (...args) => baseRepo.insertDirectory(...args),
        update: (...args) => baseRepo.update(...args),
        updateWithContentHash: (...args) => baseRepo.updateWithContentHash(...args),
        setHeadContentHash: (...args) => baseRepo.setHeadContentHash(...args),
        delete: (...args) => baseRepo.delete(...args),
        listAllPaths: (...args) => baseRepo.listAllPaths(...args),
        listDirectoryPathsUnderPrefix: (...args) =>
            baseRepo.listDirectoryPathsUnderPrefix(...args),
        listDirectoryMetaUnderPrefix: (...args) =>
            baseRepo.listDirectoryMetaUnderPrefix(...args),
        listEntriesUnderPrefix: (...args) =>
            baseRepo.listEntriesUnderPrefix(...args),
        listFileMetaUnderPrefix: async (...args) => {
            calls.listFileMetaUnderPrefix += 1;
            return baseRepo.listFileMetaUnderPrefix(...args);
        },
        listFileHeadsUnderPrefix: (...args) =>
            baseRepo.listFileHeadsUnderPrefix(...args),
        scanContents: (...args) => baseRepo.scanContents(...args),
        computeEntrySignature: (...args) => baseRepo.computeEntrySignature(...args),
    };

    const wt = wireWorkplaceRepos(conn, `/projects/${projectId}/workplace`, vfs, new SqliteWorkplaceRepository(conn)) && boundWorkplace(new WorkplaceManager(), `/projects/${projectId}/workplace`);

    return { wt, calls };
}

novelMasterTestFixture();

describe("worktree materializeLiveView", () => {
    it("T-WEC13：materializeLiveView 仅加载一次 metadata", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const pvfs = ctx.projectVfs(project.id);
        await pvfs.write(`${root}/a.md`, "A");
        await pvfs.write(`${root}/b.md`, "B");

        const { wt, calls } = createSpyingWorkplaceService(ctx.conn, project.id);
        calls.listFileMetaUnderPrefix = 0;

        const live = unwrap(await wt.materializeLiveView());
        assert.ok(live.listRows.length >= 3);
        assert.ok(live.filetreeDisplay.length > 0);
        assert.equal(calls.listFileMetaUnderPrefix, 1);
    });

    it("T-WEC13：并发 buildListRows + renderFileTree 合并为单次 metadata", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const pvfs = ctx.projectVfs(project.id);
        await pvfs.write(`${root}/x.md`, "X");

        const { wt, calls } = createSpyingWorkplaceService(ctx.conn, project.id);
        calls.listFileMetaUnderPrefix = 0;

        const [rows, fileTree] = await Promise.all([
            wt.buildListRows().then(unwrap),
            wt.renderFileTree().then(unwrap),
        ]);
        assert.ok(rows.length >= 2);
        assert.ok(fileTree.length > 0);
        assert.equal(
            calls.listFileMetaUnderPrefix,
            1,
            "并发调用应合并为单次 metadata 加载",
        );
    });

    it("T-WEC13：委托方法与 materializeLiveView 字段一致", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const pvfs = ctx.projectVfs(project.id);
        await pvfs.write(`${root}/parity/a.md`, "A");
        await pvfs.write(`${root}/parity/b.md`, "B");

        const { wt } = createSpyingWorkplaceService(ctx.conn, project.id);
        await wt.setFileRule({
            path: `${root}/parity/a.md`,
            inclusionMode: "show",
        });

        const live = unwrap(await wt.materializeLiveView());
        const rows = unwrap(await wt.buildListRows());
        const fileTree = unwrap(await wt.renderFileTree());

        assert.deepEqual(
            rows.map((r) => r.path),
            live.listRows.map((r) => r.path),
        );
        assert.equal(fileTree, live.filetreeDisplay);

        const fileRow = live.listRows.find(
            (r) => r.kind === "file" && r.path === `${root}/parity/a.md`,
        );
        assert.ok(fileRow);
        assert.equal(fileRow.inclusionMode, "show");
        assert.equal(fileRow.displayState, "full");
    });

    it("deleteRules 移除幽灵目录行", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const svfs = ctx.sessionVfs(project.id, session.id);
        await svfs.write(`${root}/55/诗歌.txt`, "poem", { versionCheck: false });
        unwrap(await svfs.delete(`${root}/55`, { recursive: true }));

        const wt = wireWorkplaceRepos(ctx.conn, `/projects/${project.id}/sessions/${session.id}/workplace`, new SqliteVfsEntryRepository(ctx.conn), new SqliteWorkplaceRepository(ctx.conn)) && boundWorkplace(new WorkplaceManager(), `/projects/${project.id}/sessions/${session.id}/workplace`);
        await wt.setFileRule({
            path: `${root}/55/诗歌.txt`,
            inclusionMode: "show",
        });

        // loadContextMetadata 兜底过滤后，VFS 条目已删的残留规则不再把
        // /55 渲染成幽灵目录（原断言「幽灵可见」随兜底过滤行为变更而调整）
        let rows = unwrap(await wt.buildListRows());
        assert.ok(!rows.some((r) => r.path === `${root}/55` || r.path.startsWith(`${root}/55/`)));

        const repo = new SqliteWorkplaceRepository(ctx.conn);
        assert.ok(
            unwrap(await repo.findFileRule(`${root}/55/诗歌.txt`)) != null,
            "清理前残留规则行应存在",
        );

        await wt.deleteRules(`${root}/55`);

        assert.equal(unwrap(await repo.findFileRule(`${root}/55/诗歌.txt`)), null);
        rows = unwrap(await wt.buildListRows());
        assert.ok(!rows.some((r) => r.path === `${root}/55` || r.path.startsWith(`${root}/55/`)));
    });

    it("renameRules 批量重命名目录及子路径规则", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const svfs = ctx.sessionVfs(project.id, session.id);
        // 准备文件结构
        await svfs.write(`${root}/原/子/a.md`, "a", { versionCheck: false });
        await svfs.write(`${root}/原/子/b.md`, "b", { versionCheck: false });
        await svfs.write(`${root}/原/c.md`, "c", { versionCheck: false });
        await svfs.write(`${root}/其他/d.md`, "d", { versionCheck: false });

        const wt = wireWorkplaceRepos(ctx.conn, `/projects/${project.id}/sessions/${session.id}/workplace`, new SqliteVfsEntryRepository(ctx.conn), new SqliteWorkplaceRepository(ctx.conn)) && boundWorkplace(new WorkplaceManager(), `/projects/${project.id}/sessions/${session.id}/workplace`);
        // 设规则
        await wt.setDirRule({
            ...DEFAULT_WORKPLACE_DIR_RULE,
            dirPath: `${root}/原`,
            ruleEnabled: true,
        });
        await wt.setDirRule({
            ...DEFAULT_WORKPLACE_DIR_RULE,
            dirPath: `${root}/原/子`,
            ruleEnabled: true,
        });
        await wt.setFileRule({
            path: `${root}/原/c.md`,
            inclusionMode: "hide",
        });
        await wt.setFileRule({
            path: `${root}/其他/d.md`,
            inclusionMode: "show",
        });

        // rename /原 → /新名
        await wt.renameRules(`${root}/原`, `${root}/新名`);

        // 旧路径规则应不存在
        assert.equal(unwrap(await wt.getDirRule(`${root}/原`)), undefined);
        assert.equal(unwrap(await wt.getDirRule(`${root}/原/子`)), undefined);

        // 新路径规则应存在且保留原配置
        const newRootRule = unwrap(await wt.getDirRule(`${root}/新名`));
        assert.ok(newRootRule != null);
        assert.equal(newRootRule.ruleEnabled, true);

        const newSubRule = unwrap(await wt.getDirRule(`${root}/新名/子`));
        assert.ok(newSubRule != null);
        assert.equal(newSubRule.ruleEnabled, true);

        // 子文件规则也应迁移（直接查 repo，因为 buildListRows 的 path 来自 VFS entry，
        // 不是 file_rule 表）
        const repo = new SqliteWorkplaceRepository(ctx.conn);
        const migratedFileRule = unwrap(await repo.findFileRule(
            `${root}/新名/c.md`,
        ));
        assert.ok(migratedFileRule != null, "/新名/c.md 的 file rule 应已迁移");
        assert.equal(migratedFileRule.inclusionMode, "hide");

        // 旧路径不应再有规则
        const oldFileRule = unwrap(await repo.findFileRule(
            `${root}/原/c.md`,
        ));
        assert.equal(oldFileRule, null);

        // 不相关路径不受影响
        const otherRule = unwrap(await repo.findFileRule(
            `${root}/其他/d.md`,
        ));
        assert.ok(otherRule != null);
        assert.equal(otherRule.inclusionMode, "show");
    });

    it("renameRules 任一侧失败时整批回滚", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const svfs = ctx.sessionVfs(project.id, session.id);
        await svfs.write(`${root}/原/c.md`, "c", { versionCheck: false });

        // 只抛 file_rule 表的 UPDATE，dir_rule 的 UPDATE 会先执行成功。
        // 用包装 transaction：驱动层负责 BEGIN/ROLLBACK，但 tx 的 execute 遇到
        // file_rule 语句时抛错，验证事务把已成功的 dir_rule UPDATE 一并回滚。
        const real = ctx.conn;
        const failingConn: import("@novel-master/core").TdbcConnection = {
            execute: (sql, params) => real.execute(sql, params),
            query: (sql, params) => real.query(sql, params),
            batch: (sql, list) => real.batch(sql, list),
            transaction(fn) {
                return real.transaction(async (tx) =>
                    fn({
                        execute: async (sql, params) => {
                            if (String(sql).includes("workplace_file_rule")) {
                                throw new Error("simulated file_rule update failure");
                            }
                            return tx.execute(sql, params);
                        },
                        query: (sql, params) => tx.query(sql, params),
                        batch: (sql, list) => tx.batch(sql, list),
                        transaction: (inner) => tx.transaction(inner),
                        close: () => tx.close(),
                    }),
                );
            },
            close: () => real.close(),
        };

        const wt = wireWorkplaceRepos(ctx.conn, `/projects/${project.id}/sessions/${session.id}/workplace`, new SqliteVfsEntryRepository(ctx.conn), new SqliteWorkplaceRepository(failingConn)) && boundWorkplace(new WorkplaceManager(), `/projects/${project.id}/sessions/${session.id}/workplace`);
        await wt.setDirRule({
            ...DEFAULT_WORKPLACE_DIR_RULE,
            dirPath: `${root}/原`,
            ruleEnabled: true,
        });
        await wt.setDirRule({
            ...DEFAULT_WORKPLACE_DIR_RULE,
            dirPath: `${root}/原/子`,
            ruleEnabled: true,
        });

        // file_rule 侧失败应让整个 rename 抛错，且 dir_rule 的 UPDATE 一并回滚
        await assert.rejects(
            wt.renameRules(`${root}/原`, `${root}/新名`),
            /simulated file_rule update failure/,
        );

        const repo = new SqliteWorkplaceRepository(ctx.conn);
        // 旧 dir 规则仍在（未半套提交），新规则未生成
        assert.ok(unwrap(await repo.findDirRule(`${root}/原`)) != null);
        assert.ok(unwrap(await repo.findDirRule(`${root}/原/子`)) != null);
        assert.equal(unwrap(await repo.findDirRule(`${root}/新名`)), null);
    });
});

describe("幽灵规则路径过滤（loadContextMetadata 兜底）", () => {
    /** 组装单 session 域的 workplace service（手工组装模式）。 */
    function makeSessionWorkplace(
        ctx: ReturnType<typeof getNovelMasterTestContext>,
        projectId: string,
        sessionId: string,
    ) {
        return wireWorkplaceRepos(ctx.conn, `/projects/${projectId}/sessions/${sessionId}/workplace`, new SqliteVfsEntryRepository(ctx.conn), new SqliteWorkplaceRepository(ctx.conn)) && boundWorkplace(new WorkplaceManager(), `/projects/${projectId}/sessions/${sessionId}/workplace`);
    }

    it("VFS 条目已删除的残留规则不再渲染幽灵目录（列表 + 文件树）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const svfs = ctx.sessionVfs(project.id, session.id);
        await svfs.write(`${root}/残留/内/a.md`, "a", { versionCheck: false });

        const wt = makeSessionWorkplace(ctx, project.id, session.id);
        await wt.setDirRule({
            ...DEFAULT_WORKPLACE_DIR_RULE,
            logicalPath: "/残留",
            ruleEnabled: true,
        });
        await wt.setFileRule({
            path: `${root}/残留/内/a.md`,
            inclusionMode: "show",
        });

        // 绕过 IPC 层的规则清理直接删 VFS 条目，模拟历史 rename/删除残留
        unwrap(await svfs.delete(`${root}/残留`, { recursive: true }));

        const rows = unwrap(await wt.buildListRows());
        assert.ok(
            !rows.some((r) => r.path === `${root}/残留` || r.path.startsWith(`${root}/残留/`)),
            "幽灵目录不应出现在列表行",
        );
        const tree = unwrap(await wt.renderFileTree());
        assert.ok(!tree.includes("/残留"), "幽灵目录不应出现在 $filetree 宏");
    });

    it("目录行在的空目录仍正常渲染（不误杀）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const svfs = ctx.sessionVfs(project.id, session.id);
        unwrap(await svfs.mkdir(`${root}/空目录`));

        const wt = makeSessionWorkplace(ctx, project.id, session.id);
        await wt.setDirRule({
            ...DEFAULT_WORKPLACE_DIR_RULE,
            dirPath: `${root}/空目录`,
            ruleEnabled: true,
        });

        const rows = unwrap(await wt.buildListRows());
        assert.ok(
            rows.some((r) => r.kind === "dir" && r.path === `${root}/空目录`),
            "目录行存在的空目录不应被幽灵过滤误杀",
        );
        // 宏树按条目名渲染目录（末段 + `/`），不是完整路径
        const tree = unwrap(await wt.renderFileTree());
        assert.ok(tree.includes("空目录/"));
    });

    it("目录行缺失但前缀下有 live 文件的目录规则仍保留（文件隐含目录）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const svfs = ctx.sessionVfs(project.id, session.id);
        // write 已收掉 options 形态（last-write-wins）：第三参现在是 revision 通道 source，不再收 versionCheck
        await svfs.write(`${root}/隐含/a.md`, "a");

        // repo.delete 对非空目录抛 DIRECTORY_NOT_EMPTY，改用 SQL 直删目录行
        // （不动文件），模拟目录行缺失但文件仍在的状态
        await ctx.conn.execute(
            "DELETE FROM vfs_entry WHERE path = ?",
            [`${root}/隐含`]
        );

        const wt = makeSessionWorkplace(ctx, project.id, session.id);
        await wt.setDirRule({
            ...DEFAULT_WORKPLACE_DIR_RULE,
            dirPath: `${root}/隐含`,
            ruleEnabled: true,
        });

        const rows = unwrap(await wt.buildListRows());
        assert.ok(
            rows.some((r) => r.kind === "dir" && r.path === `${root}/隐含`),
            "前缀下有 live 文件的目录规则不应被过滤",
        );
        assert.ok(
            rows.some((r) => r.kind === "file" && r.path === `${root}/隐含/a.md`),
        );
    });
});
