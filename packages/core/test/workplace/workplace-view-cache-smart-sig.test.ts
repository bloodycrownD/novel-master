/**
 * L1 缓存签名三元组之 smart_sort_rule 指纹（core/B-3）行为套件。
 *
 * 规格：docs/Iterations/smart-filename-sort/cr-fix-spec.md core/B-3。
 * 背景：dev 引入的 L1 读时校验签名原为 {vfs, rules} 二元组，智能规则表不在
 * 签名内——目录规则选 smart 后改智能规则（增删改/启停/调序）缓存不失效，
 * 返回旧排序。本套件验证签名扩为三元组后：改智能规则 → 签名 miss 重算、
 * 排序刷新；未动智能规则 → 缓存照旧命中。
 *
 * 计数方式：把条目仓储行换成计数代理，对 queryByPrefix 计数（命中缓存只读
 * 签名那一遍，未命中多读一遍做全量计算）。
 */
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import type { FillPolicy, SortField, SortOrder } from "../../src/api/model/workplace/workplace.js";
import { DEFAULT_WORKPLACE_DIR_RULE } from "../../src/api/model/workplace/default-dir-rule.js";
import type { VfsEntryRule } from "../../src/api/model/vfs/vfs-entry-meta.js";
import { WorkplaceEval } from "../../src/api/common/workplace/workplace-eval.js";
import { WorkplaceRuleRow } from "../../src/api/model/workplace/workplace.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import { getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";

/** 改目录规则：整份覆盖写到目录条目上（目录条目必须已存在）；没给的字段取默认目录规则，没给 ruleEnabled 视为启用。 */
async function setDirRule(p: { dirPath: string; ruleEnabled?: boolean; sortField?: SortField; sortOrder?: SortOrder; headCount?: number; tailCount?: number; fillPolicy?: FillPolicy }): Promise<void> {
    const rule: VfsEntryRule = { kind: "directory", enabled: p.ruleEnabled ?? true, sortField: p.sortField ?? DEFAULT_WORKPLACE_DIR_RULE.sortField, sortOrder: p.sortOrder ?? DEFAULT_WORKPLACE_DIR_RULE.sortOrder, headCount: p.headCount ?? DEFAULT_WORKPLACE_DIR_RULE.headCount, tailCount: p.tailCount ?? DEFAULT_WORKPLACE_DIR_RULE.tailCount, fillPolicy: p.fillPolicy ?? DEFAULT_WORKPLACE_DIR_RULE.fillPolicy };
    unwrap(await getInternalRow("vfsMetaService").update(p.dirPath, rule));
}

/** 经工作区服务评估一次（读库 + 缓存），给纯计算函数用。 */
async function ruleView(rootPath: string): Promise<WorkplaceRuleRow[]> {
    return WorkplaceEval.buildListRows(unwrap(await getInternalRow("workplaceManager").evaluateRuleView(rootPath)));
}

/** 一次评估先读一遍根子树条目元信息算规则签名；缓存未命中再读一遍做全量计算，命中就到此为止。 */
const LOADS_PER_MISS = 2;
const LOADS_PER_HIT = 1;

/**
 * spying 构造：把条目仓储行换成计数代理，其余方法原样转给真实仓储。
 * 工作区管理器每次取件都经登记表现取，换行后它的读取就都经过这里。
 */
