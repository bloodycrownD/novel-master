import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  boundWorkplace  } from "../helpers/bound-workplace.js";
import {  WorkplaceManager  } from "../../src/internal/domain/manager/workplace/workplace.manager.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";


novelMasterTestFixture();

describe("worktree list order", () => {
    it("emits child directories before sibling files at each level", async () => {
        const ctx = getNovelMasterTestContext();
        const gvfs = ctx.globalVfs();
        const root = "/workplace";
        await gvfs.write(`${root}/parent/a.md`, "A");
        await gvfs.write(`${root}/parent/sub/b.md`, "B");

        const wt = boundWorkplace(freshCore(ctx.conn).get('workplaceService'), root);
        await wt.setFileRule({
            path: `${root}/parent/a.md`,
            inclusionMode: "show",
        });
        await wt.setFileRule({
            path: `${root}/parent/sub/b.md`,
            inclusionMode: "show",
        });
        const rows = unwrap(await wt.buildListRows());

        const parentPath = `${root}/parent`;
        const subDir = `${root}/parent/sub`;
        const aFile = `${root}/parent/a.md`;

        const parentIdx = rows.findIndex((r) => r.path === parentPath);
        const subIdx = rows.findIndex((r) => r.path === subDir);
        const aIdx = rows.findIndex((r) => r.path === aFile);

        assert.ok(parentIdx >= 0, "parent dir row");
        assert.ok(subIdx >= 0, "sub dir row");
        assert.ok(aIdx >= 0, "a.md file row");
        assert.ok(subIdx > parentIdx, "sub dir after parent dir");
        assert.ok(aIdx > parentIdx, "a.md after parent dir");
        assert.ok(subIdx < aIdx, "sub dir before sibling a.md");

        // renderDisplay 已随死方法退役：display 断言改打其委托目标
        // materializePersistBlock（实现内部函数），DFS 顺序断言意图不变。
        const display = unwrap(await (wt as WorkplaceManager).materializePersistBlock(root)).workplaceDisplay;
        const subPos = display.indexOf(`path="${root}/parent/sub/b.md"`);
        const aPos = display.indexOf(`path="${root}/parent/a.md"`);
        assert.ok(subPos >= 0, "sub file in display");
        assert.ok(aPos >= 0, "a.md in display");
        assert.ok(subPos < aPos, "display DFS: sub tree before sibling file");
    });

    it("T-WE3: 智能排序下 head/tail 展示档位随新序（第四章 [4] < 第十章 [10]，与 name 序不同）", async () => {
        const ctx = getNovelMasterTestContext();
        const gvfs = ctx.globalVfs();
        const root = "/workplace";
        await gvfs.write(`${root}/novel/第十章.md`, "TEN");
        await gvfs.write(`${root}/novel/第四章.md`, "FOUR");
        await gvfs.write(`${root}/novel/第一章.md`, "ONE");

        const wt = boundWorkplace(freshCore(ctx.conn).get('workplaceService'), root);
        await wt.setDirRule({
            dirPath: `${root}/novel`,
            ruleEnabled: true,
            sortField: "smart",
            sortOrder: "asc",
            headCount: 1,
            tailCount: 1,
            fillPolicy: "hidden",
        });
        const rows = unwrap(await wt.buildListRows());
        const fileRows = rows.filter((r) => r.path.startsWith(`${root}/novel/`));
        // smart 序：第一章 [1] → 第四章 [4] → 第十章 [10]（name 拼音序会是 十/四/一）
        assert.deepEqual(
            fileRows.map((r) => r.path),
            [`${root}/novel/第一章.md`, `${root}/novel/第四章.md`, `${root}/novel/第十章.md`],
        );
        // head=1 → 第一章 full；tail=1 → 第十章 full；中间第四章 hidden
        const stateByPath = new Map(fileRows.map((r) => [r.path, r.displayState]));
        assert.equal(stateByPath.get(`${root}/novel/第一章.md`), "full");
        assert.equal(stateByPath.get(`${root}/novel/第四章.md`), "hidden");
        assert.equal(stateByPath.get(`${root}/novel/第十章.md`), "full");
    });

    it("T-WE3b: 智能排序对子目录同样生效（卷序：第一卷/第四卷/第十卷）", async () => {
        const ctx = getNovelMasterTestContext();
        const gvfs = ctx.globalVfs();
        const root = "/workplace";
        await gvfs.write(`${root}/vols/第十卷/a.md`, "A");
        await gvfs.write(`${root}/vols/第四卷/a.md`, "A");
        await gvfs.write(`${root}/vols/第一卷/a.md`, "A");

        const wt = boundWorkplace(freshCore(ctx.conn).get('workplaceService'), root);
        await wt.setDirRule({
            dirPath: `${root}/vols`,
            ruleEnabled: true,
            sortField: "smart",
            sortOrder: "asc",
            headCount: 0,
            tailCount: 0,
            fillPolicy: "hidden",
        });
        const rows = unwrap(await wt.buildListRows());
        const dirPaths = rows
            .filter((r) => r.kind === "dir" && r.path.startsWith(`${root}/vols/`))
            .map((r) => r.path);
        assert.deepEqual(dirPaths, [
            `${root}/vols/第一卷`,
            `${root}/vols/第四卷`,
            `${root}/vols/第十卷`,
        ]);
    });
});
