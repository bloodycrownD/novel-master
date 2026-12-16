import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  boundWorkplace  } from "../helpers/bound-workplace.js";
import {  WorkplaceManager  } from "../../src/internal/domain/manager/workplace/workplace.manager.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

describe("worktree rule engine (integration)", () => {
    it("T-WEC15：service materializeLiveView 与 RuleEngine 同源 enum 行", async () => {
        const testCtx = getNovelMasterTestContext();
        const project = await testCtx.projects.create(`P-${testIsolationSuffix()}`);
        const pvfs = testCtx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/parity/a.md`, "A");
        await pvfs.write(`${root}/parity/b.md`, "B");

        const wt = boundWorkplace(freshCore(testCtx.conn).get("workplaceService"), root);
        await wt.setFileRule({
            path: `${root}/parity/a.md`,
            inclusionMode: "show",
        });

        // materializeLiveView 已降为实现内部函数，断言打实现类。
        const live = unwrap(await (wt as WorkplaceManager).materializeLiveView(root));
        const dirRoot = live.listRows.find((r) => r.kind === "dir" && r.path === root);
        assert.ok(dirRoot);
        assert.equal(dirRoot.ruleState, "rule_on");

        const fileRow = live.listRows.find(
            (r) => r.kind === "file" && r.path === `${root}/parity/a.md`,
        );
        assert.ok(fileRow && fileRow.kind === "file");
        assert.equal(fileRow.inclusionMode, "show");
        assert.equal(fileRow.displayState, "full");
    });
});
