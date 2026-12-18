import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  getInternalRow  } from "../helpers/fresh-core.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import type { VfsService } from "@novel-master/core/service/vfs";
import type { VfsEntryRule } from "../../src/api/model/vfs/vfs-entry-meta.js";


novelMasterTestFixture();

describe("目录规则读回（条目元信息 rule）", () => {
    it("没设过时读出默认目录规则；经 vfsMetaService.update 写入后读出写入的字段", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-gdr-${testIsolationSuffix()}`));
        const vfs: VfsService = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        const dirPath = `${root}/my-dir`;
        unwrap(await vfs.mkdir(dirPath));

        const readRule = async (): Promise<Extract<VfsEntryRule, { kind: "directory" }>> => {
            const meta = unwrap(await vfs.ls(root)).find((entry) => entry.path === dirPath);
            assert.ok(meta != null, "目录行应存在");
            if (meta.rule.kind !== "directory") {
                assert.fail("目录条目应带目录规则");
            }
            return meta.rule;
        };

        // 规则是条目上的元信息：没设过就是默认规则，不再有「无规则行 → undefined」
        assert.deepEqual(await readRule(), { kind: "directory", enabled: true, sortField: "name", sortOrder: "asc", headCount: 0, tailCount: 1000, fillPolicy: "header" });

        unwrap(await getInternalRow("vfsMetaService").update(dirPath, { kind: "directory", enabled: true, sortField: "updated", sortOrder: "desc", headCount: 2, tailCount: 3, fillPolicy: "header" }));

        const rule = await readRule();
        assert.equal(rule.sortField, "updated");
        assert.equal(rule.sortOrder, "desc");
        assert.equal(rule.headCount, 2);
        assert.equal(rule.tailCount, 3);
        assert.equal(rule.fillPolicy, "header");
        assert.equal(rule.enabled, true);
    });
});
