import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  boundWorkplace  } from "../helpers/bound-workplace.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";


novelMasterTestFixture();

describe("worktree getDirRule", () => {
    it("returns undefined when no rule exists and persisted fields when set", async () => {
        const ctx = getNovelMasterTestContext();
        const root = `/projects/gdr-${testIsolationSuffix()}/workplace`;
        const wt = boundWorkplace(freshCore(ctx.conn).get("workplaceService"), root);
        const dirPath = `${root}/my-dir`;

        assert.equal(unwrap(await wt.getDirRule(dirPath)), undefined);

        await wt.setDirRule({
            dirPath,
            sortField: "updated",
            sortOrder: "desc",
            headCount: 2,
            tailCount: 3,
            fillPolicy: "header",
        });

        const rule = unwrap(await wt.getDirRule(dirPath));
        assert.ok(rule);
        assert.equal(rule.dirPath, dirPath);
        assert.equal(rule.sortField, "updated");
        assert.equal(rule.sortOrder, "desc");
        assert.equal(rule.headCount, 2);
        assert.equal(rule.tailCount, 3);
        assert.equal(rule.fillPolicy, "header");
        assert.equal(rule.ruleEnabled, true);
    });
});
