/**
 * workplace 评估链 L1 memo（conn 级读时校验缓存）行为与失效套件。
 *
 * 规格：docs/Iterations/workplace-eval-memo/spec.md（T-WMC1~T-WMC9）。
 * 计数方式：把条目仓储行换成计数代理，对 listEntryMetaUnderPrefix 计数。一次评估先读一遍
 * 根子树条目元信息算规则签名（LOADS_PER_SIGNATURE）；缓存未命中再读一遍做全量计算。
 * 所以「命中」= 计数只加 1，「重算」= 计数加 2。vfs 聚合签名走 computeEntrySignature 的单行聚合 SQL，不计入。
 */
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import { DefaultWorkplaceService } from "../../src/api/service/workplace/impl/workplace.service.js";
import { WorkplaceEval } from "../../src/api/common/workplace/workplace-eval.js";
import type { FillPolicy, SortField, SortOrder, WorkplaceListRow } from "../../src/api/model/workplace/workplace.js";
import { DEFAULT_WORKPLACE_DIR_RULE } from "../../src/api/model/workplace/default-dir-rule.js";
import type { VfsEntryRule } from "../../src/api/model/vfs/vfs-entry-meta.js";
import {  openNovelMasterTestConnection  } from "../helpers/novel-master.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";

/** 改目录规则：整份覆盖写到目录条目上（目录条目必须已存在）；没给的字段取默认目录规则，没给 ruleEnabled 视为启用。 */
async function setDirRule(p: { dirPath: string; ruleEnabled?: boolean; sortField?: SortField; sortOrder?: SortOrder; headCount?: number; tailCount?: number; fillPolicy?: FillPolicy }): Promise<void> {
    const rule: VfsEntryRule = { kind: "directory", enabled: p.ruleEnabled ?? true, sortField: p.sortField ?? DEFAULT_WORKPLACE_DIR_RULE.sortField, sortOrder: p.sortOrder ?? DEFAULT_WORKPLACE_DIR_RULE.sortOrder, headCount: p.headCount ?? DEFAULT_WORKPLACE_DIR_RULE.headCount, tailCount: p.tailCount ?? DEFAULT_WORKPLACE_DIR_RULE.tailCount, fillPolicy: p.fillPolicy ?? DEFAULT_WORKPLACE_DIR_RULE.fillPolicy };
    unwrap(await getInternalRow("vfsMetaService").update(p.dirPath, rule));
}

/** 经工作区服务评估一次（读库 + 缓存），给纯计算函数用。 */
async function ruleView(rootPath: string) {
    return unwrap(await getInternalRow("workplaceService").evaluateRuleView(rootPath));
}

/** 平铺列表行：评估结果的 DFS 行。 */
async function listRows(rootPath: string): Promise<WorkplaceListRow[]> {
    return WorkplaceEval.buildListRows(await ruleView(rootPath));
}

/** 每次评估读签名那一遍。 */
const LOADS_PER_SIGNATURE = 1;
/** 缓存未命中的额外一遍（全量计算）。 */
const LOADS_PER_RECOMPUTE = 1;
/** 命中缓存的一次评估读几遍。 */
const LOADS_PER_HIT = LOADS_PER_SIGNATURE;
/** 未命中（重算）的一次评估读几遍。 */
const LOADS_PER_MISS = LOADS_PER_SIGNATURE + LOADS_PER_RECOMPUTE;

