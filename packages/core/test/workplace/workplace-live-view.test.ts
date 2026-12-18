import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  WorkplaceEval  } from "../../src/api/common/workplace/workplace-eval.js";
import type { FillPolicy, InclusionMode, SortField, SortOrder } from "../../src/api/model/workplace/workplace.js";
import { DEFAULT_WORKPLACE_DIR_RULE } from "../../src/api/model/workplace/default-dir-rule.js";
import type { VfsEntryRule } from "../../src/api/model/vfs/vfs-entry-meta.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import {  boundWorkplace  } from "../helpers/bound-workplace.js";

/** 改目录规则：整份覆盖写到目录条目上（目录条目必须已存在）；没给的字段取默认目录规则，没给 ruleEnabled 视为启用。 */
async function setDirRule(p: { dirPath: string; ruleEnabled?: boolean; sortField?: SortField; sortOrder?: SortOrder; headCount?: number; tailCount?: number; fillPolicy?: FillPolicy }): Promise<void> {
    const rule: VfsEntryRule = { kind: "directory", enabled: p.ruleEnabled ?? true, sortField: p.sortField ?? DEFAULT_WORKPLACE_DIR_RULE.sortField, sortOrder: p.sortOrder ?? DEFAULT_WORKPLACE_DIR_RULE.sortOrder, headCount: p.headCount ?? DEFAULT_WORKPLACE_DIR_RULE.headCount, tailCount: p.tailCount ?? DEFAULT_WORKPLACE_DIR_RULE.tailCount, fillPolicy: p.fillPolicy ?? DEFAULT_WORKPLACE_DIR_RULE.fillPolicy };
    unwrap(await getInternalRow("vfsMetaService").update(p.dirPath, rule));
}

/** 改文件规则：整份覆盖写到文件条目上（文件条目必须已存在）。 */
async function setFileRule(p: { path: string; inclusionMode: InclusionMode }): Promise<void> {
    unwrap(await getInternalRow("vfsMetaService").update(p.path, { kind: "file", inclusionMode: p.inclusionMode }));
}

/** 平铺列表行：经工作区服务评估（读库 + 缓存）后取 DFS 行。 */
async function listRows(rootPath: string) {
    return WorkplaceEval.buildListRows(unwrap(await getInternalRow("workplaceService").evaluateRuleView(rootPath)));
}

/**
 * 计数口径：一次缓存未命中的评估读两遍根子树条目元信息（算规则签名一遍、全量计算一遍）；
 * 命中缓存只读签名那一遍。
 */
const LOADS_PER_MISS = 2;
const LOADS_PER_HIT = 1;

let spyingInstalled = false;
const calls = { listEntryMetaUnderPrefix: 0 };

/** 把条目仓储行换成计数代理（整个文件只装一次），返回绑根的工作区服务。 */
function createSpyingWorkplaceService(rootPath: string) {
    if (!spyingInstalled) {
        spyingInstalled = true;
        const baseRepo = getInternalRow("vfsEntryRepository");
        const spying = new Proxy(baseRepo, {
            get(target, prop) {
                if (prop === "listEntryMetaUnderPrefix") {
                    return async (...args: Parameters<typeof target.listEntryMetaUnderPrefix>) => {
                        calls.listEntryMetaUnderPrefix += 1;
                        return target.listEntryMetaUnderPrefix(...args);
                    };
                }
                const value = target[prop as keyof typeof target];
                return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
            },
        });
        registerInternalRow("vfsEntryRepository", spying as never);
    }
    const wt = boundWorkplace(getInternalRow("workplaceManager"), rootPath);
    return { wt, calls };
}

novelMasterTestFixture();