function createSpyingWorkplaceService(rootPath: string) {
    const baseRepo = getInternalRow("vfsEntryRepository");
    const calls = {
        queryByPrefix: 0,
    };
    const spying = new Proxy(baseRepo, {
        get(target, prop) {
            if (prop === "queryByPrefix") {
                return async (...args: Parameters<typeof target.queryByPrefix>) => {
                    calls.queryByPrefix += 1;
                    return target.queryByPrefix(...args);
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

/** 取列表中某目录下的 file 行路径序列（保持行序）。 */
function filePathsUnder(rows: ReadonlyArray<{ kind: string; path: string }>, dir: string): string[] {
    return rows.filter((r) => r.kind === "file" && r.path.startsWith(`${dir}/`)).map((r) => r.path);
}

novelMasterTestFixture();

describe("L1 缓存签名三元组：smart_sort_rule 指纹（core/B-3）", () => {
    it("T-B3a：smart 排序目录改智能规则——签名 miss 重算且排序刷新", async () => {
        getInternalRow("workplaceViewCacheSlot").clearAll();
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/r/第5章.md`, "五");
        await pvfs.write(`${root}/r/序章.md`, "序");

        const { calls, rootPath } = createSpyingWorkplaceService(root);
        await setDirRule({
            dirPath: `${rootPath}/r`,
            ruleEnabled: true,
            sortField: "smart",
            sortOrder: "asc",
            headCount: 10,
            tailCount: 0,
            fillPolicy: "hidden",
        });

        // 首评（D13 后）：builtin-zh-prologue（fixed_min）命中「序章」提取哨兵
        // 元组 (-Infinity)，builtin-zh-chapter 命中「第5章」提取序号 5；
        // 元组比较 -Infinity < 5 → 序章恒在前
        const first = filePathsUnder(await ruleView(rootPath), `${rootPath}/r`);
        assert.deepEqual(first, [`${rootPath}/r/序章.md`, `${rootPath}/r/第5章.md`], "smart 排序：序章（fixed_min 哨兵）排在第5章（序号 5）前");
        assert.equal(calls.queryByPrefix, LOADS_PER_MISS, "首次评估缓存未命中，全量加载");

        // 改智能规则：禁用序章哨兵规则（旧 builtin-zh-prologue，自增迁移后固定编号 1；整行 update，行数不变）。
        // listRules / setEnabled 已收编为 queryByParams / setEnabledByParams，ruleId:string 改为固定整数 id。
        const smartSortRuleManager = getInternalRow("smartSortRuleManager");
        const prologue = unwrap(await smartSortRuleManager.queryByParams({})).find((r) => r.id === 1);
        assert.ok(prologue != null, "seed 应含序章哨兵规则（id 1）");
        assert.equal(prologue.enabled, true, "内置规则 seed 默认启用");
        unwrap(await smartSortRuleManager.setEnabledByParams({ ids: [prologue.id], enabled: false }));

        // 再评：签名 miss 重算——「序章」失去哨兵元组退化为无序号，而「第5章」
        // 仍命中 zh-chapter 提取 [5]；比较全序第 1 条（有序号者在前）序反转
        const second = filePathsUnder(await ruleView(rootPath), `${rootPath}/r`);
        assert.equal(calls.queryByPrefix, LOADS_PER_MISS * 2, "改智能规则后签名失效，缓存 miss 重算");
        assert.deepEqual(second, [`${rootPath}/r/第5章.md`, `${rootPath}/r/序章.md`], "禁用后：有序号的第5章排在无序号的序章前（全序第 1 条）");
        assert.notDeepEqual(second, first, "排序结果与旧缓存不一致");
    });

    it("T-B3b：未动智能规则时缓存照旧命中（含非 smart 库）", async () => {
        getInternalRow("workplaceViewCacheSlot").clearAll();
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/a.md`, "A");
        await pvfs.write(`${root}/b.md`, "B");

        const { calls } = createSpyingWorkplaceService(root);
        const first = await ruleView(root);
        assert.equal(calls.queryByPrefix, LOADS_PER_MISS);

        // 无写、无规则改动：智能规则表指纹恒定，第二次评估命中缓存
        const second = await ruleView(root);
        assert.equal(calls.queryByPrefix, LOADS_PER_MISS + LOADS_PER_HIT, "智能规则未变，签名恒定，缓存照旧命中（只读签名那一遍）");
        assert.deepEqual(second, first, "两次结果 deep-equal");
    });
});