/** spying 构造：把条目仓储行换成计数代理，其余方法原样转给真实仓储；工作区管理器每次取件都经登记表现取，换行后它的读取就都经过这里。 */
function createSpyingWorkplaceService(conn: TdbcConnection, projectId: string) {
    void conn;
    const rootPath = `/projects/${projectId}/workplace`;
    const baseRepo = getInternalRow("vfsEntryRepository");
    const calls = {
        listEntryMetaUnderPrefix: 0,
    };
    const spying = new Proxy(baseRepo, {
        get(target, prop) {
            if (prop === "listEntryMetaUnderPrefix") {
                return async (...args: Parameters<typeof target.listEntryMetaUnderPrefix>) => {
                    calls.listEntryMetaUnderPrefix += 1;
                    return target.listEntryMetaUnderPrefix(...args);
                };
            }
            const record = target as unknown as Record<PropertyKey, unknown>;
            const value = record[prop];
            return typeof value === "function" ? value.bind(target) : value;
        },
    });
    registerInternalRow("vfsEntryRepository", spying);

    return { calls, rootPath };
}

/** 保证 mtime 分层（better-sqlite3 的 mtime_ms 为 Date.now() 毫秒级）。 */
function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

novelMasterTestFixture();

describe("workplace 评估链 L1 memo（conn 级读时校验缓存）", () => {
    it("T-WMC1：同 scope 连续两次 buildListRows——仅一次全量 metadata 且结果一致", async () => {
        getInternalRow("workplaceViewCacheSlot").clearAll();
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/a.md`, "A");
        await pvfs.write(`${root}/b.md`, "B");

        const { calls } = createSpyingWorkplaceService(ctx.conn, project.id);
        const first = await listRows(root);
        assert.equal(calls.listEntryMetaUnderPrefix, LOADS_PER_MISS, "首次评估缓存未命中，全量加载");

        const second = await listRows(root);
        assert.equal(
            calls.listEntryMetaUnderPrefix,
            LOADS_PER_MISS + LOADS_PER_HIT,
            "第二次评估只读签名那一遍，命中缓存不重算"
        );
        assert.deepEqual(second, first, "两次结果 deep-equal");
    });

    it("T-WMC2：写同一文件后签名失效——重评估计数增长且新内容可见", async () => {
        getInternalRow("workplaceViewCacheSlot").clearAll();
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/a.md`, "A");

        const { calls } = createSpyingWorkplaceService(ctx.conn, project.id);
        const first = await listRows(root);
        assert.ok(!first.some((r) => r.path === `${root}/new.md`));
        assert.equal(calls.listEntryMetaUnderPrefix, LOADS_PER_MISS);

        await pvfs.write(`${root}/new.md`, "N");
        const second = await listRows(root);
        assert.equal(
            calls.listEntryMetaUnderPrefix,
            LOADS_PER_MISS * 2,
            "写后签名变化，缓存失效重算"
        );
        assert.ok(
            second.some((r) => r.path === `${root}/new.md`),
            "新文件在视图中可见"
        );
    });

    it("T-WMC3：mv 改名只改 path——path 敏感签名失效，视图路径更新", async () => {
        getInternalRow("workplaceViewCacheSlot").clearAll();
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/dir/x.md`, "X");

        const { calls } = createSpyingWorkplaceService(ctx.conn, project.id);
        const first = await listRows(root);
        assert.ok(first.some((r) => r.path === `${root}/dir/x.md`));
        assert.equal(calls.listEntryMetaUnderPrefix, LOADS_PER_MISS);

        await pvfs.mv(`${root}/dir/x.md`, `${root}/dir/y.md`);
        const second = await listRows(root);
        assert.equal(calls.listEntryMetaUnderPrefix, LOADS_PER_MISS * 2, "改名后缓存失效");
        assert.ok(
            !second.some((r) => r.path === `${root}/dir/x.md`),
            "旧路径从视图消失"
        );
        assert.ok(
            second.some((r) => r.path === `${root}/dir/y.md`),
            "新路径出现在视图"
        );
    });

    it("T-WMC4：规则同数改写（翻转 enabled，条目数不变）——规则序列化签名失效", async () => {
        getInternalRow("workplaceViewCacheSlot").clearAll();
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/r/a.md`, "A");
        await pvfs.write(`${root}/r/b.md`, "B");

        const { calls } = createSpyingWorkplaceService(ctx.conn, project.id);
        // 先关闭规则（引擎语义：rule_off 目录下 auto 文件全部 hidden）
        await setDirRule({
            dirPath: `${root}/r`,
            ruleEnabled: false,
            sortField: "name",
            sortOrder: "asc",
            headCount: 1,
            tailCount: 0,
            fillPolicy: "hidden",
        });
        const first = await listRows(root);
        const firstA = first.find((r) => r.path === `${root}/r/a.md`) as {
            displayState: string;
        };
        assert.equal(firstA.displayState, "hidden", "规则关闭下 a.md 隐藏");
        assert.equal(calls.listEntryMetaUnderPrefix, LOADS_PER_MISS);

        // 条目数不变，仅翻转 enabled —— 聚合指纹抓不住，序列化签名必须抓住
        await setDirRule({ dirPath: `${root}/r`, ruleEnabled: true, sortField: "name", sortOrder: "asc", headCount: 1, tailCount: 0, fillPolicy: "hidden" });
        const second = await listRows(root);
        assert.equal(
            calls.listEntryMetaUnderPrefix,
            LOADS_PER_MISS * 2,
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

    it("T-WMC5：按 updated 排序——后写的文件 mtime 最新，重算后 head 展示换成它", async () => {
        getInternalRow("workplaceViewCacheSlot").clearAll();
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/d/f1.md`, "1");
        await sleep(3);
        await pvfs.write(`${root}/d/f2.md`, "2");
        await sleep(3);
        await pvfs.write(`${root}/d/f1.md`, "1b"); // f1 重写，mtime 最新

        const { calls } = createSpyingWorkplaceService(ctx.conn, project.id);
        await setDirRule({ dirPath: `${root}/d`, ruleEnabled: true, sortField: "updated", sortOrder: "desc", headCount: 1, tailCount: 0, fillPolicy: "hidden" });
        const first = await listRows(root);
        assert.equal(calls.listEntryMetaUnderPrefix, LOADS_PER_MISS);
        const state1 = (p: string) =>
            (first.find((r) => r.path === p) as { displayState: string }).displayState;
        assert.equal(state1(`${root}/d/f1.md`), "full", "f1 mtime 最新，head 展示");
        assert.equal(state1(`${root}/d/f2.md`), "hidden");

        // 再写 f2：mtime 涨到最新，接管 head
        await sleep(3);
        await pvfs.write(`${root}/d/f2.md`, "2b");
        const second = await listRows(root);
        assert.equal(calls.listEntryMetaUnderPrefix, LOADS_PER_MISS * 2, "mtime 变化后签名变化，缓存失效");
        const state2 = (p: string) =>
            (second.find((r) => r.path === p) as { displayState: string })
                .displayState;
        assert.equal(
            state2(`${root}/d/f2.md`),
            "full",
            "后写的 f2 mtime 最新，接管 head 展示"
        );
        assert.equal(state2(`${root}/d/f1.md`), "hidden");
    });
    it("T-WMC6：同 conn 另起一个服务实例同 scope——第二实例命中（工厂击穿场景）", async () => {
        getInternalRow("workplaceViewCacheSlot").clearAll();
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/cross/i1.md`, "I1");
        await pvfs.write(`${root}/cross/i2.md`, "I2");

        // 实例 A：手工 spying 构造（计数用）
        const a = createSpyingWorkplaceService(ctx.conn, project.id);
        const rowsA = await listRows(a.rootPath);
        assert.equal(a.calls.listEntryMetaUnderPrefix, LOADS_PER_MISS);

        // 实例 B：另 new 一个服务实例。缓存挂在登记表的工作区管理器行上，同一代共用。
        const b = new DefaultWorkplaceService();
        const rowsB = unwrap(await b.evaluateRuleView(root));
        assert.equal(
            a.calls.listEntryMetaUnderPrefix,
            LOADS_PER_MISS + LOADS_PER_HIT,
            "同 conn 跨实例共享缓存，第二实例只读签名那一遍、不重算"
        );
        assert.deepEqual(rowsB.rows, rowsA);
    });
    it("T-WMC7：两个连接同名 scope（global）互不命中——无跨库串缓存", async () => {
        getInternalRow("workplaceViewCacheSlot").clearAll();
        const ctx = getNovelMasterTestContext();
        const root = "/workplace";
        await ctx.globalVfs().write(`${root}/shared-marker.md`, "M");

        const rowsA = await listRows(root);
        assert.ok(
            rowsA.some((r) => r.path === `${root}/shared-marker.md`),
            "conn A 的 global 视图含标记文件"
        );

        // conn B：独立内存库（core 测试多库同进程场景）
        const secondCtx = await openNovelMasterTestConnection();
        try {
            const rowsB = await listRows(root);
            assert.ok(
                !rowsB.some((r) => r.path === `${root}/shared-marker.md`),
                "conn B 不得命中 conn A 的缓存（缓存行随一代条目走，换连接即换代）"
            );
            // B 库写自己的标记后 B 评估的是 B 库数据，A 的缓存不受影响
            await secondCtx.globalVfs().write(`${root}/b-only.md`, "B");
            const rowsB2 = await listRows(root);
            assert.ok(rowsB2.some((r) => r.path === `${root}/b-only.md`));
            assert.ok(!rowsB2.some((r) => r.path === `${root}/shared-marker.md`));
        } finally {
            await secondCtx.conn.close();
        }
    });

    it("T-WMC8：mkdir 空目录改变签名——空目录在视图中可见", async () => {
        getInternalRow("workplaceViewCacheSlot").clearAll();
        const ctx = getNovelMasterTestContext();
        freshCore(ctx.conn);
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;

        const { calls } = createSpyingWorkplaceService(ctx.conn, project.id);
        // 先落一个文件建出 workplace 根行（mkdir 是单层语义，父行必须已存在）。
        await pvfs.write(`${root}/seed.md`, "s");
        unwrap(await pvfs.mkdir(`${root}/empty`));
        const first = await listRows(root);
        assert.equal(calls.listEntryMetaUnderPrefix, LOADS_PER_MISS);

        // 空目录无文件行：若签名按 entry_kind 过滤，第二次评估将命中旧缓存、
        // 新空目录不可见——这里要求不过滤，mkdir 空目录也必须改变签名
        unwrap(await pvfs.mkdir(`${root}/empty2`));
        const second = await listRows(root);
        assert.equal(calls.listEntryMetaUnderPrefix, LOADS_PER_MISS * 2, "mkdir 空目录后缓存失效");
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
        getInternalRow("workplaceViewCacheSlot").clearAll();
        const ctx = getNovelMasterTestContext();
        freshCore(ctx.conn);
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        const TOTAL = 600;
        for (let i = 0; i < TOTAL; i++) {
            await pvfs.write(`${root}/世界书/条目${String(i).padStart(4, "0")}·📖.md`, `内容 ${i}`);
        }

        const { calls } = createSpyingWorkplaceService(ctx.conn, project.id);
        await setDirRule({
            dirPath: `${root}/世界书`,
            ruleEnabled: true,
            sortField: "name",
            sortOrder: "asc",
            headCount: 10,
            tailCount: 0,
            fillPolicy: "hidden",
        });

        const t0 = Date.now();
        const first = await listRows(root);
        const coldElapsed = Date.now() - t0;
        assert.equal(calls.listEntryMetaUnderPrefix, LOADS_PER_MISS);
        assert.equal(
            first.filter((r) => r.kind === "file").length,
            TOTAL,
            "600 文件行完整（另有根/目录行不计入）"
        );

        const t1 = Date.now();
        const second = await listRows(root);
        const warmElapsed = Date.now() - t1;
        assert.equal(
            calls.listEntryMetaUnderPrefix,
            LOADS_PER_MISS + LOADS_PER_HIT,
            "第二次评估只多读签名那一遍，不得重算"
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
