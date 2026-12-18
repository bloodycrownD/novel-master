import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../helpers/novel-master-fixture.js";
import {  getInternalRow  } from "../helpers/fresh-core.js";
import type { FillPolicy, SortField, SortOrder, WorkplaceListRow } from "../../src/api/model/workplace/workplace.js";
import { DEFAULT_WORKPLACE_DIR_RULE } from "../../src/api/model/workplace/default-dir-rule.js";
import type { VfsEntryRule } from "../../src/api/model/vfs/vfs-entry-meta.js";
import type { WorkplaceRuleView } from "../../src/api/model/workplace/workplace-rule-view.js";
import { WorkplaceEval } from "../../src/api/common/workplace/workplace-eval.js";

// 独立文件（独享库）：本用例验证懒加载口径，必须保证评估时库里不存在其他
// enabled+smart 目录规则——共享库文件里其他用例的 smart 规则残留会让旧实现
// （ruleEnabled 预过滤）意外触发规则加载、掩盖 disabled+smart 的退化行为。
/** 改目录规则：按新形状整份覆盖写到目录条目上（目录条目必须已存在）；没给的字段取默认目录规则，没给 ruleEnabled 视为启用。 */
async function setDirRule(p: { dirPath: string; ruleEnabled?: boolean; sortField?: SortField; sortOrder?: SortOrder; headCount?: number; tailCount?: number; fillPolicy?: FillPolicy }): Promise<void> {
    const rule: VfsEntryRule = { kind: "directory", enabled: p.ruleEnabled ?? true, sortField: p.sortField ?? DEFAULT_WORKPLACE_DIR_RULE.sortField, sortOrder: p.sortOrder ?? DEFAULT_WORKPLACE_DIR_RULE.sortOrder, headCount: p.headCount ?? DEFAULT_WORKPLACE_DIR_RULE.headCount, tailCount: p.tailCount ?? DEFAULT_WORKPLACE_DIR_RULE.tailCount, fillPolicy: p.fillPolicy ?? DEFAULT_WORKPLACE_DIR_RULE.fillPolicy };
    unwrap(await getInternalRow("vfsMetaService").update(p.dirPath, rule));
}

/** 经工作区服务评估一次（读库 + 缓存），给纯计算函数用。 */
async function ruleView(rootPath: string): Promise<WorkplaceRuleView> {
    return unwrap(await getInternalRow("workplaceService").evaluateRuleView(rootPath));
}

/** 平铺列表行：评估结果的 DFS 行。 */
async function listRows(rootPath: string): Promise<WorkplaceListRow[]> {
    return WorkplaceEval.buildListRows(await ruleView(rootPath));
}

novelMasterTestFixture();

describe("smart 规则懒加载口径", () => {
    it("T-WE3c: ruleEnabled true/false 排序输出一致，disabled+smart 不退化为 name 字典序（core/B-1）", async () => {
        const ctx = getNovelMasterTestContext();
        const gvfs = ctx.globalVfs();
        const root = "/workplace";
        await gvfs.write(`${root}/novel/第十章.md`, "TEN");
        await gvfs.write(`${root}/novel/第四章.md`, "FOUR");
        await gvfs.write(`${root}/novel/第一章.md`, "ONE");

        const ruleBase = {
            dirPath: `${root}/novel`,
            sortField: "smart" as const,
            sortOrder: "asc" as const,
            headCount: 0,
            tailCount: 0,
            fillPolicy: "hidden" as const,
        };
        const listNovelPaths = async () =>
            (await listRows(root))
                .filter((r) => r.path.startsWith(`${root}/novel/`))
                .map((r) => r.path);

        // 同一规则集：仅切 ruleEnabled，排序输出应一致（与 created/updated 的
        // disabled-仍生效基线对齐；修复前 disabled 时拿到空规则集退化成自然排序）
        await setDirRule({ ...ruleBase, ruleEnabled: true });
        const enabledPaths = await listNovelPaths();
        await setDirRule({ ...ruleBase, ruleEnabled: false });
        const disabledPaths = await listNovelPaths();
        assert.deepEqual(disabledPaths, enabledPaths);

        // disabled+smart 仍是智能序（中文数字升序），而非 name 字典序——用同库
        // sortField=name 的实际输出做对照，证明未退化
        await setDirRule({ ...ruleBase, sortField: "name" });
        const namePaths = await listNovelPaths();
        assert.notDeepEqual(disabledPaths, namePaths);
        assert.deepEqual(enabledPaths, [
            `${root}/novel/第一章.md`,
            `${root}/novel/第四章.md`,
            `${root}/novel/第十章.md`,
        ]);
    });
});
