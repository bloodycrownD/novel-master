import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  getInternalRow  } from "../helpers/fresh-core.js";
import {  WorkplaceMaterializeEngine  } from "../../src/internal/domain/manager/workplace/workplace-materialize-engine.manager.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** 改目录规则：整份覆盖写到目录条目上（目录条目必须已存在）。 */
async function setDirRule(dirPath: string, fillPolicy: "header" | "hidden" | "filename"): Promise<void> {
    unwrap(await getInternalRow("vfsMetaService").update(dirPath, { kind: "directory", enabled: true, sortField: "name", sortOrder: "asc", headCount: 0, tailCount: 0, fillPolicy }));
}

/** 改文件规则：整份覆盖写到文件条目上（文件条目必须已存在）。 */
async function setFileRule(path: string, inclusionMode: "show"): Promise<void> {
    unwrap(await getInternalRow("vfsMetaService").update(path, { kind: "file", inclusionMode }));
}

describe("worktree materialize engine", () => {
    it("T-WEC16：仅 full/header 读正文，hidden/filename 不读；文件名都出现在块里", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const ROOT = `/projects/${project.id}/workplace`;
        await pvfs.write(`${ROOT}/show/a.md`, "FULL-A");
        await pvfs.write(`${ROOT}/hdr/b.md`, "---\ntitle: B\n---\nbody");
        await pvfs.write(`${ROOT}/hid/c.md`, "HIDDEN-C");
        await pvfs.write(`${ROOT}/fn/d.md`, "FN-D");

        await setDirRule(`${ROOT}/hdr`, "header");
        await setDirRule(`${ROOT}/hid`, "hidden");
        await setDirRule(`${ROOT}/fn`, "filename");
        await setFileRule(`${ROOT}/show/a.md`, "show");

        // 计数正文读取：物化只给 full / header 档读正文。
        const contentRepo = getInternalRow("vfsContentRepository");
        let activeFileReads = 0;
        const spying = new Proxy(contentRepo, {
            get(target, prop) {
                if (prop === "getActiveFile") {
                    return async (...args: Parameters<typeof target.getActiveFile>) => {
                        activeFileReads += 1;
                        return target.getActiveFile(...args);
                    };
                }
                const value = target[prop as keyof typeof target];
                return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
            },
        });
        const { registerInternalRow } = await import("../helpers/fresh-core.js");
        registerInternalRow("vfsContentRepository", spying as never);

        const view = unwrap(await getInternalRow("workplaceManager").evaluateRuleView(ROOT));
        assert.equal(view.displayByPath.get(`${ROOT}/show/a.md`), "full");
        assert.equal(view.displayByPath.get(`${ROOT}/hdr/b.md`), "header");
        assert.equal(view.displayByPath.get(`${ROOT}/hid/c.md`), "hidden");
        assert.equal(view.displayByPath.get(`${ROOT}/fn/d.md`), "filename");

        const block = unwrap(await WorkplaceMaterializeEngine.materializeBlockFromView(view, view.mtimeByPath));

        assert.equal(activeFileReads, 2, "只给 full 与 header 档读正文");
        assert.match(block, /FULL-A/);
        assert.match(block, /title: B/);
        assert.match(block, /d\.md/);
        assert.doesNotMatch(block, /c\.md/);
        assert.doesNotMatch(block, /HIDDEN-C/);
    });
});
