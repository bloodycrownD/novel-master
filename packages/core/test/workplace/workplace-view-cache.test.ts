/**
 * workplace 评估链 L1 memo（conn 级读时校验缓存）行为与失效套件。
 *
 * 规格：docs/Iterations/workplace-eval-memo/spec.md（T-WMC1~T-WMC9）。
 * 计数方式说明：沿用 workplace-live-view.test.ts 的 spying 范式——包装
 * VfsEntryPort 委托 baseRepo 并对 `listFileMetaUnderPrefix` 计数，
 * 该计数即「全量评估次数」（命中缓存与采样签名都不触它；采样走
 * computeEntrySignature 的单行聚合 SQL）。
 */
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  boundWorkplace  } from "../helpers/bound-workplace.js";
import type { VfsEntryPort } from "../../src/internal/domain/repository/vfs/port/vfs-entry.port.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteWorkplaceRepository  } from "../../src/internal/domain/repository/workplace/impl/sqlite-workplace.repository.js";
import {  WorkplaceManager  } from "../../src/internal/domain/manager/workplace/workplace.manager.js";
import {  openNovelMasterTestConnection  } from "../helpers/novel-master.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import { Transactional } from "../../src/internal/infra/tdbc/transactional.js";

/** di 测试改道（对象装配拍板②）：WorkplaceManager 零参收 rootPath，vfs / workplace 仓储改经 repos
 * 行取——登记按仓储类拦截的假 repos（实例绑本用例连接），其余转投真 repos。恒返回 true 便于原位替换。 */
function wireWorkplaceRepos(conn: TdbcConnection, rootPath: string, vfs: VfsEntryPort, workplaceRepo: SqliteWorkplaceRepository): boolean {
    const realRepos = getInternalRow("repos");
    registerInternalRow("repos", {
        get: (ctor: abstract new (...args: never[]) => unknown, ...rest: never[]) => ctor === SqliteVfsEntryRepository ? (vfs as never) : ctor === SqliteWorkplaceRepository ? (workplaceRepo as never) : realRepos.get(ctor as never, ...rest),
        execute: (fn: never) => Transactional.execute(fn),
    } as typeof realRepos);
    return true;
}


function createSpyingWorkplaceService(
    conn: TdbcConnection,
    projectId: string
) {
    const rootPath = `/projects/${projectId}/workplace`;
    const baseRepo = new SqliteVfsEntryRepository(conn);
    const calls = {
        listFileMetaUnderPrefix: 0,
    };

    const vfs: VfsEntryPort = {
        list: (...args) => baseRepo.list(...args),
        findByPath: (...args) => baseRepo.findByPath(...args),
        findContentHash: (...args) => baseRepo.findContentHash(...args),
        findContentHashesByPaths: (...args) =>
            baseRepo.findContentHashesByPaths(...args),
        findContentSizeByPath: (...args) =>
            baseRepo.findContentSizeByPath(...args),
        insert: (...args) => baseRepo.insert(...args),
        insertWithContentHash: (...args) => baseRepo.insertWithContentHash(...args),
        insertAtVersion: (...args) => baseRepo.insertAtVersion(...args),
        insertDirectory: (...args) => baseRepo.insertDirectory(...args),
        update: (...args) => baseRepo.update(...args),
        updateWithContentHash: (...args) => baseRepo.updateWithContentHash(...args),
        setHeadContentHash: (...args) => baseRepo.setHeadContentHash(...args),
        delete: (...args) => baseRepo.delete(...args),
        deleteRecursiveIfAny: (...args) => baseRepo.deleteRecursiveIfAny(...args),
        listAllPaths: (...args) => baseRepo.listAllPaths(...args),
        listDirectoryPathsUnderPrefix: (...args) =>
            baseRepo.listDirectoryPathsUnderPrefix(...args),
        listEntriesUnderPrefix: (...args) =>
            baseRepo.listEntriesUnderPrefix(...args),
        listFileMetaUnderPrefix: async (...args) => {
            calls.listFileMetaUnderPrefix += 1;
            return baseRepo.listFileMetaUnderPrefix(...args);
        },
        listDirectoryMetaUnderPrefix: (...args) =>
            baseRepo.listDirectoryMetaUnderPrefix(...args),
        listFileHeadsUnderPrefix: (...args) =>
            baseRepo.listFileHeadsUnderPrefix(...args),
        scanContents: (...args) => baseRepo.scanContents(...args),
        renamePathInScope: (...args) => baseRepo.renamePathInScope(...args),
        renamePrefixInScope: (...args) => baseRepo.renamePrefixInScope(...args),
        scanFileEntriesWithMeta: (...args) =>
            baseRepo.scanFileEntriesWithMeta(...args),
        findExistingPaths: (...args) => baseRepo.findExistingPaths(...args),
        batchInsertFileEntriesWithHash: (...args) =>
            baseRepo.batchInsertFileEntriesWithHash(...args),
        batchInsertDirectoryEntries: (...args) =>
            baseRepo.batchInsertDirectoryEntries(...args),
        computeEntrySignature: (...args) => baseRepo.computeEntrySignature(...args),
    };

    const wt = wireWorkplaceRepos(conn, rootPath, vfs, new SqliteWorkplaceRepository(conn)) && boundWorkplace(new WorkplaceManager(), rootPath);

    return { wt, calls, rootPath };
}