describe("worktree materializeLiveView", () => {
    it("T-WEC13：materializeLiveView 一次评估只读一遍全量 metadata（加一遍规则签名）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const pvfs = ctx.projectVfs(project.id);
        await pvfs.write(`${root}/a.md`, "A");
        await pvfs.write(`${root}/b.md`, "B");

        const { wt } = createSpyingWorkplaceService(root);
        calls.listEntryMetaUnderPrefix = 0;

        const live = unwrap(await wt.materializeLiveView(root));
        assert.ok(live.listRows.length >= 3);
        assert.ok(live.filetreeDisplay.length > 0);
        assert.equal(calls.listEntryMetaUnderPrefix, LOADS_PER_MISS, "冷评估：签名一遍 + 全量计算一遍");
    });

    it("T-WEC13：并发 buildListRows + renderFileTree 合并为单次全量计算", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const pvfs = ctx.projectVfs(project.id);
        await pvfs.write(`${root}/x.md`, "X");

        const { wt } = createSpyingWorkplaceService(root);
        calls.listEntryMetaUnderPrefix = 0;

        const [rows, fileTree] = await Promise.all([
            listRows(root),
            wt.renderFileTree(root).then(unwrap),
        ]);
        assert.ok(rows.length >= 2);
        assert.ok(fileTree.length > 0);
        assert.equal(
            calls.listEntryMetaUnderPrefix,
            LOADS_PER_MISS + LOADS_PER_HIT,
            "并发调用经 inFlight 合并：只有一次全量计算，另一个只读了一遍签名",
        );
    });

    it("T-WEC13：委托方法与 materializeLiveView 字段一致", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const root = `/projects/${project.id}/workplace`;
        const pvfs = ctx.projectVfs(project.id);
        await pvfs.write(`${root}/parity/a.md`, "A");
        await pvfs.write(`${root}/parity/b.md`, "B");

        const { wt } = createSpyingWorkplaceService(root);
        await setFileRule({
            path: `${root}/parity/a.md`,
            inclusionMode: "show",
        });

        const live = unwrap(await wt.materializeLiveView(root));
        const rows = await listRows(root);
        const fileTree = unwrap(await wt.renderFileTree(root));

        assert.deepEqual(
            rows.map((r) => r.path),
            live.listRows.map((r) => r.path),
        );
        assert.equal(fileTree, live.filetreeDisplay);

        const fileRow = live.listRows.find((r) => r.path === `${root}/parity/a.md`);
        if (fileRow?.kind !== "file") {
            assert.fail("应找到 a.md 的文件行");
        }
        assert.equal(fileRow.inclusionMode, "show");
        assert.equal(fileRow.displayState, "full");
    });
});

describe("目录行与隐含目录的渲染", () => {
    function makeSessionWorkplace(root: string) {
        return boundWorkplace(getInternalRow("workplaceManager"), root);
    }

    it("目录行在的空目录正常渲染（列表 + 宏树）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const svfs = ctx.sessionVfs(project.id, session.id);
        unwrap(await svfs.mkdir(`${root}/空目录`));

        const wt = makeSessionWorkplace(root);
        await setDirRule({ dirPath: `${root}/空目录`, ruleEnabled: true });

        const rows = await listRows(root);
        assert.ok(
            rows.some((r) => r.kind === "dir" && r.path === `${root}/空目录`),
            "目录行存在的空目录应出现在列表行",
        );
        // 宏树按条目名渲染目录（末段 + `/`），不是完整路径
        const tree = unwrap(await wt.renderFileTree(root));
        assert.ok(tree.includes("空目录/"));
    });

    it("目录行缺失但前缀下有 live 文件的目录仍出现在行里（隐含目录）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const svfs = ctx.sessionVfs(project.id, session.id);
        await svfs.write(`${root}/隐含/a.md`, "a");
        await setFileRule({ path: `${root}/隐含/a.md`, inclusionMode: "show" });

        // repo.delete 对非空目录抛 DIRECTORY_NOT_EMPTY，改用 SQL 直删目录行
        // （不动文件），模拟目录行缺失但文件仍在的状态
        await ctx.conn.execute(
            "DELETE FROM vfs_entry WHERE path = ?",
            [`${root}/隐含`],
        );

        const rows = await listRows(root);
        assert.ok(
            rows.some((r) => r.kind === "dir" && r.path === `${root}/隐含`),
            "前缀下有 live 文件的隐含目录应出现在行里（规则状态 rule_off：没有目录条目规则）",
        );
        assert.ok(
            rows.some((r) => r.kind === "file" && r.path === `${root}/隐含/a.md`),
        );
        assert.ok(
            rows.some((r) => r.kind === "file" && r.path === `${root}/隐含/a.md` && r.displayState === "full"),
            "文件条目上的规则仍生效",
        );
    });
});
