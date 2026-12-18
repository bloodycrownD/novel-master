import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  getInternalRow  } from "../helpers/fresh-core.js";
import type { InclusionMode } from "../../src/api/model/workplace/workplace.js";
import {  boundWorkplace  } from "../helpers/bound-workplace.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** 改文件规则：整份覆盖写到文件条目上（文件条目必须已存在）。 */
async function setFileRule(p: { path: string; inclusionMode: InclusionMode }): Promise<void> {
    unwrap(await getInternalRow("vfsMetaService").update(p.path, { kind: "file", inclusionMode: p.inclusionMode }));
}

describe("worktree rule engine (integration)", () => {
    it("T-WEC15：workplaceService.materializeLiveView 的行与评估同源（目录行带规则状态、文件行带纳入方式与展示态）", async () => {
        const testCtx = getNovelMasterTestContext();
        const project = unwrap(await testCtx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = testCtx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/parity/a.md`, "A");
        await pvfs.write(`${root}/parity/b.md`, "B");

        const wt = boundWorkplace(getInternalRow("workplaceManager"), root);
        await setFileRule({
            path: `${root}/parity/a.md`,
            inclusionMode: "show",
        });

        const live = unwrap(await wt.materializeLiveView(root));
        const dirRoot = live.listRows.find((r) => r.path === root);
        if (dirRoot?.kind !== "dir") {
            assert.fail("根目录行应存在");
        }
        assert.equal(dirRoot.ruleState, "rule_on");

        const fileRow = live.listRows.find((r) => r.path === `${root}/parity/a.md`);
        if (fileRow?.kind !== "file") {
            assert.fail("a.md 文件行应存在");
        }
        assert.equal(fileRow.inclusionMode, "show");
        assert.equal(fileRow.displayState, "full");
    });
});