/** 保证 mtime 分层（better-sqlite3 的 mtime_ms 为 Date.now() 毫秒级）。 */
function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

novelMasterTestFixture();

describe("workplace 评估链 L1 memo（conn 级读时校验缓存）", () => {
    it("T-WMC1：同 scope 连续两次 buildListRows——仅一次全量 metadata 且结果一致", async () => {
        getInternalRow("workplaceViewCache").clearAll();
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/a.md`, "A");
        await pvfs.write(`${root}/b.md`, "B");

        const { wt, calls } = createSpyingWorkplaceService(ctx.conn, project.id);
        const first = unwrap(await wt.buildListRows());
        assert.equal(calls.listFileMetaUnderPrefix, 1, "首次评估全量加载一次");

        const second = unwrap(await wt.buildListRows());
        assert.equal(
            calls.listFileMetaUnderPrefix,
            1,
            "第二次评估应命中缓存，不再全量查询"
        );
        assert.deepEqual(second, first, "两次结果 deep-equal");
    });

    it("T-WMC2：写同一文件后签名失效——重评估计数增长且新内容可见", async () => {
        getInternalRow("workplaceViewCache").clearAll();
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/a.md`, "A");

        const { wt, calls } = createSpyingWorkplaceService(ctx.conn, project.id);
        const first = unwrap(await wt.buildListRows());
        assert.ok(!first.some((r) => r.path === `${root}/new.md`));
        assert.equal(calls.listFileMetaUnderPrefix, 1);

        await pvfs.write(`${root}/new.md`, "N");
        const second = unwrap(await wt.buildListRows());
        assert.equal(
            calls.listFileMetaUnderPrefix,
            2,
            "写后签名变化，缓存失效重算"
        );
        assert.ok(
            second.some((r) => r.path === `${root}/new.md`),
            "新文件在视图中可见"
        );
    });

    it("T-WMC3：rename 只改 path（count/version 集合语义不变）——path 敏感签名失效，视图路径更新", async () => {
        getInternalRow("workplaceViewCache").clearAll();
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/dir/x.md`, "X");

        const { wt, calls } = createSpyingWorkplaceService(ctx.conn, project.id);
        const first = unwrap(await wt.buildListRows());
        assert.ok(first.some((r) => r.path === `${root}/dir/x.md`));
        assert.equal(calls.listFileMetaUnderPrefix, 1);

        await pvfs.renamePath(`${root}/dir/x.md`, `${root}/dir/y.md`);
        const second = unwrap(await wt.buildListRows());
        assert.equal(calls.listFileMetaUnderPrefix, 2, "rename 后缓存失效");
        assert.ok(
            !second.some((r) => r.path === `${root}/dir/x.md`),
            "旧路径从视图消失"
        );
        assert.ok(
            second.some((r) => r.path === `${root}/dir/y.md`),
            "新路径出现在视图"
        );
    });

    it("T-WMC4：规则同数改写（翻转 rule_enabled，行数不变）——规则序列化签名失效", async () => {
        getInternalRow("workplaceViewCache").clearAll();
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/r/a.md`, "A");
        await pvfs.write(`${root}/r/b.md`, "B");

        const { wt, calls } = createSpyingWorkplaceService(ctx.conn, project.id);
        // 先关闭规则（引擎语义：rule_off 目录下 auto 文件全部 hidden）
        await wt.setDirRule({
            dirPath: `${root}/r`,
            ruleEnabled: false,
            sortField: "name",
            sortOrder: "asc",
            headCount: 1,
            tailCount: 0,
            fillPolicy: "hidden",
        });
        const first = unwrap(await wt.buildListRows());
        const firstA = first.find((r) => r.path === `${root}/r/a.md`) as {
            displayState: string;
        };
        assert.equal(firstA.displayState, "hidden", "规则关闭下 a.md 隐藏");
        assert.equal(calls.listFileMetaUnderPrefix, 1);

        // 规则表行数不变，仅翻转 rule_enabled —— 聚合指纹抓不住，序列化签名必须抓住
        await wt.setDirRule({ dirPath: `${root}/r`, ruleEnabled: true });
        const second = unwrap(await wt.buildListRows());
        assert.equal(
            calls.listFileMetaUnderPrefix,
            2,
            "同数改写后规则签名变化，缓存失效"
        );
        const secondA = second.find((r) => r.path === `${root}/r/a.md`) as {
            displayState: string;
        };
        assert.equal(
            secondA.displayState,
            "full",
            "规则启用后 headCount=1 下 a.md 全量展示"
        );
    });

    it("T-WMC5：resetHeadToVersion 写回历史 mtime——按 updated 排序的视图变化可见", async () => {
        getInternalRow("workplaceViewCache").clearAll();
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/d/f1.md`, "1");
        const f1V1 = unwrap(await pvfs.read(`${root}/d/f1.md`)).version;
        await sleep(3);
        await pvfs.write(`${root}/d/f2.md`, "2");
        await sleep(3);
        await pvfs.write(`${root}/d/f1.md`, "1b"); // f1 v2，mtime 最新

        const { wt, calls } = createSpyingWorkplaceService(ctx.conn, project.id);
        await wt.setDirRule({
            dirPath: `${root}/d`,
            ruleEnabled: true,
            sortField: "updated",
            sortOrder: "desc",
            headCount: 1,
            tailCount: 0,
            fillPolicy: "hidden",
        });
        const first = unwrap(await wt.buildListRows());
        assert.equal(calls.listFileMetaUnderPrefix, 1);
        const state1 = (p: string) =>
            (first.find((r) => r.path === p) as { displayState: string }).displayState;
        assert.equal(state1(`${root}/d/f1.md`), "full", "f1 mtime 最新，head 展示");
        assert.equal(state1(`${root}/d/f2.md`), "hidden");

        // 回滚 f1 到首写版本：写回历史 (version=f1V1, mtime=最早) —— max 持有者不是被回拨行
        unwrap(await pvfs.resetHeadToVersion(`${root}/d/f1.md`, f1V1));
        const second = unwrap(await wt.buildListRows());
        assert.equal(calls.listFileMetaUnderPrefix, 2, "回滚后签名变化，缓存失效");
        const state2 = (p: string) =>
            (second.find((r) => r.path === p) as { displayState: string })
                .displayState;
        assert.equal(
            state2(`${root}/d/f2.md`),
            "full",
            "回滚后 f2 mtime 最新，接管 head 展示"
        );
        assert.equal(state2(`${root}/d/f1.md`), "hidden");
    });

    it("T-WMC6：同 conn 两个 service 实例同 scope——第二实例命中（工厂击穿场景）", async () => {
        getInternalRow("workplaceViewCache").clearAll();
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/cross/i1.md`, "I1");
        await pvfs.write(`${root}/cross/i2.md`, "I2");

        // 实例 A：手工 spying 构造（计数用）
        const a = createSpyingWorkplaceService(ctx.conn, project.id);
        const rowsA = unwrap(await a.wt.buildListRows());
        assert.equal(a.calls.listFileMetaUnderPrefix, 1);

        // 实例 B：走生产工厂（runtime.workplaceService 每次调用 new 新实例的路径）
        const b = boundWorkplace(freshCore(ctx.conn).get("workplaceService"), root);
        const rowsB = unwrap(await b.buildListRows());
        assert.equal(
            a.calls.listFileMetaUnderPrefix,
            1,
            "同 conn 跨实例共享缓存，第二实例命中不再全量查询"
        );
        assert.deepEqual(rowsB, rowsA);
    });

    it("T-WMC7：两个连接同名 scope（global）互不命中——无跨库串缓存", async () => {
        getInternalRow("workplaceViewCache").clearAll();
        const ctx = getNovelMasterTestContext();
        const root = "/workplace";
        await ctx.globalVfs().write(`${root}/shared-marker.md`, "M");

        const a = boundWorkplace(freshCore(ctx.conn).get("workplaceService"), root);
        const rowsA = unwrap(await a.buildListRows());
        assert.ok(
            rowsA.some((r) => r.path === `${root}/shared-marker.md`),
            "conn A 的 global 视图含标记文件"
        );

        // conn B：独立内存库（core 测试多库同进程场景）
        const secondCtx = await openNovelMasterTestConnection();
        try {
            const b = boundWorkplace(freshCore(secondCtx.conn).get("workplaceService"), root);
            const rowsB = unwrap(await b.buildListRows());
            assert.ok(
                !rowsB.some((r) => r.path === `${root}/shared-marker.md`),
                "conn B 不得命中 conn A 的缓存（WeakMap 按 conn 隔离）"
            );
            // B 库写自己的标记后 B 评估的是 B 库数据，A 的缓存不受影响
            await secondCtx.globalVfs().write(`${root}/b-only.md`, "B");
            const rowsB2 = unwrap(await b.buildListRows());
            assert.ok(rowsB2.some((r) => r.path === `${root}/b-only.md`));
            assert.ok(!rowsB2.some((r) => r.path === `${root}/shared-marker.md`));
        } finally {
            await secondCtx.conn.close();
        }
    });

    it("T-WMC8：mkdir 空目录改变签名——空目录在视图中可见", async () => {
        getInternalRow("workplaceViewCache").clearAll();
        const ctx = getNovelMasterTestContext();
        freshCore(ctx.conn);
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;

        const { wt, calls } = createSpyingWorkplaceService(ctx.conn, project.id);
        // 先落一个文件建出 workplace 根行（mkdir 是单层语义，父行必须已存在）。
        await pvfs.write(`${root}/seed.md`, "s");
        unwrap(await pvfs.mkdir(`${root}/empty`));
        const first = unwrap(await wt.buildListRows());
        assert.equal(calls.listFileMetaUnderPrefix, 1);

        // 空目录无文件行：若签名按 entry_kind 过滤，第二次评估将命中旧缓存、
        // 新空目录不可见——这里要求不过滤，mkdir 空目录也必须改变签名
        unwrap(await pvfs.mkdir(`${root}/empty2`));
        const second = unwrap(await wt.buildListRows());
        assert.equal(calls.listFileMetaUnderPrefix, 2, "mkdir 空目录后缓存失效");
        assert.ok(
            second.some((r) => r.kind === "dir" && r.path === `${root}/empty2`),
            "新空目录出现在视图中"
        );
        assert.ok(
            first.some((r) => r.kind === "dir" && r.path === `${root}/empty`),
            "首个空目录同样可见"
        );
    });

    it("T-WMC9：600 文件毒库性能哨兵——第二次评估零全量查询且耗时显著低于首次", async () => {
        getInternalRow("workplaceViewCache").clearAll();
        const ctx = getNovelMasterTestContext();
        freshCore(ctx.conn);
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        const TOTAL = 600;
        for (let i = 0; i < TOTAL; i++) {
            await pvfs.write(`${root}/世界书/条目${String(i).padStart(4, "0")}·📖.md`, `内容 ${i}`);
        }

        const { wt, calls } = createSpyingWorkplaceService(ctx.conn, project.id);
        await wt.setDirRule({
            dirPath: `${root}/世界书`,
            ruleEnabled: true,
            sortField: "name",
            sortOrder: "asc",
            headCount: 10,
            tailCount: 0,
            fillPolicy: "hidden",
        });

        const t0 = Date.now();
        const first = unwrap(await wt.buildListRows());
        const coldElapsed = Date.now() - t0;
        assert.equal(calls.listFileMetaUnderPrefix, 1);
        assert.equal(
            first.filter((r) => r.kind === "file").length,
            TOTAL,
            "600 文件行完整（另有根/目录行不计入）"
        );

        const t1 = Date.now();
        const second = unwrap(await wt.buildListRows());
        const warmElapsed = Date.now() - t1;
        assert.equal(
            calls.listFileMetaUnderPrefix,
            1,
            "第二次评估不得增长全量查询计数"
        );
        assert.deepEqual(second, first);
        // 性能哨兵：命中路径只剩 1 条聚合签名 SQL + 规则全量重读，应显著低于
        // 冷启动的全量计算；绝对上限防 CI 抖动下的 flaky（非精确断言）
        assert.ok(
            warmElapsed < coldElapsed,
            `warm(${warmElapsed}ms) 应低于 cold(${coldElapsed}ms)`
        );
        assert.ok(warmElapsed < 500, `warm 应远低于 500ms，实际 ${warmElapsed}ms`);
    });
});
